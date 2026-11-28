import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { SERVICE_CODES } from '../../identity/domain/roles.ts';
import { IDENTITY_STORES } from '../../identity/domain/repositories.ts';
import { validateFullName, type Person } from '../../identity/domain/person.ts';
import type { ServiceMembership } from '../../identity/domain/service.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { assertValidMeetingDate } from '../../sunday-school/domain/meetings.ts';
import {
  DEACON_ATTENDANCE_STATES, computeOutcome, type DeaconAttendance, type DeaconAttendanceState, type DeaconDestination, type DeaconEnrollment, type DeaconYear,
} from '../domain/deacons.ts';
import { DEACON_STORES, type DeaconsRepositories } from '../domain/repositories.ts';

export interface DeaconRow { enrollment: DeaconEnrollment; fullName: string; present: number; absent: number; apologized: number }
export interface DeaconClassReport { classId: string; className: string; present: number; absent: number; apologized: number; enrolled: number; passed: number; failed: number; pending: number }
export interface DeaconYearReport { year: DeaconYear; totals: { present: number; absent: number; apologized: number; enrolled: number; passed: number; failed: number; pending: number }; classes: DeaconClassReport[] }

/** الشمامسة: القيد والحضور والدرجات والاعتماد والترحيل والتقارير. السنة المغلقة/المؤرشفة بلا أي كتابة. */
export class DeaconRegistryService {
  private readonly deps: IdentityDeps;
  private readonly repos: DeaconsRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: DeaconsRepositories, auth: Authorizer) { this.deps = deps; this.repos = repos; this.auth = auth; }

  private async serviceId(): Promise<string> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.DEACONS_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدرسة الشمامسة غير موجودة.');
    return svc.id;
  }
  private async year(id: string): Promise<DeaconYear> {
    const y = await this.repos.years.getById(id);
    if (!y) throw new NotFoundError('السنة غير موجودة.');
    return y;
  }
  private assertWritable(y: DeaconYear, allowPreparing = false): void {
    if (y.status === 'active' || (allowPreparing && y.status === 'preparing')) return;
    throw new ValidationError(y.status === 'closed' || y.status === 'archived' ? 'السنة مغلقة؛ لا كتابة على سجلاتها.' : 'السنة لم تبدأ بعد.');
  }

  /** قيد شماس جديد: ينشئ الشخص وقيده في الفصل معًا (قرار مفوَّض: المدير يُنشئ شمامسته دون بحث في بقية الأشخاص). */
  async addDeacon(session: Session | null, input: { fullName: string; classId: string; yearId: string }): Promise<DeaconEnrollment> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.enrollment.manage', { serviceId });
    const fullName = validateFullName(input.fullName);
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls || cls.status !== 'active') throw new NotFoundError('الفصل غير موجود أو موقوف.');
    const year = await this.year(input.yearId);
    this.assertWritable(year, true);
    const now = this.deps.clock.nowIso();
    const personId = this.deps.ids.next();
    return runAudited(this.deps, [IDENTITY_STORES.persons, IDENTITY_STORES.memberships, DEACON_STORES.enrollments], async () => {
      const person: Person = { id: personId, fullName, status: 'active', createdAt: now, createdBy: actor.actorId, updatedAt: now, updatedBy: actor.actorId };
      await this.deps.repos.persons.add(person);
      const enr = await this.insertEnrollment(personId, cls.id, cls.levelId, year, serviceId, now);
      return { result: enr, audit: [
        { action: 'create', entityType: 'person', entityId: personId, actor, after: { fullName } },
        { action: 'create', entityType: 'deaconEnrollment', entityId: enr.id, actor, after: { personId, classId: cls.id, yearId: year.id } },
      ] };
    });
  }

  private async insertEnrollment(personId: string, classId: string, levelId: string, year: DeaconYear, serviceId: string, now: string): Promise<DeaconEnrollment> {
    const membership: ServiceMembership = {
      id: this.deps.ids.next(), personId, serviceId, membershipType: 'served', unitId: classId, yearId: year.id, status: 'active',
      startDate: now, endDate: null, createdAt: now, updatedAt: now,
    };
    await this.deps.repos.memberships.add(membership);
    const enr: DeaconEnrollment = {
      id: this.deps.ids.next(), serviceId, yearId: year.id, classId, levelId, personId, score: null, outcome: 'pending',
      approved: false, approvedBy: null, approvedAt: null, destination: null, createdAt: now, updatedAt: now,
    };
    await this.repos.enrollments.add(enr);
    return enr;
  }

  private async readGrants(session: Session | null) {
    return this.auth.authorizeAny(session, ['deacons.year.manage', 'deacons.attendance.manage', 'deacons.report.view', 'deacons.exam.manage']);
  }

  /** شمامسة فصل في سنة مع أعداد حضورهم الخام. */
  async listDeacons(session: Session | null, classId: string, yearId: string): Promise<DeaconRow[]> {
    await this.readGrants(session);
    const rows = (await this.repos.enrollments.listAll()).filter((e) => e.classId === classId && e.yearId === yearId);
    const att = (await this.repos.attendance.listAll()).filter((a) => a.classId === classId && a.yearId === yearId);
    const out: DeaconRow[] = [];
    for (const enrollment of rows) {
      const p = await this.deps.repos.persons.getById(enrollment.personId);
      const mine = att.filter((a) => a.personId === enrollment.personId);
      out.push({
        enrollment, fullName: p?.fullName ?? enrollment.personId,
        present: mine.filter((a) => a.state === 'present').length, absent: mine.filter((a) => a.state === 'absent').length, apologized: mine.filter((a) => a.state === 'apologized').length,
      });
    }
    return out;
  }

  /** رصد الحضور: النائب (deacons.attendance.manage) فقط، لتاريخ وفصل في سنة نشطة. تعديل رصد سابق بالتاريخ نفسه مسموح (آخر قيمة). */
  async markAttendance(session: Session | null, input: { classId: string; yearId: string; date: string; personId: string; state: DeaconAttendanceState }): Promise<DeaconAttendance> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.attendance.manage', { serviceId });
    assertValidMeetingDate(input.date);
    if (!DEACON_ATTENDANCE_STATES.some((s) => s.code === input.state)) throw new ValidationError('حالة الحضور غير معروفة.');
    const year = await this.year(input.yearId);
    this.assertWritable(year);
    const enr = (await this.repos.enrollments.listAll()).find((e) => e.yearId === year.id && e.classId === input.classId && e.personId === input.personId);
    if (!enr) throw new NotFoundError('الشماس غير مقيد في هذا الفصل لهذه السنة.');
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls || cls.status !== 'active') throw new ValidationError('الفصل موقوف.');
    const now = this.deps.clock.nowIso();
    const existing = (await this.repos.attendance.listAll()).find((a) => a.classId === input.classId && a.yearId === year.id && a.personId === input.personId && a.date === input.date);
    return runAudited(this.deps, [DEACON_STORES.attendance], async () => {
      if (existing) {
        const before = { state: existing.state };
        existing.state = input.state; existing.markedBy = actor.actorId; existing.markedAt = now;
        await this.repos.attendance.update(existing);
        return { result: existing, audit: { action: 'update', entityType: 'deaconAttendance', entityId: existing.id, actor, before, after: { state: input.state } } };
      }
      const row: DeaconAttendance = { id: this.deps.ids.next(), serviceId, yearId: year.id, classId: input.classId, date: input.date, personId: input.personId, state: input.state, markedBy: actor.actorId, markedAt: now };
      await this.repos.attendance.add(row);
      return { result: row, audit: { action: 'create', entityType: 'deaconAttendance', entityId: row.id, actor, after: { date: row.date, state: row.state } } };
    });
  }

  /** إدخال الدرجة (من 100) قبل الاعتماد. */
  async recordScore(session: Session | null, enrollmentId: string, score: number): Promise<void> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.exam.manage', { serviceId });
    const enr = await this.repos.enrollments.getById(enrollmentId);
    if (!enr) throw new NotFoundError('القيد غير موجود.');
    this.assertWritable(await this.year(enr.yearId));
    if (enr.approved) throw new ValidationError('النتيجة معتمدة؛ لا تعديل.');
    if (typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 100) throw new ValidationError('الدرجة بين 0 و100.');
    const before = { score: enr.score };
    return runAudited(this.deps, [DEACON_STORES.enrollments], async () => {
      enr.score = score; enr.updatedAt = this.deps.clock.nowIso();
      await this.repos.enrollments.update(enr);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconEnrollment', entityId: enr.id, actor, before, after: { score } } };
    });
  }

  /** اعتماد نتائج السنة جماعيًا: يشترط درجة لكل مقيد، ويحسب الناجح/الراسب بقاعدة السنة المثبتة. */
  async approveYearResults(session: Session | null, yearId: string): Promise<{ approved: number; passed: number; failed: number }> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.result.approve', { serviceId });
    const year = await this.year(yearId);
    this.assertWritable(year);
    const rows = (await this.repos.enrollments.listAll()).filter((e) => e.yearId === year.id && !e.approved);
    if (rows.length === 0) throw new ValidationError('لا نتائج معلّقة للاعتماد.');
    const missing = rows.filter((e) => e.score === null).length;
    if (missing > 0) throw new ValidationError(`${missing} شماس بلا درجة؛ أدخلها قبل الاعتماد.`);
    const att = (await this.repos.attendance.listAll()).filter((a) => a.yearId === year.id && a.state === 'present');
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [DEACON_STORES.enrollments], async () => {
      let passed = 0; let failed = 0;
      for (const e of rows) {
        const present = att.filter((a) => a.personId === e.personId && a.classId === e.classId).length;
        e.outcome = computeOutcome(present, e.score!, year);
        e.approved = true; e.approvedBy = actor.actorId; e.approvedAt = now; e.updatedAt = now;
        await this.repos.enrollments.update(e);
        if (e.outcome === 'passed') passed += 1; else failed += 1;
      }
      return { result: { approved: rows.length, passed, failed }, audit: { action: 'update', entityType: 'deaconYearResults', entityId: year.id, actor, after: { approved: rows.length, passed, failed } } };
    });
  }

  /**
   * ترحيل جماعي من سنة مغلقة إلى سنة (تجهيز/نشطة). لكل فصل مصدر: فصل هدف للناجحين (المستوى التالي) وفصل للراسبين (إعادة المستوى).
   * ناجح المستوى الثاني يتخرج بلا فصل هدف. لا يُرحَّل قيد مرتين.
   */
  async rollover(session: Session | null, input: { fromYearId: string; toYearId: string; classMap: Record<string, { passedTo?: string; failedTo?: string }> }): Promise<{ moved: number; graduated: number; repeated: number }> {
    const serviceId = await this.serviceId();
    const actor = await this.auth.authorize(session, 'deacons.rollover.execute', { serviceId });
    const from = await this.year(input.fromYearId);
    const to = await this.year(input.toYearId);
    if (from.status !== 'closed') throw new ValidationError('الترحيل من سنة مغلقة فقط.');
    this.assertWritable(to, true);
    const levels = (await this.repos.levels.listAll()).sort((a, b) => a.order - b.order);
    const lastLevel = levels[levels.length - 1];
    const sources = (await this.repos.enrollments.listAll()).filter((e) => e.yearId === from.id && e.approved && e.destination === null);
    if (sources.length === 0) throw new ValidationError('لا قيود قابلة للترحيل.');
    const targetOf = async (e: DeaconEnrollment) => {
      const wantsNext = e.outcome === 'passed' && e.levelId !== lastLevel?.id;
      if (e.outcome === 'passed' && e.levelId === lastLevel?.id) return { kind: 'graduated' as const, cls: null };
      const id = e.outcome === 'passed' ? input.classMap[e.classId]?.passedTo : input.classMap[e.classId]?.failedTo;
      if (!id) throw new ValidationError('حدد الفصل الهدف لكل فصل مصدر.');
      const cls = await this.repos.classes.getById(id);
      if (!cls || cls.status !== 'active') throw new ValidationError('فصل هدف غير موجود أو موقوف.');
      const srcLevel = levels.find((l) => l.id === e.levelId)!;
      const expected = wantsNext ? levels.find((l) => l.order === srcLevel.order + 1)?.id : srcLevel.id;
      if (cls.levelId !== expected) throw new ValidationError('مستوى الفصل الهدف لا يطابق النتيجة (ناجح: المستوى التالي، راسب: نفس المستوى).');
      return { kind: wantsNext ? 'next-level' as const : 'repeat' as const, cls };
    };
    const plan = [] as { e: DeaconEnrollment; kind: DeaconDestination; clsId: string | null; levelId: string | null }[];
    for (const e of sources) {
      const t = await targetOf(e);
      plan.push({ e, kind: t.kind, clsId: t.cls?.id ?? null, levelId: t.cls?.levelId ?? null });
    }
    const now = this.deps.clock.nowIso();
    const already = (await this.repos.enrollments.listAll()).filter((x) => x.yearId === to.id);
    return runAudited(this.deps, [IDENTITY_STORES.memberships, DEACON_STORES.enrollments], async () => {
      let moved = 0; let graduated = 0; let repeated = 0;
      for (const p of plan) {
        if (p.kind === 'graduated') graduated += 1;
        else {
          if (already.some((x) => x.personId === p.e.personId)) throw new ConflictError('أحد الشمامسة مقيد بالفعل في السنة الهدف.');
          await this.insertEnrollment(p.e.personId, p.clsId!, p.levelId!, to, serviceId, now);
          moved += 1; if (p.kind === 'repeat') repeated += 1;
        }
        p.e.destination = p.kind; p.e.updatedAt = now;
        await this.repos.enrollments.update(p.e);
      }
      return { result: { moved, graduated, repeated }, audit: { action: 'update', entityType: 'deaconRollover', entityId: from.id, actor, after: { toYearId: to.id, moved, graduated, repeated } } };
    });
  }

  /** تقرير سنة: أعداد خام (حاضر/غائب/معتذر) وأعداد النتائج، لكل فصل. */
  async yearReport(session: Session | null, yearId: string): Promise<DeaconYearReport> {
    await this.auth.authorizeAny(session, ['deacons.report.view']);
    const year = await this.year(yearId);
    const classes = await this.repos.classes.listAll();
    const enr = (await this.repos.enrollments.listAll()).filter((e) => e.yearId === year.id);
    const att = (await this.repos.attendance.listAll()).filter((a) => a.yearId === year.id);
    const mk = (cls: { id: string; name: string }): DeaconClassReport => {
      const es = enr.filter((e) => e.classId === cls.id); const as = att.filter((a) => a.classId === cls.id);
      return {
        classId: cls.id, className: cls.name, enrolled: es.length,
        present: as.filter((a) => a.state === 'present').length, absent: as.filter((a) => a.state === 'absent').length, apologized: as.filter((a) => a.state === 'apologized').length,
        passed: es.filter((e) => e.outcome === 'passed').length, failed: es.filter((e) => e.outcome === 'failed').length, pending: es.filter((e) => e.outcome === 'pending').length,
      };
    };
    const rows = classes.filter((c) => enr.some((e) => e.classId === c.id)).map(mk);
    const sum = (k: keyof Omit<DeaconClassReport, 'classId' | 'className'>) => rows.reduce((n, r) => n + r[k], 0);
    return { year, classes: rows, totals: { present: sum('present'), absent: sum('absent'), apologized: sum('apologized'), enrolled: sum('enrolled'), passed: sum('passed'), failed: sum('failed'), pending: sum('pending') } };
  }
}
