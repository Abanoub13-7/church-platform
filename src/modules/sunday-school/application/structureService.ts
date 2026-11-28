import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { SERVICE_CODES } from '../../identity/domain/roles.ts';
import { ValidationError, NotFoundError, ConflictError } from '../../../shared/errors/appErrors.ts';
import {
  SUNDAY_SCHOOL_STAGE_SEED, assertClassDivisionAllowed,
  type PrimaryDivisionCode, type SundaySchoolClass, type SundaySchoolStage,
} from '../domain/structure.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';

/**
 * هيكل مدارس الأحد: المراحل (بذر ثابت بأسماء معتمدة قابلة للتعديل) والفصول.
 * الصلاحيات: structure.manage للمدير العام وأمين الخدمة؛ class.manage لأمين الخدمة والخادم (قرار المستخدم: الخادم ينظم الفصول).
 */
export class SundaySchoolStructureService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  private async sundaySchoolServiceId(): Promise<string> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.SUNDAY_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدارس الأحد غير موجودة.');
    return svc.id;
  }

  /** بذر المراحل الخمس مرة واحدة لكل خدمة (لا يكرر إن وُجدت). */
  async ensureSeeded(session: Session | null): Promise<{ seeded: boolean }> {
    const serviceId = await this.sundaySchoolServiceId();
    const actor = await this.auth.authorize(session, 'sundaySchool.structure.manage', { serviceId });
    const existing = await this.repos.stages.listByService(serviceId);
    if (existing.length > 0) return { seeded: false };
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.stages], async () => {
      const now = this.deps.clock.nowIso();
      for (const s of SUNDAY_SCHOOL_STAGE_SEED) {
        const stage: SundaySchoolStage = {
          id: this.deps.ids.next(), serviceId, name: s.name, order: s.order, isPrimary: s.isPrimary,
          status: 'active', createdAt: now, updatedAt: now,
        };
        await this.repos.stages.add(stage);
      }
      return {
        result: { seeded: true },
        audit: { action: 'create', entityType: 'sundaySchoolStage', entityId: serviceId, actor, after: { stages: SUNDAY_SCHOOL_STAGE_SEED.length } },
      };
    });
  }

  async listStages(session: Session | null): Promise<SundaySchoolStage[]> {
    const serviceId = await this.sundaySchoolServiceId();
    await this.auth.authorizeAny(session, ['sundaySchool.structure.manage', 'sundaySchool.class.manage']);
    return (await this.repos.stages.listByService(serviceId)).sort((a, b) => a.order - b.order);
  }

  async renameStage(session: Session | null, stageId: string, name: string): Promise<void> {
    const stage = await this.repos.stages.getById(stageId);
    if (!stage) throw new NotFoundError('المرحلة غير موجودة.');
    const actor = await this.auth.authorize(session, 'sundaySchool.structure.manage', { serviceId: stage.serviceId });
    if (!name.trim()) throw new ValidationError('اسم المرحلة مطلوب.');
    if (stage.name === name.trim()) return;
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.stages], async () => {
      const before = { name: stage.name };
      stage.name = name.trim();
      stage.updatedAt = this.deps.clock.nowIso();
      await this.repos.stages.update(stage);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolStage', entityId: stage.id, actor, before, after: { name: stage.name } } };
    });
  }

  async listClasses(session: Session | null, stageId?: string): Promise<SundaySchoolClass[]> {
    const serviceId = await this.sundaySchoolServiceId();
    await this.auth.authorizeAny(session, ['sundaySchool.structure.manage', 'sundaySchool.class.manage']);
    const classes = stageId ? await this.repos.classes.listByStage(stageId) : await this.repos.classes.listByService(serviceId);
    return classes.sort((a, b) => a.order - b.order);
  }

  /** إنشاء فصل. فصول ابتدائي تلتزم بإحدى الشُعب الثلاث؛ باقي المراحل بلا شعبة. */
  async createClass(session: Session | null, input: { stageId: string; division?: PrimaryDivisionCode | null; name: string }): Promise<SundaySchoolClass> {
    const stage = await this.repos.stages.getById(input.stageId);
    if (!stage) throw new NotFoundError('المرحلة غير موجودة.');
    if (stage.status !== 'active') throw new ValidationError('لا يمكن إضافة فصل لمرحلة غير نشطة.');
    const actor = await this.auth.authorize(session, 'sundaySchool.class.manage', { serviceId: stage.serviceId });
    if (!input.name.trim()) throw new ValidationError('اسم الفصل مطلوب.');
    const division = input.division ?? null;
    assertClassDivisionAllowed(stage, division);
    const siblings = await this.repos.classes.listByStage(stage.id);
    if (siblings.some((c) => c.name === input.name.trim() && c.division === division && c.status === 'active')) {
      throw new ConflictError('يوجد فصل نشط بنفس الاسم في نفس الشعبة.');
    }
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.classes], async () => {
      const now = this.deps.clock.nowIso();
      const cls: SundaySchoolClass = {
        id: this.deps.ids.next(), serviceId: stage.serviceId, stageId: stage.id, division,
        name: input.name.trim(), order: siblings.length + 1, status: 'active', createdAt: now, updatedAt: now,
      };
      await this.repos.classes.add(cls);
      return { result: cls, audit: { action: 'create', entityType: 'sundaySchoolClass', entityId: cls.id, actor, after: { stageId: stage.id, division, name: cls.name } } };
    });
  }

  async renameClass(session: Session | null, classId: string, name: string): Promise<void> {
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    const actor = await this.auth.authorize(session, 'sundaySchool.class.manage', { serviceId: cls.serviceId });
    if (!name.trim()) throw new ValidationError('اسم الفصل مطلوب.');
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.classes], async () => {
      const before = { name: cls.name };
      cls.name = name.trim();
      cls.updatedAt = this.deps.clock.nowIso();
      await this.repos.classes.update(cls);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolClass', entityId: cls.id, actor, before, after: { name: cls.name } } };
    });
  }

  /** تعطيل فصل (لا حذف). يُرفض إن كانت به تكليفات خدام سارية أو عضويات سارية. */
  async deactivateClass(session: Session | null, classId: string): Promise<void> {
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    const actor = await this.auth.authorize(session, 'sundaySchool.class.manage', { serviceId: cls.serviceId });
    const now = this.deps.clock.nowIso();
    const members = (await this.deps.repos.memberships.listByService(cls.serviceId))
      .filter((m) => m.unitId === classId && m.status === 'active');
    if (members.length > 0) throw new ConflictError('لا يمكن تعطيل فصل به مخدومون بعضويات سارية. انقلهم أولًا.');
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.classes], async () => {
      cls.status = 'inactive';
      cls.updatedAt = now;
      await this.repos.classes.update(cls);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolClass', entityId: cls.id, actor, before: { status: 'active' }, after: { status: 'inactive' } } };
    });
  }
}
