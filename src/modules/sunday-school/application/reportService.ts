import type { Authorizer, Grant } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { isAssignmentActive } from '../../identity/domain/service.ts';
import { NotFoundError, PermissionError } from '../../../shared/errors/appErrors.ts';
import type { SundaySchoolClass, SundaySchoolStage } from '../domain/structure.ts';
import type { SundaySchoolRepositories } from '../domain/repositories.ts';

/**
 * تقارير الحضور المشتقة (D6ب): أعداد خام فقط (حاضر/غائب/معتذر) بلا نسب ولا معادلة انتظام.
 * لا تخزين جديد: كل الأرقام تُشتق عند الطلب من الاجتماعات وسجلات الحضور، فلا تنفصل عن مصدرها أبدًا.
 * النطاق: خادم الفصل المكلَّف لفصله، وأمين الخدمة والمدير العام (اطلاع) للخدمة كاملة.
 */

export interface MeetingCountRow { meetingId: string; date: string; status: 'draft' | 'completed'; topic: string | null; present: number; absent: number; apologized: number }
export interface ClassReportTotals { present: number; absent: number; apologized: number; meetingsCompleted: number; meetingsDraft: number }
export interface ClassReport { classId: string; className: string; stageName: string; totals: ClassReportTotals; meetings: MeetingCountRow[] }
export interface ServiceReportClass { classId: string; className: string; totals: ClassReportTotals }
export interface ServiceReportStage { stageId: string; stageName: string; order: number; totals: ClassReportTotals; classes: ServiceReportClass[] }
export interface ServiceReport { totals: ClassReportTotals; stages: ServiceReportStage[] }

const EMPTY: ClassReportTotals = { present: 0, absent: 0, apologized: 0, meetingsCompleted: 0, meetingsDraft: 0 };
const inRange = (date: string, from?: string, to?: string) => (!from || date >= from) && (!to || date <= to);

export class SundaySchoolReportService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  /** يضيف للعاملين «المتابعة بالاطلاع فقط» (المدير العام) بلا أي كتابة — نفس قاعدة قائمة الاجتماعات. */
  private async authorizeClassView(session: Session | null, classId: string, serviceId: string): Promise<void> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.attendance.mark', 'sundaySchool.overview.view']);
    const now = this.deps.clock.nowIso();
    const wide = grants.find((g) => g.role.code !== 'SUNDAY_SCHOOL_SERVANT' && (g.assignment.serviceId === serviceId || g.role.serviceCode === null));
    if (wide) return;
    const servant = grants.find((g: Grant) => g.assignment.serviceId === serviceId);
    if (!servant) throw new PermissionError();
    const assigned = (await this.deps.repos.operationalAssignments.listByPerson(servant.personId))
      .some((a) => a.targetEntityId === classId && isAssignmentActive(a, now));
    if (!assigned) throw new PermissionError();
  }

  private async classReportRows(cls: SundaySchoolClass, from?: string, to?: string): Promise<ClassReport['meetings']> {
    const meetings = (await this.repos.meetings.listByClass(cls.id))
      .filter((m) => inRange(m.date, from, to))
      .sort((a, b) => a.date.localeCompare(b.date));
    const rows: MeetingCountRow[] = [];
    for (const m of meetings) {
      const records = await this.repos.attendance.listByMeeting(m.id);
      rows.push({
        meetingId: m.id, date: m.date, status: m.status, topic: m.topic,
        present: records.filter((r) => r.state === 'present').length,
        absent: records.filter((r) => r.state === 'absent').length,
        apologized: records.filter((r) => r.state === 'apologized').length,
      });
    }
    return rows;
  }

  private static totalsOf(rows: MeetingCountRow[]): ClassReportTotals {
    const t = { ...EMPTY };
    for (const r of rows) {
      t.present += r.present; t.absent += r.absent; t.apologized += r.apologized;
      if (r.status === 'completed') t.meetingsCompleted += 1; else t.meetingsDraft += 1;
    }
    return t;
  }

  /** تقرير فصل: اجتماعاته في المدى بأعداده الخام + إجماليات. */
  async classReport(session: Session | null, input: { classId: string; from?: string; to?: string }): Promise<ClassReport> {
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    await this.authorizeClassView(session, cls.id, cls.serviceId);
    const stage = await this.repos.stages.getById(cls.stageId);
    const meetings = await this.classReportRows(cls, input.from, input.to);
    return { classId: cls.id, className: cls.name, stageName: stage?.name ?? '', totals: SundaySchoolReportService.totalsOf(meetings), meetings };
  }

  /** تقرير الخدمة كاملة: إجمالي كل فصل ومرحلة والخدمة — للأمين والمدير العام (اطلاع) فقط. */
  async serviceReport(session: Session | null, input: { serviceId: string; from?: string; to?: string }): Promise<ServiceReport> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.overview.view']);
    if (!grants.some((g) => g.assignment.serviceId === input.serviceId || g.role.serviceCode === null)) throw new PermissionError();
    const stages = (await this.repos.stages.listByService(input.serviceId)).sort((a, b) => a.order - b.order);
    const stageName = new Map<string, SundaySchoolStage>(stages.map((s) => [s.id, s]));
    const classes = await this.repos.classes.listByService(input.serviceId);
    const byStage = new Map<string, ServiceReportStage>();
    for (const cls of classes) {
      const rows = await this.classReportRows(cls, input.from, input.to);
      const totals = SundaySchoolReportService.totalsOf(rows);
      const stage = stageName.get(cls.stageId);
      const key = cls.stageId;
      if (!byStage.has(key)) byStage.set(key, { stageId: key, stageName: stage?.name ?? '', order: stage?.order ?? 0, totals: { ...EMPTY }, classes: [] });
      const bucket = byStage.get(key)!;
      bucket.classes.push({ classId: cls.id, className: cls.name, totals });
      bucket.totals.present += totals.present; bucket.totals.absent += totals.absent; bucket.totals.apologized += totals.apologized;
      bucket.totals.meetingsCompleted += totals.meetingsCompleted; bucket.totals.meetingsDraft += totals.meetingsDraft;
    }
    const stageList = [...byStage.values()].sort((a, b) => a.order - b.order);
    const totals = { ...EMPTY };
    for (const st of stageList) {
      totals.present += st.totals.present; totals.absent += st.totals.absent; totals.apologized += st.totals.apologized;
      totals.meetingsCompleted += st.totals.meetingsCompleted; totals.meetingsDraft += st.totals.meetingsDraft;
    }
    return { totals, stages: stageList };
  }
}
