import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import { CORRECTABLE_PERSON_FIELDS, type CorrectablePersonField, type CorrectionRequest, type CorrectionStatus } from '../domain/correction.ts';
import { normalizeEmail, validateFullName, type Person } from '../domain/person.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import type { Authorizer } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import { PersonScopeResolver, scopeHas } from './personScopeResolver.ts';
import type { Session } from './session.ts';

const STORES = [IDENTITY_STORES.corrections, IDENTITY_STORES.persons];

function readField(p: Person, field: CorrectablePersonField): string | null {
  return field === 'fullName' ? p.fullName : p.email ?? null;
}

/**
 * N5: طلب تصحيح لا يغيّر السجل الأصلي قبل الاعتماد. المنفَّذ: سجلات الشخص المركزية (الاسم/البريد) ويعتمدها المدير العام فقط.
 * فصل المسؤوليات: لا يعتمد المستخدم (أو شخصه) طلبًا قدّمه. تصحيح سجلات الخدمات (أمين الخدمة ومدير الشمامسة بالتكافؤ N16)
 * مؤجَّل لتوفر كيانات الخدمات ويعتمد على D15 (صلاحية correction.approve.service معرَّفة ولا تُستهلك بعد).
 */
export class CorrectionService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  private readonly resolver: PersonScopeResolver;
  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
    this.resolver = new PersonScopeResolver(deps);
  }

  async submit(session: Session | null, input: { personId: string; field: CorrectablePersonField; proposedValue: string | null; reason: string }): Promise<CorrectionRequest> {
    const grants = await this.auth.authorizeAny(session, ['correction.submit']);
    const { repos, clock, ids } = this.deps;
    if (!CORRECTABLE_PERSON_FIELDS.includes(input.field)) throw new ValidationError('هذا الحقل غير قابل للتصحيح بطلب.');
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 3) throw new ValidationError('سبب التصحيح إلزامي.');
    const scope = await this.resolver.resolve(grants, ['correction.submit']);
    if (!scopeHas(scope, input.personId)) throw new NotFoundError('الشخص غير موجود.');
    let proposed: string | null;
    if (input.field === 'fullName') proposed = validateFullName(input.proposedValue ?? '');
    else if (input.proposedValue === null || input.proposedValue.trim() === '') proposed = null;
    else if (normalizeEmail(input.proposedValue) === null) throw new ValidationError('البريد الإلكتروني غير صالح.');
    else proposed = input.proposedValue.trim();
    const grant = grants.find((g) => g.role.serviceCode !== null) ?? grants[0]!;
    return runAudited(this.deps, STORES, async () => {
      const person = await repos.persons.getById(input.personId);
      if (!person) throw new NotFoundError('الشخص غير موجود.');
      if (person.status === 'merged') throw new ValidationError('لا يُصحَّح سجل شخص مدموج.');
      const oldValue = readField(person, input.field);
      if (oldValue === proposed) throw new ValidationError('القيمة المقترحة مطابقة للحالية.');
      const dup = (await repos.corrections.list({ status: 'pending', entityId: person.id })).find((r) => r.field === input.field);
      if (dup) throw new ConflictError('يوجد طلب تصحيح معلّق لهذا الحقل.');
      const now = clock.nowIso();
      const request: CorrectionRequest = {
        id: ids.next(), entityType: 'person', entityId: person.id, serviceId: grant.assignment.serviceId, field: input.field, oldValue, proposedValue: proposed,
        reason, requestedBy: grant.actor.actorId!, requestedByPersonId: grant.personId, requestedAt: now, status: 'pending', createdAt: now, updatedAt: now,
      };
      await repos.corrections.add(request);
      return { result: request, audit: { action: 'create', entityType: 'correctionRequest', entityId: request.id, actor: grant.actor, after: request } };
    });
  }

  async list(session: Session | null, criteria: { status?: CorrectionStatus } = {}): Promise<CorrectionRequest[]> {
    const grants = await this.auth.authorizeAny(session, ['correction.submit', 'correction.approve.central', 'correction.approve.service']);
    const central = grants.some((g) => g.role.serviceCode === null && g.matched.includes('correction.approve.central'));
    const serviceIds = new Set(grants.filter((g) => g.assignment.serviceId !== null).map((g) => g.assignment.serviceId!));
    const rows = await this.deps.repos.corrections.list(criteria.status ? { status: criteria.status } : {});
    return rows.filter((r) => central || (r.serviceId !== null && serviceIds.has(r.serviceId))).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async approve(session: Session | null, requestId: string): Promise<CorrectionRequest> {
    const grant = await this.auth.authorizeGrant(session, 'correction.approve.central');
    const { repos, clock } = this.deps;
    return runAudited(this.deps, STORES, async () => {
      const request = await this.requirePending(requestId);
      this.assertSeparation(request, grant.actor.actorId, grant.personId);
      const person = await repos.persons.getById(request.entityId);
      if (!person) throw new NotFoundError('الشخص غير موجود.');
      if (person.status === 'merged') throw new ConflictError('الشخص مدموج؛ لا يُطبَّق التصحيح.');
      if (readField(person, request.field) !== request.oldValue) throw new ConflictError('تغيّرت القيمة منذ تقديم الطلب؛ ارفضه وقدّم طلبًا جديدًا.');
      const now = clock.nowIso();
      const next: Person = { ...person, updatedAt: now, updatedBy: grant.actor.actorId };
      if (request.field === 'fullName') next.fullName = request.proposedValue!;
      else if (request.proposedValue === null) delete next.email;
      else next.email = request.proposedValue;
      await repos.persons.update(next);
      const approved: CorrectionRequest = { ...request, status: 'approved', decidedBy: grant.actor.actorId!, decidedByPersonId: grant.personId, decidedAt: now, updatedAt: now };
      await repos.corrections.update(approved);
      return {
        result: approved,
        audit: [
          { action: 'approve', entityType: 'correctionRequest', entityId: request.id, actor: grant.actor, before: request, after: approved },
          { action: 'update', entityType: 'person', entityId: person.id, actor: grant.actor, before: person, after: next, reason: `تصحيح معتمد ${request.id}` },
        ],
      };
    });
  }

  async reject(session: Session | null, requestId: string, reason: string): Promise<CorrectionRequest> {
    const grant = await this.auth.authorizeGrant(session, 'correction.approve.central');
    const { repos, clock } = this.deps;
    const text = reason?.trim() ?? '';
    if (text.length < 3) throw new ValidationError('سبب الرفض إلزامي.');
    return runAudited(this.deps, [IDENTITY_STORES.corrections], async () => {
      const request = await this.requirePending(requestId);
      this.assertSeparation(request, grant.actor.actorId, grant.personId);
      const now = clock.nowIso();
      const rejected: CorrectionRequest = { ...request, status: 'rejected', decidedBy: grant.actor.actorId!, decidedByPersonId: grant.personId, decidedAt: now, decisionReason: text, updatedAt: now };
      await repos.corrections.update(rejected);
      return { result: rejected, audit: { action: 'reject', entityType: 'correctionRequest', entityId: request.id, actor: grant.actor, before: request, after: rejected, reason: text } };
    });
  }

  private async requirePending(id: string): Promise<CorrectionRequest> {
    const r = await this.deps.repos.corrections.getById(id);
    if (!r) throw new NotFoundError('طلب التصحيح غير موجود.');
    if (r.status !== 'pending') throw new ConflictError('طلب التصحيح ليس معلّقًا.');
    return r;
  }

  private assertSeparation(request: CorrectionRequest, actorId: string | null, personId: string): void {
    if (request.requestedBy === actorId || request.requestedByPersonId === personId) {
      throw new PermissionError('لا يجوز اعتماد أو رفض طلب قدّمته بنفسك (فصل المسؤوليات).');
    }
  }
}
