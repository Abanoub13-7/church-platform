import type { SundaySchoolClass, SundaySchoolStage, SundaySchoolYear } from './structure.ts';
import type { SundaySchoolAttendance, SundaySchoolMeeting, SundaySchoolMeetingReopenRequest } from './meetings.ts';
import type { SundaySchoolFollowUp } from './followups.ts';

/** لا delete في أي مستودع (حفظ التاريخ). */
export interface SundaySchoolStageRepository {
  getById(id: string): Promise<SundaySchoolStage | null>;
  listByService(serviceId: string): Promise<SundaySchoolStage[]>;
  add(stage: SundaySchoolStage): Promise<void>;
  update(stage: SundaySchoolStage): Promise<void>;
}
export interface SundaySchoolClassRepository {
  getById(id: string): Promise<SundaySchoolClass | null>;
  listByService(serviceId: string): Promise<SundaySchoolClass[]>;
  listByStage(stageId: string): Promise<SundaySchoolClass[]>;
  add(cls: SundaySchoolClass): Promise<void>;
  update(cls: SundaySchoolClass): Promise<void>;
}
export interface SundaySchoolYearRepository {
  getById(id: string): Promise<SundaySchoolYear | null>;
  listByService(serviceId: string): Promise<SundaySchoolYear[]>;
  add(year: SundaySchoolYear): Promise<void>;
  update(year: SundaySchoolYear): Promise<void>;
}

export interface SundaySchoolMeetingRepository {
  getById(id: string): Promise<SundaySchoolMeeting | null>;
  listByClass(classId: string): Promise<SundaySchoolMeeting[]>;
  listByService(serviceId: string): Promise<SundaySchoolMeeting[]>;
  /** اجتماع بنفس الفصل والتاريخ (منع التكرار داخل التوليد والإنشاء اليدوي). */
  findByClassAndDate(classId: string, date: string): Promise<SundaySchoolMeeting | null>;
  add(meeting: SundaySchoolMeeting): Promise<void>;
  addMany(meetings: SundaySchoolMeeting[]): Promise<void>;
  update(meeting: SundaySchoolMeeting): Promise<void>;
}
export interface SundaySchoolAttendanceRepository {
  listByMeeting(meetingId: string): Promise<SundaySchoolAttendance[]>;
  getByMeetingAndPerson(meetingId: string, personId: string): Promise<SundaySchoolAttendance | null>;
  add(record: SundaySchoolAttendance): Promise<void>;
  update(record: SundaySchoolAttendance): Promise<void>;
}
export interface SundaySchoolReopenRequestRepository {
  getById(id: string): Promise<SundaySchoolMeetingReopenRequest | null>;
  listByMeeting(meetingId: string): Promise<SundaySchoolMeetingReopenRequest[]>;
  listByService(serviceId: string, status?: SundaySchoolMeetingReopenRequest['status']): Promise<SundaySchoolMeetingReopenRequest[]>;
  add(request: SundaySchoolMeetingReopenRequest): Promise<void>;
  update(request: SundaySchoolMeetingReopenRequest): Promise<void>;
}

export interface SundaySchoolFollowUpRepository {
  listByClass(classId: string): Promise<SundaySchoolFollowUp[]>;
  add(row: SundaySchoolFollowUp): Promise<void>;
}

export interface SundaySchoolRepositories {
  stages: SundaySchoolStageRepository;
  classes: SundaySchoolClassRepository;
  years: SundaySchoolYearRepository;
  meetings: SundaySchoolMeetingRepository;
  attendance: SundaySchoolAttendanceRepository;
  reopenRequests: SundaySchoolReopenRequestRepository;
  followUps: SundaySchoolFollowUpRepository;
}

export const SUNDAY_SCHOOL_STORES = {
  stages: 'sundaySchoolStages',
  classes: 'sundaySchoolClasses',
  years: 'sundaySchoolYears',
  meetings: 'sundaySchoolMeetings',
  attendance: 'sundaySchoolAttendance',
  reopenRequests: 'sundaySchoolMeetingReopenRequests',
  followUps: 'sundaySchoolFollowUps',
} as const;
