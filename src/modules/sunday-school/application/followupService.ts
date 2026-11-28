import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer, Grant } from '../../identity/application/authorizer.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { isAssignmentActive } from '../../identity/domain/service.ts';
import { NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { assertValidMeetingDate } from '../domain/meetings.ts';
import { FOLLOWUP_TYPES, type FollowUpType, type SundaySchoolFollowUp } from '../domain/followups.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';

export interface PendingFollowUp { personId: string; lastAbsenceDate: string; absenceCount: number }

/**
 * افتقاد مدارس الأحد (القواعد في domain/followups.ts). التسجيل عملية مدقَّقة على مخزن الافتقاد.
 * النطاق: التسجيل لخادم الفصل المكلَّف وأمين الخدمة؛ الاطلاع يضيف المدير العام (بلا كتابة).
 */
export class SundaySchoolFollowUpService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  private async pickClassActor(grants: readonly Grant[], classId: string, serviceId: string): Promise<ActorContext> {
    const now = this.deps.clock.nowIso();
    const wide = grants.find((g) => g.role.code !== 'SUNDAY_SCHOOL_SERVANT' && (g.assignment.serviceId === serviceId || g.role.serviceCode === null));
    if (wide) return wide.actor;
    const servant = grants.find((g) => g.assignment.serviceId === serviceId);
    if (!servant) throw new PermissionError();
    const assigned = (await this.deps.repos.operationalAssignments.listByPerson(servant.personId))
      .some((a) => a.targetEntityId === classId && isAssignmentActive(a, now));
    if (!assigned) throw new PermissionError();
    return servant.actor;
  }

  /** كتابة: خادم الفصل أو أمين الخدمة. */
  private async authorizeClassRecord(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.followup.record']);
    return this.pickClassActor(grants, classId, serviceId);
  }

  /** اطلاع: يضيف المدير العام (overview) بلا كتابة. */
  private async authorizeClassView(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.followup.record', 'sundaySchool.overview.view']);
    return this.pickClassActor(grants, classId, serviceId);
  }

  /** قائمة الافتقاد: غاب (لا معتذر) في اجتماع مكتمل ولم يُسجَّل له افتقاد بتاريخ لا يسبق آخر غياب. */
  async pendingFollowUps(session: Session | null, classId: string): Promise<PendingFollowUp[]> {
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    await this.authorizeClassView(session, classId, cls.serviceId);
    const meetings = (await this.repos.meetings.listByClass(classId)).filter((m) => m.status === 'completed');
    const absences = new Map<string, { last: string; count: number }>();
    for (const m of meetings) {
      const records = await this.repos.attendance.listByMeeting(m.id);
      for (const r of records) {
        if (r.state !== 'absent') continue;
        const cur = absences.get(r.personId);
        if (!cur) absences.set(r.personId, { last: m.date, count: 1 });
        else { cur.count += 1; if (m.date > cur.last) cur.last = m.date; }
      }
    }
    const followUps = await this.repos.followUps.listByClass(classId);
    const latestFollowUp = new Map<string, string>();
    for (const f of followUps) {
      const cur = latestFollowUp.get(f.personId);
      if (!cur || f.date > cur) latestFollowUp.set(f.personId, f.date);
    }
    return [...absences.entries()]
      .filter(([pid, a]) => {
        const fu = latestFollowUp.get(pid);
        return fu === undefined || fu < a.last;
      })
      .map(([pid, a]) => ({ personId: pid, lastAbsenceDate: a.last, absenceCount: a.count }))
      .sort((x, y) => y.lastAbsenceDate.localeCompare(x.lastAbsenceDate));
  }

  /** تسجيل افتقاد: تاريخ صحيح + نوع من القائمة + ملاحظة اختيارية. */
  async recordFollowUp(session: Session | null, input: { classId: string; personId: string; date: string; type: FollowUpType; note?: string | null }): Promise<SundaySchoolFollowUp> {
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    const actor = await this.authorizeClassRecord(session, input.classId, cls.serviceId);
    assertValidMeetingDate(input.date);
    if (!FOLLOWUP_TYPES.some((t) => t.code === input.type)) throw new ValidationError('نوع الافتقاد غير معروف.');
    if (input.personId.trim() === '') throw new ValidationError('الشخص إلزامي.');
    const note = input.note?.trim() ?? '';
    const now = this.deps.clock.nowIso();
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.followUps], async () => {
      const row: SundaySchoolFollowUp = {
        id: this.deps.ids.next(), serviceId: cls.serviceId, classId: input.classId, personId: input.personId,
        date: input.date, type: input.type, note: note === '' ? null : note, recordedBy: actor.actorId, createdAt: now,
      };
      await this.repos.followUps.add(row);
      return { result: row, audit: { action: 'create', entityType: 'sundaySchoolFollowUp', entityId: row.id, actor, after: { personId: row.personId, date: row.date, type: row.type } } };
    });
  }

  /** سجل افتقاد الفصل (الأحدث أولًا). */
  async listFollowUps(session: Session | null, classId: string): Promise<SundaySchoolFollowUp[]> {
    const cls = await this.repos.classes.getById(classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    await this.authorizeClassView(session, classId, cls.serviceId);
    return (await this.repos.followUps.listByClass(classId)).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }
}
