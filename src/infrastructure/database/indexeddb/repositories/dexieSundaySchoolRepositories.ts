import { ConflictError, mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { SundaySchoolRepositories } from '../../../../modules/sunday-school/domain/repositories.ts';
import type { SundaySchoolClass, SundaySchoolStage, SundaySchoolYear } from '../../../../modules/sunday-school/domain/structure.ts';
import type { SundaySchoolAttendance, SundaySchoolMeeting, SundaySchoolMeetingReopenRequest } from '../../../../modules/sunday-school/domain/meetings.ts';
import type { SundaySchoolFollowUp } from '../../../../modules/sunday-school/domain/followups.ts';
import type { ChurchDatabase } from '../database.ts';

async function guard<T>(work: () => Promise<T>, conflictMessage?: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const name = (e as { name?: string; inner?: { name?: string } })?.name;
    const inner = (e as { inner?: { name?: string } })?.inner?.name;
    if (conflictMessage && (name === 'ConstraintError' || inner === 'ConstraintError')) throw new ConflictError(conflictMessage, { cause: e });
    throw mapStorageError(e);
  }
}

export function createDexieSundaySchoolRepositories(db: ChurchDatabase): SundaySchoolRepositories {
  return {
    stages: {
      getById: (id) => guard(async () => (await db.sundaySchoolStages.get(id)) ?? null),
      listByService: (serviceId) => guard(() => db.sundaySchoolStages.where('serviceId').equals(serviceId).toArray()),
      add: (s: SundaySchoolStage) => guard(async () => { await db.sundaySchoolStages.add(s); }, 'المعرّف مكرر.'),
      update: (s: SundaySchoolStage) => guard(async () => { await db.sundaySchoolStages.put(s); }),
    },
    classes: {
      getById: (id) => guard(async () => (await db.sundaySchoolClasses.get(id)) ?? null),
      listByService: (serviceId) => guard(() => db.sundaySchoolClasses.where('serviceId').equals(serviceId).toArray()),
      listByStage: (stageId) => guard(() => db.sundaySchoolClasses.where('stageId').equals(stageId).toArray()),
      add: (c: SundaySchoolClass) => guard(async () => { await db.sundaySchoolClasses.add(c); }, 'المعرّف مكرر.'),
      update: (c: SundaySchoolClass) => guard(async () => { await db.sundaySchoolClasses.put(c); }),
    },
    years: {
      getById: (id) => guard(async () => (await db.sundaySchoolYears.get(id)) ?? null),
      listByService: (serviceId) => guard(() => db.sundaySchoolYears.where('serviceId').equals(serviceId).toArray()),
      add: (y: SundaySchoolYear) => guard(async () => { await db.sundaySchoolYears.add(y); }, 'المعرّف مكرر.'),
      update: (y: SundaySchoolYear) => guard(async () => { await db.sundaySchoolYears.put(y); }),
    },
    meetings: {
      getById: (id) => guard(async () => (await db.sundaySchoolMeetings.get(id)) ?? null),
      listByClass: (classId) => guard(() => db.sundaySchoolMeetings.where('classId').equals(classId).toArray()),
      listByService: (serviceId) => guard(() => db.sundaySchoolMeetings.where('serviceId').equals(serviceId).toArray()),
      findByClassAndDate: (classId, date) => guard(async () => (await db.sundaySchoolMeetings.where('[classId+date]').equals([classId, date]).first()) ?? null),
      add: (m: SundaySchoolMeeting) => guard(async () => { await db.sundaySchoolMeetings.add(m); }, 'المعرّف مكرر.'),
      addMany: (ms: SundaySchoolMeeting[]) => guard(async () => { await db.sundaySchoolMeetings.bulkAdd(ms); }, 'تعارض أثناء التوليد: يوجد اجتماع بنفس الفصل والتاريخ.'),
      update: (m: SundaySchoolMeeting) => guard(async () => { await db.sundaySchoolMeetings.put(m); }),
    },
    attendance: {
      listByMeeting: (meetingId) => guard(() => db.sundaySchoolAttendance.where('meetingId').equals(meetingId).toArray()),
      getByMeetingAndPerson: (meetingId, personId) => guard(async () => (await db.sundaySchoolAttendance.where('[meetingId+personId]').equals([meetingId, personId]).first()) ?? null),
      add: (r: SundaySchoolAttendance) => guard(async () => { await db.sundaySchoolAttendance.add(r); }, 'سجل حضور مكرر لنفس الاجتماع والشخص.'),
      update: (r: SundaySchoolAttendance) => guard(async () => { await db.sundaySchoolAttendance.put(r); }),
    },
    reopenRequests: {
      getById: (id) => guard(async () => (await db.sundaySchoolMeetingReopenRequests.get(id)) ?? null),
      listByMeeting: (meetingId) => guard(() => db.sundaySchoolMeetingReopenRequests.where('meetingId').equals(meetingId).toArray()),
      listByService: (serviceId, status) => guard(() => {
        const q = db.sundaySchoolMeetingReopenRequests.where('serviceId').equals(serviceId);
        return status === undefined ? q.toArray() : q.and((r) => r.status === status).toArray();
      }),
      add: (r: SundaySchoolMeetingReopenRequest) => guard(async () => { await db.sundaySchoolMeetingReopenRequests.add(r); }, 'المعرّف مكرر.'),
      update: (r: SundaySchoolMeetingReopenRequest) => guard(async () => { await db.sundaySchoolMeetingReopenRequests.put(r); }),
    },
    followUps: {
      listByClass: (classId) => guard(() => db.sundaySchoolFollowUps.where('classId').equals(classId).toArray()),
      add: (f: SundaySchoolFollowUp) => guard(async () => { await db.sundaySchoolFollowUps.add(f); }, 'المعرّف مكرر.'),
    },
  };
}
