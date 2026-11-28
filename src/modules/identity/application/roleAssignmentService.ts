import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { AuditEventInput } from '../../audit/domain/auditEvent.ts';
import { APPROVED_ROLES, GM_ASSIGNABLE_ROLE_CODES, ROLE_CODES } from '../domain/roles.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import { isMembershipActive, type ServiceMembership, type ServiceRoleAssignment } from '../domain/service.ts';
import type { Authorizer } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import type { Session } from './session.ts';

/**
 * المدير العام يعيّن أمناء الخدمات فقط (GM_ASSIGNABLE_ROLE_CODES = أمين مدارس الأحد).
 * تعيين مدير الشمامسة (N17) والنائب والخدام غير معتمد ولا يُنفَّذ. التكليف ينشئ عضوية الخدمة ضمنيًا إن لم تكن سارية (N7).
 */
export class RoleAssignmentService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
  }

  async assignServiceRole(session: Session | null, input: { personId: string; serviceId: string; roleCode: string; reason?: string }): Promise<ServiceRoleAssignment> {
    const actor = await this.auth.authorize(session, 'service.secretary.manage');
    const { repos, ids, clock } = this.deps;
    if (!GM_ASSIGNABLE_ROLE_CODES.includes(input.roleCode)) throw new ValidationError('هذا الدور لا يملك المدير العام تعيينه.');
    const role = APPROVED_ROLES.find((r) => r.code === input.roleCode);
    if (!role) throw new ValidationError('دور غير معروف.');
    return runAudited(this.deps, [IDENTITY_STORES.persons, IDENTITY_STORES.services, IDENTITY_STORES.memberships, IDENTITY_STORES.roleAssignments], async () => {
      const person = await repos.persons.getById(input.personId);
      if (!person) throw new NotFoundError('الشخص غير موجود.');
      if (person.status !== 'active') throw new ValidationError('لا يمكن تكليف شخص غير نشط.');
      const service = await repos.services.getById(input.serviceId);
      if (!service) throw new NotFoundError('الخدمة غير موجودة.');
      if (service.status !== 'active') throw new ValidationError('الخدمة غير نشطة.');
      if (service.code !== role.serviceCode) throw new ValidationError('هذا الدور لا ينتمي لهذه الخدمة.');
      const now = clock.nowIso();
      const existing = (await repos.roleAssignments.listByPerson(person.id)).find(
        (a) => a.status === 'active' && a.roleCode === role.code && a.serviceId === service.id,
      );
      if (existing) throw new ConflictError('الشخص مكلَّف بهذا الدور في هذه الخدمة بالفعل.');
      const audit: AuditEventInput[] = [];
      const memberships = await repos.memberships.listByPerson(person.id);
      if (!memberships.some((m) => m.serviceId === service.id && isMembershipActive(m, now))) {
        const membership: ServiceMembership = {
          id: ids.next(), personId: person.id, serviceId: service.id, membershipType: 'staff', status: 'active',
          startDate: now, endDate: null, createdAt: now, updatedAt: now,
        };
        await repos.memberships.add(membership);
        audit.push({ action: 'create', entityType: 'serviceMembership', entityId: membership.id, actor: { ...actor, serviceId: service.id }, after: membership });
      }
      const assignment: ServiceRoleAssignment = {
        id: ids.next(), personId: person.id, serviceId: service.id, roleCode: role.code, scope: 'service',
        startAt: now, endAt: null, status: 'active', createdAt: now, createdBy: actor.actorId,
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      };
      await repos.roleAssignments.add(assignment);
      audit.push({ action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: assignment.id, actor: { ...actor, serviceId: service.id }, after: assignment });
      return { result: assignment, audit };
    });
  }

  /** خيارات الواجهة: الخدمات والأدوار القابلة للتعيين فقط (GM_ASSIGNABLE_ROLE_CODES). */
  async getAssignableOptions(session: Session | null): Promise<{ services: { id: string; code: string; name: string }[]; roles: { code: string; label: string; serviceCode: string | null }[] }> {
    await this.auth.authorize(session, 'service.secretary.manage');
    const services = (await this.deps.repos.services.list()).filter((s) => s.status === 'active').map((s) => ({ id: s.id, code: s.code, name: s.name }));
    const roles = APPROVED_ROLES.filter((r) => GM_ASSIGNABLE_ROLE_CODES.includes(r.code)).map((r) => ({ code: r.code, label: r.label, serviceCode: r.serviceCode }));
    return { services, roles };
  }

  /** تكليفات الأدوار القابلة للتعيين (السارية والمنتهية) بأسماء الأشخاص والخدمات. */
  async listAssignments(session: Session | null): Promise<{ id: string; personName: string; serviceName: string; roleLabel: string; startAt: string; endAt: string | null; status: 'active' | 'ended'; reason?: string }[]> {
    await this.auth.authorize(session, 'service.secretary.manage');
    const { repos } = this.deps;
    const labels = new Map(APPROVED_ROLES.map((r) => [r.code, r.label]));
    const out = [];
    for (const person of await repos.persons.list()) {
      for (const a of await repos.roleAssignments.listByPerson(person.id)) {
        if (!GM_ASSIGNABLE_ROLE_CODES.includes(a.roleCode)) continue;
        const service = a.serviceId ? await repos.services.getById(a.serviceId) : null;
        out.push({
          id: a.id, personName: person.fullName, serviceName: service?.name ?? '—', roleLabel: labels.get(a.roleCode) ?? a.roleCode,
          startAt: a.startAt, endAt: a.endAt, status: a.status, ...(a.reason !== undefined ? { reason: a.reason } : {}),
        });
      }
    }
    return out.sort((x, y) => y.startAt.localeCompare(x.startAt));
  }

  /** توافق مع الواجهة السابقة: تعيين أمين مدارس الأحد. */
  assignServiceSecretary(session: Session | null, input: { personId: string; serviceId: string; reason?: string }): Promise<ServiceRoleAssignment> {
    return this.assignServiceRole(session, { ...input, roleCode: ROLE_CODES.SUNDAY_SCHOOL_SECRETARY });
  }

  /** إنهاء التكليف يحفظ السجل (حالة ended + endAt) ولا يحذفه. يسري فورًا. */
  async endAssignment(session: Session | null, assignmentId: string, reason?: string): Promise<ServiceRoleAssignment> {
    const actor = await this.auth.authorize(session, 'service.secretary.manage');
    const { repos, clock } = this.deps;
    return runAudited(this.deps, [IDENTITY_STORES.roleAssignments], async () => {
      const current = await repos.roleAssignments.getById(assignmentId);
      if (!current) throw new NotFoundError('التكليف غير موجود.');
      if (!GM_ASSIGNABLE_ROLE_CODES.includes(current.roleCode)) throw new ValidationError('هذا التكليف خارج صلاحية المدير العام.');
      if (current.status !== 'active') throw new ConflictError('التكليف منتهٍ بالفعل.');
      const ended: ServiceRoleAssignment = { ...current, status: 'ended', endAt: clock.nowIso(), ...(reason !== undefined ? { reason } : {}) };
      await repos.roleAssignments.update(ended);
      return {
        result: ended,
        audit: { action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: ended.id, actor: { ...actor, serviceId: current.serviceId }, before: current, after: ended },
      };
    });
  }
}
