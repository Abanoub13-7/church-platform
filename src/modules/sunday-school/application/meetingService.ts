import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer, Grant } from '../../identity/application/authorizer.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { isAssignmentActive } from '../../identity/domain/service.ts';
import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { assertValidMeetingDate, normalizeTopic, weeklyDates, type SundaySchoolMeeting } from '../domain/meetings.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../domain/repositories.ts';
import type { SundaySchoolClass } from '../domain/structure.ts';

export type GenerationScope = { kind: 'service' } | { kind: 'stage'; stageId: string } | { kind: 'class'; classId: string };
export interface GenerationInput { weekday: number; from: string; to: string; scope: GenerationScope; topic?: string | null }
export interface GenerationPreview { dates: string[]; classes: SundaySchoolClass[]; planned: number; existing: number }

/**
 * اجتماعات مدارس الأحد (مدارس الأحد 2) — بقرارات المستخدم 2026-11-28:
 * التوليد للأمين (خدمة/مرحلة/فصل، يوم أسبوعي + فترة، معاينة أولًا، والمولَّد مسودة ومنشئه مسجَّل — D7)؛
 * الإنشاء اليدوي للخادم في فصوله المكلَّف بها فقط؛ الإكمال لمن يرصد الحضور (خادم الفصل أو الأمين).
 */
