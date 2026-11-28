import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { SERVICE_CODES } from '../../identity/domain/roles.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/appErrors.ts';
import {
  DEACON_LEVEL_SEED, assertDeaconYearTransition, type DeaconClass, type DeaconLevel, type DeaconYear,
} from '../domain/deacons.ts';
import { DEACON_STORES, type DeaconsRepositories } from '../domain/repositories.ts';

/** المستويان والفصول والسنوات في مدرسة الشمامسة. الصلاحيات للمدير؛ القراءة تشمل النائب والمدير العام (اطلاع). */
export class DeaconStructureService {
  private readonly deps: IdentityDeps;
  private readonly repos: DeaconsRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: DeaconsRepositories, auth: Authorizer) { this.deps = deps; this.repos = repos; this.auth = auth; }

  private async serviceId(): Promise<string> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.DEACONS_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدرسة الشمامسة غير موجودة.');
    return svc.id;
  }
  private async readAuth(session: Session | null): Promise<void> {
    await this.auth.authorizeAny(session, ['deacons.class.manage', 'deacons.attendance.manage', 'deacons.report.view', 'deacons.year.manage']);
  }

  /** تهيئة المستويين الثابتين مرة واحدة (بأسماء افتراضية قابلة للتعديل). */
  async ensureLevels(session: Session | null): Promise<DeaconLevel[]> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.class.manage', { serviceId });
    const existing = await this.repos.levels.listAll();
    if (existing.length > 0) return existing.sort((a, b) => a.order - b.order);
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [DEACON_STORES.levels], async () => {
      const rows: DeaconLevel[] = [];
      for (const s of DEACON_LEVEL_SEED) {
        const row: DeaconLevel = { id: this.deps.ids.next(), serviceId, order: s.order, name: s.name, updatedAt: now };
        await this.repos.levels.add(row); rows.push(row);
      }
      return { result: rows, audit: { action: 'create', entityType: 'deaconLevel', entityId: 'seed', actor, after: { count: rows.length } } };
    });
  }

  async listLevels(session: Session | null): Promise<DeaconLevel[]> {
    await this.readAuth(session);
    return (await this.repos.levels.listAll()).sort((a, b) => a.order - b.order);
  }

  /** تعديل اسم مستوى فقط؛ المستويان نفسهما ثابتان (لا إضافة ولا حذف). */
  async renameLevel(session: Session | null, levelId: string, name: string): Promise<void> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.class.manage', { serviceId });
    const level = await this.repos.levels.getById(levelId);
    if (!level) throw new NotFoundError('المستوى غير موجود.');
    if (!name.trim()) throw new ValidationError('اسم المستوى مطلوب.');
    const before = { name: level.name };
    return runAudited(this.deps, [DEACON_STORES.levels], async () => {
      level.name = name.trim(); level.updatedAt = this.deps.clock.nowIso();
      await this.repos.levels.update(level);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconLevel', entityId: level.id, actor, before, after: { name: level.name } } };
    });
  }

  async listClasses(session: Session | null): Promise<DeaconClass[]> {
    await this.readAuth(session);
    return (await this.repos.classes.listAll()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  }

  async createClass(session: Session | null, input: { levelId: string; name: string }): Promise<DeaconClass> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.class.manage', { serviceId });
    const level = await this.repos.levels.getById(input.levelId);
    if (!level) throw new NotFoundError('المستوى غير موجود.');
    const name = input.name.trim();
    if (!name) throw new ValidationError('اسم الفصل مطلوب.');
    const all = await this.repos.classes.listAll();
    if (all.some((c) => c.levelId === level.id && c.name === name)) throw new ConflictError('يوجد فصل بالاسم نفسه في المستوى.');
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [DEACON_STORES.classes], async () => {
      const cls: DeaconClass = { id: this.deps.ids.next(), serviceId, levelId: level.id, name, status: 'active', suspendReason: null, createdAt: now, updatedAt: now };
      await this.repos.classes.add(cls);
      return { result: cls, audit: { action: 'create', entityType: 'deaconClass', entityId: cls.id, actor, after: { name, levelId: level.id } } };
    });
  }

  /** إيقاف الفصل بسبب إلزامي، وإعادة تفعيله. لا حذف. */
  async setClassStatus(session: Session | null, classId: string, status: 'active' | 'suspended', reason?: string): Promise<void> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.class.manage', { serviceId });
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    if (status === 'suspended' && !reason?.trim()) throw new ValidationError('سبب إيقاف الفصل إلزامي.');
    const before = { status: cls.status };
    return runAudited(this.deps, [DEACON_STORES.classes], async () => {
      cls.status = status; cls.suspendReason = status === 'suspended' ? reason!.trim() : null; cls.updatedAt = this.deps.clock.nowIso();
      await this.repos.classes.update(cls);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconClass', entityId: cls.id, actor, before, after: { status }, ...(reason ? { reason: reason.trim() } : {}) } };
    });
  }

  // ── السنوات ──
  async listYears(session: Session | null): Promise<DeaconYear[]> {
    await this.readAuth(session);
    return (await this.repos.years.listAll()).sort((a, b) => b.startDate.localeCompare(a.startDate));
  }

  async createYear(session: Session | null, input: { label: string; startDate: string; minPresent: number; minScore: number }): Promise<DeaconYear> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.year.manage', { serviceId });
    const label = input.label.trim();
    if (!label) throw new ValidationError('اسم السنة مطلوب.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate)) throw new ValidationError('تاريخ البدء بصيغة YYYY-MM-DD.');
    this.assertRules(input.minPresent, input.minScore);
    if ((await this.repos.years.listAll()).some((y) => y.label === label)) throw new ConflictError('توجد سنة بالاسم نفسه.');
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [DEACON_STORES.years], async () => {
      const y: DeaconYear = { id: this.deps.ids.next(), serviceId, label, startDate: input.startDate, endDate: null, status: 'preparing', minPresent: input.minPresent, minScore: input.minScore, createdAt: now, updatedAt: now };
      await this.repos.years.add(y);
      return { result: y, audit: { action: 'create', entityType: 'deaconYear', entityId: y.id, actor, after: { label, minPresent: y.minPresent, minScore: y.minScore } } };
    });
  }

  private assertRules(minPresent: number, minScore: number): void {
    if (!Number.isInteger(minPresent) || minPresent < 0) throw new ValidationError('أدنى عدد حضور رقم صحيح لا يقل عن صفر.');
    if (typeof minScore !== 'number' || !Number.isFinite(minScore) || minScore < 0 || minScore > 100) throw new ValidationError('أدنى درجة بين 0 و100.');
  }

  /** تعديل قاعدة النجاح ممكن في مرحلة التجهيز فقط؛ تتثبت بعد التفعيل. */
  async setPassRules(session: Session | null, yearId: string, rules: { minPresent: number; minScore: number }): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'deacons.year.manage', { serviceId: year.serviceId });
    if (year.status !== 'preparing') throw new ValidationError('قاعدة النجاح تتثبت عند تفعيل السنة.');
    this.assertRules(rules.minPresent, rules.minScore);
    const before = { minPresent: year.minPresent, minScore: year.minScore };
    return runAudited(this.deps, [DEACON_STORES.years], async () => {
      year.minPresent = rules.minPresent; year.minScore = rules.minScore; year.updatedAt = this.deps.clock.nowIso();
      await this.repos.years.update(year);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconYear', entityId: year.id, actor, before, after: rules } };
    });
  }

  async activateYear(session: Session | null, yearId: string): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'deacons.year.manage', { serviceId: year.serviceId });
    this.transition(year, 'active');
    if ((await this.repos.levels.listAll()).length === 0) throw new ValidationError('هيّئ المستويين أولًا.');
    if ((await this.repos.years.listAll()).some((y) => y.id !== year.id && y.status === 'active')) throw new ConflictError('توجد سنة نشطة؛ أغلقها أولًا.');
    return this.save(year, 'active', actor);
  }

  /** الإغلاق يتطلب اعتماد نتائج كل المقيدين (لا إغلاق بنتائج معلّقة). */
  async closeYear(session: Session | null, yearId: string): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'deacons.year.manage', { serviceId: year.serviceId });
    this.transition(year, 'closed');
    const rows = (await this.repos.enrollments.listAll()).filter((e) => e.yearId === year.id);
    if (rows.some((e) => !e.approved)) throw new ValidationError('اعتمد نتائج كل المقيدين قبل إغلاق السنة.');
    return this.save(year, 'closed', actor);
  }

  /** الأرشفة نهائية: لا إعادة فتح (قيد معتمد). */
  async archiveYear(session: Session | null, yearId: string): Promise<void> {
    const year = await this.requireYear(yearId);
    const actor = await this.auth.authorize(session, 'deacons.archive.manage', { serviceId: year.serviceId });
    this.transition(year, 'archived');
    return this.save(year, 'archived', actor);
  }

  private transition(year: DeaconYear, to: DeaconYear['status']): void {
    try { assertDeaconYearTransition(year.status, to); } catch { throw new ValidationError('انتقال غير مسموح لحالة السنة.'); }
  }

  private async save(year: DeaconYear, to: DeaconYear['status'], actor: import("../../../shared/application/actor.ts").ActorContext): Promise<void> {
    const before = { status: year.status };
    return runAudited(this.deps, [DEACON_STORES.years], async () => {
      const now = this.deps.clock.nowIso();
      year.status = to; year.updatedAt = now;
      if (to === 'closed') year.endDate = now.slice(0, 10);
      await this.repos.years.update(year);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconYear', entityId: year.id, actor, before, after: { status: to } } };
    });
  }

  private async requireYear(id: string): Promise<DeaconYear> {
    const y = await this.repos.years.getById(id);
    if (!y) throw new NotFoundError('السنة غير موجودة.');
    return y;
  }
}
