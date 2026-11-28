import { ConflictError } from '../../shared/errors/appErrors.ts';
import type { SundaySchoolClass, SundaySchoolStage, SundaySchoolYear } from '../../modules/sunday-school/domain/structure.ts';
import type { SundaySchoolAttendance, SundaySchoolMeeting, SundaySchoolMeetingReopenRequest } from '../../modules/sunday-school/domain/meetings.ts';
import type { SundaySchoolFollowUp } from '../../modules/sunday-school/domain/followups.ts';
import { SUNDAY_SCHOOL_STORES, type SundaySchoolRepositories } from '../../modules/sunday-school/domain/repositories.ts';
import type { InMemoryDatabase } from './inMemoryDatabase.ts';

/** مستودعات مدارس الأحد على محاكي الذاكرة (للاختبار فقط). */
export function createInMemorySundaySchoolRepositories(db: InMemoryDatabase): SundaySchoolRepositories {
  const table = <T extends { id: string }>(store: string) => ({
    get: async (id: string) => ((db.read(store, id) as T | undefined) ?? null),
    all: () => db.all(store) as T[],
    add: async (row: T) => {
      if (db.table(store).has(row.id)) throw new ConflictError('المعرّف مكرر.');
      db.write(store, row.id, row);
    },
    update: async (row: T) => {
      if (!db.table(store).has(row.id)) throw new Error(`NotFoundError: ${store}/${row.id}`);
      db.write(store, row.id, row);
    },
  });
  const stages = table<SundaySchoolStage>(SUNDAY_SCHOOL_STORES.stages);
  const classes = table<SundaySchoolClass>(SUNDAY_SCHOOL_STORES.classes);
  const years = table<SundaySchoolYear>(SUNDAY_SCHOOL_STORES.years);
  const meetings = table<SundaySchoolMeeting>(SUNDAY_SCHOOL_STORES.meetings);
  const attendance = table<SundaySchoolAttendance>(SUNDAY_SCHOOL_STORES.attendance);
  const reopenRequests = table<SundaySchoolMeetingReopenRequest>(SUNDAY_SCHOOL_STORES.reopenRequests);
  const followUps = table<SundaySchoolFollowUp>(SUNDAY_SCHOOL_STORES.followUps);
  return {
    stages: {
      getById: stages.get,
      listByService: async (serviceId) => stages.all().filter((s) => s.serviceId === serviceId),
      add: stages.add,
      update: stages.update,
    },
    classes: {
      getById: classes.get,
      listByService: async (serviceId) => classes.all().filter((c) => c.serviceId === serviceId),
      listByStage: async (stageId) => classes.all().filter((c) => c.stageId === stageId),
      add: classes.add,
      update: classes.update,
    },
    years: {
      getById: years.get,
      listByService: async (serviceId) => years.all().filter((y) => y.serviceId === serviceId),
      add: years.add,
      update: years.update,
    },
    meetings: {
      getById: meetings.get,
      listByClass: async (classId) => meetings.all().filter((m) => m.classId === classId),
      listByService: async (serviceId) => meetings.all().filter((m) => m.serviceId === serviceId),
      findByClassAndDate: async (classId, date) => meetings.all().find((m) => m.classId === classId && m.date === date) ?? null,
      add: meetings.add,
      addMany: async (ms) => {
        for (const m of ms) {
          if (meetings.all().some((x) => x.classId === m.classId && x.date === m.date)) throw new ConflictError('تعارض أثناء التوليد: يوجد اجتماع بنفس الفصل والتاريخ.');
        }
        for (const m of ms) await meetings.add(m);
      },
      update: meetings.update,
    },
    attendance: {
      listByMeeting: async (meetingId) => attendance.all().filter((a) => a.meetingId === meetingId),
      getByMeetingAndPerson: async (meetingId, personId) => attendance.all().find((a) => a.meetingId === meetingId && a.personId === personId) ?? null,
      add: attendance.add,
      update: attendance.update,
    },
    reopenRequests: {
      getById: reopenRequests.get,
      listByMeeting: async (meetingId) => reopenRequests.all().filter((r) => r.meetingId === meetingId),
      listByService: async (serviceId, status) => reopenRequests.all().filter((r) => r.serviceId === serviceId && (status === undefined || r.status === status)),
      add: reopenRequests.add,
      update: reopenRequests.update,
    },
    followUps: {
      listByClass: async (classId) => followUps.all().filter((f) => f.classId === classId),
      add: followUps.add,
    },
  };
}
