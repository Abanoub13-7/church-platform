import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { isAssignmentActive } from '../../identity/domain/service.ts';
import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import type { SundaySchoolMeetingReopenRequest } from '../domain/meetings.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';

/**
 * إعادة فتح الاجتماعات المكتملة — القواعد الصارمة المعتمدة (قرارات المستخدم 2026-11-28):
 * طلب بسبب مكتوب إلزامي من خادم الفصل المكلَّف؛ القرار لأمين الخدمة وحده؛ بلا مهلة زمنية؛
 * الرفض بسبب مكتوب؛ القبول يعيد الاجتماع مسودة. طلب يتيم (صاحبه فقد دخوله) يبقى قابلًا للبت — القرار لا يحتاج جلسة صاحبه (Arch 7.7).
 */
export class SundaySchoolReopenService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  /** طلب إعادة فتح: خادم مكلَّف بفصل الاجتماع، بسبب مكتوب، على اجتماع مكتمل بلا طلب معلّق. */
  async requestReopen(session: Session | null, input: { meetingId: string; reason: string }): Promise<SundaySchoolMeetingReopenRequest> {
    const meeting = await this.repos.meetings.getById(input.meetingId);
    if (!meeting) throw new NotFoundError('الاجتماع غير موجود.');
    if (meeting.status !== 'completed') throw new ValidationError('إعادة الفتح تخص اجتماعًا مكتملًا فقط.');
    const reason = input.reason.trim();
    if (reason === '') throw new ValidationError('سبب طلب إعادة الفتح إلزامي.');
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.meeting.reopen.request']);
    const now = this.deps.clock.nowIso();
    const servant = grants.find((g) => g.assignment.serviceId === meeting.serviceId);
    if (!servant) throw new PermissionError();
    const assigned = (await this.deps.repos.operationalAssignments.listByPerson(servant.personId))
      .some((a) => a.targetEntityId === meeting.classId && isAssignmentActive(a, now));
    if (!assigned) throw new PermissionError();
    const pending = (await this.repos.reopenRequests.listByMeeting(meeting.id)).some((r) => r.status === 'pending');
    if (pending) throw new ConflictError('يوجد طلب إعادة فتح معلّق لهذا الاجتماع بالفعل.');
    const actor = servant.actor;
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.reopenRequests], async () => {
      const request: SundaySchoolMeetingReopenRequest = {
        id: this.deps.ids.next(), meetingId: meeting.id, serviceId: meeting.serviceId, requestedBy: servant.personId,
        reason, status: 'pending', decidedBy: null, decidedAt: null, decisionReason: null, createdAt: now,
      };
      await this.repos.reopenRequests.add(request);
      return { result: request, audit: { action: 'create', entityType: 'sundaySchoolMeetingReopenRequest', entityId: request.id, actor, after: { meetingId: meeting.id, reason } } };
    });
  }

  /** بتّ الطلب: أمين الخدمة وحده. القبول يعيد الاجتماع مسودة؛ الرفض يلزم سببًا مكتوبًا. */
  async decideReopen(session: Session | null, input: { requestId: string; approve: boolean; decisionReason?: string }): Promise<void> {
    const request = await this.repos.reopenRequests.getById(input.requestId);
    if (!request) throw new NotFoundError('طلب إعادة الفتح غير موجود.');
    if (request.status !== 'pending') throw new ValidationError('هذا الطلب بُتّ فيه بالفعل.');
    const actor = await this.auth.authorize(session, 'sundaySchool.meeting.reopen.decide', { serviceId: request.serviceId });
    const reason = input.decisionReason?.trim() ?? '';
    if (!input.approve && reason === '') throw new ValidationError('سبب الرفض مكتوب وإلزامي.');
    const meeting = await this.repos.meetings.getById(request.meetingId);
    if (!meeting) throw new NotFoundError('الاجتماع غير موجود.');
    const stores = input.approve ? [SUNDAY_SCHOOL_STORES.reopenRequests, SUNDAY_SCHOOL_STORES.meetings] : [SUNDAY_SCHOOL_STORES.reopenRequests];
    return runAudited(this.deps, stores, async () => {
      const now = this.deps.clock.nowIso();
      request.status = input.approve ? 'approved' : 'rejected';
      request.decidedBy = actor.actorId;
      request.decidedAt = now;
      request.decisionReason = reason === '' ? null : reason;
      await this.repos.reopenRequests.update(request);
      const audits: { action: 'update'; entityType: string; entityId: string; actor: typeof actor; before?: unknown; after?: unknown }[] = [{ action: 'update', entityType: 'sundaySchoolMeetingReopenRequest', entityId: request.id, actor, before: { status: 'pending' }, after: { status: request.status } }];
      if (input.approve) {
        meeting.status = 'draft';
        meeting.completedAt = null;
        meeting.updatedAt = now;
        await this.repos.meetings.update(meeting);
        audits.push({ action: 'update' as const, entityType: 'sundaySchoolMeeting', entityId: meeting.id, actor, before: { status: 'completed' }, after: { status: 'draft', reopenedByRequest: request.id } });
      }
      return { result: undefined, audit: audits };
    });
  }

  /** طلبات الخدمة (للأمين)، اختياريًا بحالة معيّنة. */
  async listReopenRequests(session: Session | null, serviceId: string, status?: SundaySchoolMeetingReopenRequest['status']): Promise<SundaySchoolMeetingReopenRequest[]> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.meeting.reopen.decide', 'sundaySchool.overview.view']);
    if (!grants.some((g) => g.assignment.serviceId === serviceId || g.role.serviceCode === null)) throw new PermissionError();
    return this.repos.reopenRequests.listByService(serviceId, status);
  }
}