export class SundaySchoolMeetingService {
  private readonly deps: IdentityDeps;
  private readonly repos: SundaySchoolRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: SundaySchoolRepositories, auth: Authorizer) {
    this.deps = deps;
    this.repos = repos;
    this.auth = auth;
  }

  private async scopedClasses(scope: GenerationScope): Promise<{ serviceId: string; classes: SundaySchoolClass[] }> {
    if (scope.kind === 'class') {
      const cls = await this.repos.classes.getById(scope.classId);
      if (!cls) throw new NotFoundError('الفصل غير موجود.');
      return { serviceId: cls.serviceId, classes: [cls] };
    }
    if (scope.kind === 'stage') {
      const stage = await this.repos.stages.getById(scope.stageId);
      if (!stage) throw new NotFoundError('المرحلة غير موجودة.');
      const classes = (await this.repos.classes.listByStage(stage.id)).filter((c) => c.status === 'active');
      return { serviceId: stage.serviceId, classes };
    }
    const svc = await this.deps.repos.services.getByCode('sunday-school');
    if (!svc) throw new NotFoundError('خدمة مدارس الأحد غير موجودة.');
    const classes = (await this.repos.classes.listByService(svc.id)).filter((c) => c.status === 'active');
    return { serviceId: svc.id, classes };
  }

  /** معاينة التوليد بلا كتابة: التواريخ والفصول المشمولة وما هو موجود مسبقًا. */
  async previewGeneration(session: Session | null, input: GenerationInput): Promise<GenerationPreview> {
    const { serviceId, classes } = await this.scopedClasses(input.scope);
    await this.auth.authorize(session, 'sundaySchool.meeting.generate', { serviceId });
    const dates = weeklyDates(input.weekday, input.from, input.to);
    let existing = 0;
    for (const c of classes) for (const d of dates) {
      if (await this.repos.meetings.findByClassAndDate(c.id, d)) existing += 1;
    }
    return { dates, classes, planned: dates.length * classes.length - existing, existing };
  }

  /** توليد معتمَد بعد المعاينة: ينشئ المسودات ويتخطى الموجود (فصل+تاريخ) بلا خطأ. */
  async generateMeetings(session: Session | null, input: GenerationInput): Promise<{ created: number; skipped: number; batchId: string }> {
    const { serviceId, classes } = await this.scopedClasses(input.scope);
    const actor = await this.auth.authorize(session, 'sundaySchool.meeting.generate', { serviceId });
    const dates = weeklyDates(input.weekday, input.from, input.to);
    const activeYear = (await this.repos.years.listByService(serviceId)).find((y) => y.status === 'active') ?? null;
    const batchId = this.deps.ids.next();
    const topic = normalizeTopic(input.topic);
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.meetings], async () => {
      const now = this.deps.clock.nowIso();
      const toCreate: SundaySchoolMeeting[] = [];
      let skipped = 0;
      for (const c of classes) {
        for (const d of dates) {
          if (await this.repos.meetings.findByClassAndDate(c.id, d)) { skipped += 1; continue; }
          toCreate.push({
            id: this.deps.ids.next(), serviceId, classId: c.id, yearId: activeYear?.id ?? null, date: d, topic,
            status: 'draft', generationBatchId: batchId, createdBy: actor.actorId, createdAt: now, updatedAt: now, completedAt: null,
          });
        }
      }
      await this.repos.meetings.addMany(toCreate);
      return {
        result: { created: toCreate.length, skipped, batchId },
        audit: { action: 'create', entityType: 'sundaySchoolMeetingBatch', entityId: batchId, actor, after: { scope: input.scope.kind, weekday: input.weekday, from: input.from, to: input.to, created: toCreate.length, skipped } },
      };
    });
  }

  /** إنشاء يدوي لاجتماع واحد: الخادم في فصوله المكلَّف بها فقط. */
  async createManualMeeting(session: Session | null, input: { classId: string; date: string; topic?: string | null }): Promise<SundaySchoolMeeting> {
    const cls = await this.repos.classes.getById(input.classId);
    if (!cls) throw new NotFoundError('الفصل غير موجود.');
    if (cls.status !== 'active') throw new ValidationError('لا يمكن إنشاء اجتماع لفصل غير نشط.');
    assertValidMeetingDate(input.date);
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.meeting.create']);
    const now = this.deps.clock.nowIso();
    // أمين الخدمة يعمل كل شيء في مدارس الأحد (قرار المستخدم 2026-11-28)؛ الخادم في فصوله المكلَّف بها فقط.
    const wide = grants.find((g) => g.role.code !== 'SUNDAY_SCHOOL_SERVANT' && (g.assignment.serviceId === cls.serviceId || g.role.serviceCode === null));
    const servant = grants.find((g) => g.role.code === 'SUNDAY_SCHOOL_SERVANT' && g.assignment.serviceId === cls.serviceId);
    if (!wide && !servant) throw new PermissionError();
    if (!wide && servant) {
      const assigned = (await this.deps.repos.operationalAssignments.listByPerson(servant.personId))
        .some((a) => a.targetEntityId === cls.id && isAssignmentActive(a, now));
      if (!assigned) throw new PermissionError();
    }
    const actor = (wide ?? servant)!.actor;
    if (await this.repos.meetings.findByClassAndDate(cls.id, input.date)) throw new ConflictError('يوجد اجتماع لهذا الفصل في هذا التاريخ بالفعل.');
    const activeYear = (await this.repos.years.listByService(cls.serviceId)).find((y) => y.status === 'active') ?? null;
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.meetings], async () => {
      const meeting: SundaySchoolMeeting = {
        id: this.deps.ids.next(), serviceId: cls.serviceId, classId: cls.id, yearId: activeYear?.id ?? null, date: input.date,
        topic: normalizeTopic(input.topic), status: 'draft', generationBatchId: null, createdBy: actor.actorId, createdAt: now, updatedAt: now, completedAt: null,
      };
      await this.repos.meetings.add(meeting);
      return { result: meeting, audit: { action: 'create', entityType: 'sundaySchoolMeeting', entityId: meeting.id, actor, after: { classId: cls.id, date: input.date, manual: true } } };
    });
  }

  /** إكمال اجتماع مسودة: خادم الفصل المكلَّف أو أمين الخدمة. */
  async completeMeeting(session: Session | null, meetingId: string): Promise<void> {
    const meeting = await this.repos.meetings.getById(meetingId);
    if (!meeting) throw new NotFoundError('الاجتماع غير موجود.');
    if (meeting.status !== 'draft') throw new ValidationError('الاجتماع مكتمل بالفعل؛ إعادة الفتح تكون بطلب.');
    const actor = await this.authorizeClassOperation(session, meeting.classId, meeting.serviceId);
    return runAudited(this.deps, [SUNDAY_SCHOOL_STORES.meetings], async () => {
      const now = this.deps.clock.nowIso();
      meeting.status = 'completed';
      meeting.completedAt = now;
      meeting.updatedAt = now;
      await this.repos.meetings.update(meeting);
      return { result: undefined, audit: { action: 'update', entityType: 'sundaySchoolMeeting', entityId: meeting.id, actor, before: { status: 'draft' }, after: { status: 'completed' } } };
    });
  }

  /** نطاق العملية على فصل (كتابة): أمين الخدمة (أي فصل) أو خادم مكلَّف به. يعيد فاعل التدقيق. */
  private async authorizeClassOperation(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.attendance.mark']);
    return this.pickClassActor(grants, classId, serviceId);
  }

  /** نطاق الاطلاع على فصل: يضيف للعاملين «المتابعة بالاطلاع فقط» (المدير العام) بلا أي كتابة. */
  private async authorizeClassView(session: Session | null, classId: string, serviceId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.attendance.mark', 'sundaySchool.overview.view']);
    return this.pickClassActor(grants, classId, serviceId);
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

  /** قائمة اجتماعات فصل (خادمه أو أمين الخدمة) أو خدمة كاملة (للأمين). */
  async listMeetings(session: Session | null, filter: { classId: string } | { serviceId: string }): Promise<SundaySchoolMeeting[]> {
    if ('classId' in filter) {
      const meeting0 = await this.repos.classes.getById(filter.classId);
      if (!meeting0) throw new NotFoundError('الفصل غير موجود.');
      await this.authorizeClassView(session, filter.classId, meeting0.serviceId);
      return (await this.repos.meetings.listByClass(filter.classId)).sort((a, b) => a.date.localeCompare(b.date));
    }
    const grants = await this.auth.authorizeAny(session, ['sundaySchool.meeting.generate', 'sundaySchool.overview.view']);
    if (!grants.some((g) => g.assignment.serviceId === filter.serviceId || g.role.serviceCode === null)) throw new PermissionError();
    return (await this.repos.meetings.listByService(filter.serviceId)).sort((a, b) => a.date.localeCompare(b.date));
  }
}
