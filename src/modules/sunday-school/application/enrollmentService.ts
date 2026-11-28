import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { ROLE_CODES } from '../../identity/domain/roles.ts';
import { IDENTITY_STORES } from '../../identity/domain/repositories.ts';
import { isAssignmentActive, isMembershipActive, type OperationalAssignment, type ServiceMembership } from '../../identity/domain/service.ts';
import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import type { SundaySchoolRepositories } from '../domain/repositories.ts';

/**
 * تكليف الخدام بالفصول وقيد المخدومين (المرحلة 4 — مدارس الأحد 1).
 * أمين الخدمة يكلّف الخدام بالفصول (تكليف تشغيلي مؤرَّخ، targetEntityId = الفصل).
 * الخادم يقيد مخدوميه في فصوله المكلَّف بها فقط؛ الأمين في أي فصل بخدمته. سجل عضوية مستقل لكل (سنة، فصل) — D1.
 */
export class SundaySchoolEnrollmentService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  /** تكليف خادم بفصل. الصلاحية: أمين الخدمة (sundaySchool.servant.assign) ضمن خدمته. */
  async assignServantToClass(session: Session | null, input: { personId: string; classId: string; reason?: string }): Promise<OperationalAssignment> {
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    if (cls.status !== 'active') throw new ValidationError('لا يمكن التكليف بفصل غير نشط.');
    const actor = await this.auth.authorize(session, 'sundaySchool.servant.assign', { serviceId: cls.serviceId });
    const person = await this.deps.repos.persons.getById(input.personId);
    if (!person || person.status !== 'active') throw new NotFoundError('الشخص غير موجود.');
    const now = this.deps.clock.nowIso();
    const current = (await this.deps.repos.operationalAssignments.listByPerson(input.personId))
      .find((a) => a.targetEntityId === cls.id && isAssignmentActive(a, now));
    if (current) throw new ConflictError('الخادم مكلَّف بهذا الفصل بالفعل.');
    return runAudited(this.deps, [IDENTITY_STORES.operationalAssignments], async () => {
      const assignment: OperationalAssignment = {
        id: this.deps.ids.next(), personId: input.personId, serviceId: cls.serviceId, assignmentType: 'class',
        targetEntityId: cls.id, startAt: now, endAt: null, status: 'active',
        ...(input.reason ? { reason: input.reason } : {}),
        createdAt: now, createdBy: actor.actorId,
      };
      await this.deps.repos.operationalAssignments.add(assignment);
      return { result: assignment, audit: { action: 'create', entityType: 'operationalAssignment', entityId: assignment.id, actor, after: { personId: input.personId, classId: cls.id } } };
    });
  }

  async endServantAssignment(session: Session | null, assignmentId: string, reason?: string): Promise<void> {
    const a = await this.deps.repos.operationalAssignments.getById(assignmentId);
    if (!a) throw new NotFoundError('التكليف غير موجود.');
    const actor = await this.auth.authorize(session, 'sundaySchool.servant.assign', { serviceId: a.serviceId });
    if (a.status !== 'active') return;
    return runAudited(this.deps, [IDENTITY_STORES.operationalAssignments], async () => {
      const now = this.deps.clock.nowIso();
      a.status = 'ended';
      a.endAt = now;
      if (reason) a.reason = reason;
      await this.deps.repos.operationalAssignments.update(a);
      return { result: undefined, audit: { action: 'update', entityType: 'operationalAssignment', entityId: a.id, actor, before: { status: 'active' }, after: { status: 'ended', reason: reason ?? null } } };
    });
  }

  /** قيد مخدوم في فصل لسنة دراسية: عضوية مستقلة (personId, classId, yearId) — D1. الخادم لفصوله المكلَّف بها فقط. */
  async enrollServedPerson(session: Session | null, input: { personId: string; classId: string; yearId: string }): Promise<ServiceMembership> {
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls || cls.status !== 'active') throw new NotFoundError('الفصل غير موجود أو غير نشط.');
    const year = await this.repos.years.getById(input.yearId);
    if (!year || year.serviceId !== cls.serviceId) throw new NotFoundError('السنة الدراسية غير موجودة.');
    if (year.status !== 'active') throw new ValidationError('القيد متاح في السنة النشطة فقط.');
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.servedPerson.manage']);
    const scoped = grants.filter((g) => g.assignment.serviceId === cls.serviceId || g.role.serviceCode === null);
    if (scoped.length === 0) throw new PermissionError();
    const now = this.deps.clock.nowIso();
    const isServantOnly = scoped.every((g) => g.role.code === ROLE_CODES.SUNDAY_SCHOOL_SERVANT);
    if (isServantOnly) {
      const assigned = (await this.deps.repos.operationalAssignments.listByPerson(scoped[0]!.personId))
        .some((a) => a.targetEntityId === cls.id && isAssignmentActive(a, now));
      if (!assigned) throw new PermissionError();
    }
    const person = await this.deps.repos.persons.getById(input.personId);
    if (!person || person.status !== 'active') throw new NotFoundError('الشخص غير موجود.');
    const actor = scoped[0]!.actor;
    const existing = (await this.deps.repos.memberships.listByPerson(input.personId))
      .find((m) => m.unitId === cls.id && m.yearId === year.id && isMembershipActive(m, now));
    if (existing) throw new ConflictError('المخدوم مقيد بهذا الفصل لهذه السنة بالفعل.');
    return runAudited(this.deps, [IDENTITY_STORES.memberships], async () => {
      const membership: ServiceMembership = {
        id: this.deps.ids.next(), personId: input.personId, serviceId: cls.serviceId, membershipType: 'served',
        unitId: cls.id, yearId: year.id, status: 'active', startDate: now, endDate: null,
        createdAt: now, updatedAt: now,
      };
      await this.deps.repos.memberships.add(membership);
      return { result: membership, audit: { action: 'create', entityType: 'serviceMembership', entityId: membership.id, actor, after: { personId: input.personId, classId: cls.id, yearId: year.id } } };
    });
  }

  /** أعضاء فصل في سنة (الخادم المكلَّف بالفصل، أو من له نطاق الخدمة/المنصة). */
  async listClassMembers(session: Session | null, classId: string, yearId: string): Promise<ServiceMembership[]> {
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.servedPerson.manage', 'person.view', 'person.viewAssigned']);
    const now = this.deps.clock.nowIso();
    const servantGrant = grants.find((g) => g.role.code === ROLE_CODES.SUNDAY_SCHOOL_SERVANT);
    const wide = grants.some((g) => g.role.code !== ROLE_CODES.SUNDAY_SCHOOL_SERVANT && (g.assignment.serviceId === cls.serviceId || g.role.serviceCode === null));
    if (!wide) {
      if (!servantGrant) throw new PermissionError();
      const assigned = (await this.deps.repos.operationalAssignments.listByPerson(servantGrant.personId))
        .some((a) => a.targetEntityId === cls.id && isAssignmentActive(a, now));
      if (!assigned) throw new PermissionError();
    }
    return (await this.deps.repos.memberships.listByService(cls.serviceId))
      .filter((m) => m.unitId === classId && m.yearId === yearId && m.status === 'active');
  }
}
