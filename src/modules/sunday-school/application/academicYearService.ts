import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { SERVICE_CODES } from '../../identity/domain/roles.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { assertYearTransition, type SundaySchoolYear } from '../domain/structure.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';

/**
 * السنة الدراسية لمدارس الأحد: ينشئها ويديرها المدير العام وأمين الخدمة (قرار المستخدم).
 * مسودة ← نشطة ← مغلقة؛ المغلقة نهائية. سنة نشطة واحدة لكل خدمة.
 */
export class SundaySchoolYearService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  private async serviceId(): Promise<string> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.SUNDAY_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدارس الأحد غير موجودة.');
    return svc.id;
  }

  async listYears(session: Session | null): Promise<SundaySchoolYear[]> {
    const serviceId = await this.serviceId();
    await this.auth.authorizeAny(session, ['sundaySchool.year.manage', 'sundaySchool.class.manage', 'sundaySchool.servedPerson.manage']);
    return (await this.repos.years.listByService(serviceId)).sort((a, b) => b.startDate.localeCompare(a.startDate));
  }

  async createYear(session: Session | null, input: { label: string; startDate: string }): Promise<SundaySchoolYear> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'sundaySchool.year.manage', { serviceId });
    if (!input.label.trim()) throw new ValidationError('اسم السنة الدراسية مطلوب.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) throw new ValidationError('تاريخ بدء السنة بصيغة YYYY-MM-DD.');
    const existing = await this.repos.years.listByService(serviceId);
    if (existing.some((y) => y.label === input.label.trim() && y.status !== 'closed')) throw new ConflictError('توجد سنة غير مغلقة بنفس الاسم.');
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.years], async () => {
      const now = this.deps.clock.nowIso();
      const year: SundaySchoolYear = {
        id: this.deps.ids.next(), serviceId, label: input.label.trim(), startDate: input.startDate,
        endDate: null, status: 'draft', createdAt: now, createdBy: actor.actorId, updatedAt: now,
      };
      await this.repos.years.add(year);
      return { result: year, audit: { action: 'create', entityType: 'sundaySchoolYear', entityId: year.id, actor, after: { label: year.label, startDate: year.startDate } } };
    });
  }

  /** تفعيل سنة مسودة. يُرفض إن وُجدت سنة نشطة أخرى (سنة نشطة واحدة لكل خدمة). */
  async activateYear(session: Session | null, yearId: string): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'sundaySchool.year.manage', { serviceId: year.serviceId });
    assertYearTransition(year.status, 'active');
    const siblings = await this.repos.years.listByService(year.serviceId);
    if (siblings.some((y) => y.id !== year.id && y.status === 'active')) throw new ConflictError('توجد سنة نشطة بالفعل؛ أغلقها أولًا.');
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.years], async () => {
      const before = { status: year.status };
      year.status = 'active';
      year.updatedAt = this.deps.clock.nowIso();
      await this.repos.years.update(year);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolYear', entityId: year.id, actor, before, after: { status: 'active' } } };
    });
  }

  /** إغلاق السنة النشطة. نهائي (إعادة الفتح مسار مستقل باعتماد المدير العام لم يُنفَّذ بعد). */
  async closeYear(session: Session | null, yearId: string): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'sundaySchool.year.manage', { serviceId: year.serviceId });
    assertYearTransition(year.status, 'closed');
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.years], async () => {
      year.status = 'closed';
      year.endDate = now.slice(0, 10);
      year.updatedAt = now;
      await this.repos.years.update(year);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolYear', entityId: year.id, actor, before: { status: 'active' }, after: { status: 'closed', endDate: year.endDate } } };
    });
  }

  private async requireYear(id: string): Promise<SundaySchoolYear> {
    const year = await this.repos.years.getById(id);
    if (!year) throw new NotFoundError('السنة الدراسية غير موجودة.');
    return year;
  }
}
