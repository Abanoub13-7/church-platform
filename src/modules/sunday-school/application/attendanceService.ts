import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { isAssignmentActive, isMembershipActive } from '../../identity/domain/service.ts';
import { NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import type { AttendanceState, SundaySchoolAttendance } from '../domain/meetings.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';

export interface AttendanceCounts { present: number; absent: number; apologized: number }

/**
 * رصد الحضور (بقرارات المستخدم 2026-11-28): الخادم لفصوله المكلَّف بها فقط، وأمين الخدمة لأي فصل بخدمته.
 * ثلاث حالات: حاضر/غائب/معتذر. الرصد على اجتماع مسودة فقط؛ المكتمل يحتاج إعادة فتح بطلب.
 * العرض أعداد خام بلا نسب (D6ب؛ معادلة الانتظام مؤجلة).
 */
export class SundaySchoolAttendanceService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  private async authorizeClass(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    return this.authorizeClassWith(session, classId, serviceId, ['sundaySchool.attendance.mark']);
  }

  /** اطلاع فقط: يشمل «المتابعة بالاطلاع» (المدير العام) — لا يُستخدم في أي كتابة. */
  private async authorizeClassViewOnly(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    return this.authorizeClassWith(session, classId, serviceId, ['sundaySchool.attendance.mark', 'sundaySchool.overview.view']);
  }

  private async authorizeClassWith(session: Session | null, classId: string, serviceId: string, perms: readonly ('sundaySchool.attendance.mark' | 'sundaySchool.overview.view')[]): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, perms);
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

  private async requireDraftMeeting(meetingId: string) {
    const meeting = await this.repos.meetings.getById(meetingId);
    if (!meeting) throw new NotFoundError('الاجتماع غير موجود.');
    if (meeting.status !== 'draft') throw new ValidationError('الاجتماع مكتمل؛ تعديل الرصد يتطلب إعادة فتحه بطلب وموافقة الأمين.');
    return meeting;
  }

  /** رصد/تعديل حالة مخدوم في اجتماع مسودة. المخدوم يجب أن يكون عضوًا ساريًا في فصل الاجتماع بسنته. */
  async markAttendance(session: Session | null, input: { meetingId: string; personId: string; state: AttendanceState }): Promise<SundaySchoolAttendance> {
    const meeting = await this.requireDraftMeeting(input.meetingId);
    const actor = await this.authorizeClass(session, meeting.classId, meeting.serviceId);
    const now = this.deps.clock.nowIso();
    const member = (await this.deps.repos.memberships.listByService(meeting.serviceId))
      .some((m) => m.personId === input.personId && m.unitId === meeting.classId && m.yearId === meeting.yearId && isMembershipActive(m, now));
    if (!member) throw new ValidationError('هذا الشخص ليس عضوًا ساريًا في فصل هذا الاجتماع.');
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.attendance], async () => {
      const existing = await this.repos.attendance.getByMeetingAndPerson(meeting.id, input.personId);
      if (existing) {
        if (existing.state === input.state) return { result: existing, audit: null };
        const before = { state: existing.state };
        existing.state = input.state;
        existing.markedBy = actor.actorId;
        existing.markedAt = now;
        await this.repos.attendance.update(existing);
        return { result: existing, audit: { action: 'update', entityType: 'sundaySchoolAttendance', entityId: existing.id, actor, before, after: { state: input.state } } };
      }
      const record: SundaySchoolAttendance = {
        id: this.deps.ids.next(), meetingId: meeting.id, personId: input.personId, state: input.state, markedBy: actor.actorId, markedAt: now,
      };
      await this.repos.attendance.add(record);
      return { result: record, audit: { action: 'create', entityType: 'sundaySchoolAttendance', entityId: record.id, actor, after: { meetingId: meeting.id, personId: input.personId, state: input.state } } };
    });
  }

  /** سجلات اجتماع مع أعداد خام (بلا نسب — D6ب). */
  async listAttendance(session: Session | null, meetingId: string): Promise<{ records: SundaySchoolAttendance[]; counts: AttendanceCounts }> {
    const meeting = await this.repos.meetings.getById(meetingId);
    if (!meeting) throw new NotFoundError('الاجتماع غير موجود.');
    await this.authorizeClassViewOnly(session, meeting.classId, meeting.serviceId);
    const records = await this.repos.attendance.listByMeeting(meetingId);
    const counts: AttendanceCounts = { present: 0, absent: 0, apologized: 0 };
    for (const r of records) counts[r.state] += 1;
    return { records, counts };
  }
}
