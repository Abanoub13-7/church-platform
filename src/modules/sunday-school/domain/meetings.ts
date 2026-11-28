import { ValidationError } from '../../../shared/errors/appErrors.ts';

/**
 * اجتماعات مدارس الأحد وحضورها (مدارس الأحد 2) — القواعد المعتمدة:
 * - الاجتماع: مسودة ← مكتمل؛ إعادة الفتح بطلب بسبب مكتوب وموافقة أمين الخدمة وحده (بلا مهلة زمنية).
 * - التوليد بطلب صريح من الأمين مع معاينة ومنشئ مسجَّل (D7)؛ لا توليد تلقائي. المولَّد كله مسودة.
 * - الحضور ثلاث حالات: حاضر/غائب/معتذر، وتُعرض أعدادًا خامًا بلا نسب (D6ب؛ معادلة الانتظام مؤجلة).
 * - موضوع/درس الاجتماع حقل اختياري (قرار المستخدم 2026-11-28).
 */

export type SundaySchoolMeetingStatus = 'draft' | 'completed';
export type AttendanceState = 'present' | 'absent' | 'apologized';
export type ReopenRequestStatus = 'pending' | 'approved' | 'rejected';

export const ATTENDANCE_STATES: readonly { code: AttendanceState; label: string }[] = [
  { code: 'present', label: 'حاضر' },
  { code: 'absent', label: 'غائب' },
  { code: 'apologized', label: 'معتذر' },
];

export interface SundaySchoolMeeting {
  id: string;
  serviceId: string;
  classId: string;
  /** السنة الدراسية وقت إنشاء الاجتماع. */
  yearId: string | null;
  /** تاريخ الاجتماع (yyyy-mm-dd). */
  date: string;
  /** موضوع/درس اختياري. */
  topic: string | null;
  status: SundaySchoolMeetingStatus;
  /** دفعة التوليد التي أنتجته (D7: المنشئ مسجَّل)؛ null للإنشاء اليدوي. */
  generationBatchId: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SundaySchoolAttendance {
  id: string;
  meetingId: string;
  personId: string;
  state: AttendanceState;
  markedBy: string | null;
  markedAt: string;
}

export interface SundaySchoolMeetingReopenRequest {
  id: string;
  meetingId: string;
  /** مكرَّر من الاجتماع لفهرسة طلبات الخدمة مباشرة. */
  serviceId: string;
  requestedBy: string;
  /** سبب مكتوب إلزامي. */
  reason: string;
  status: ReopenRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  /** سبب الرفض مكتوب عند الرفض. */
  decisionReason: string | null;
  createdAt: string;
}

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertValidMeetingDate(date: string): void {
  if (!DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw new ValidationError('تاريخ الاجتماع غير صالح.');
}

export function normalizeTopic(topic: string | null | undefined): string | null {
  const t = topic?.trim() ?? '';
  return t === '' ? null : t;
}

/**
 * تواريخ يوم أسبوعي معيّن داخل فترة [from, to] شاملةً الطرفين (للمعاينة قبل التوليد — D7).
 * weekday: 0=الأحد … 6=السبت بتقويم UTC حتى لا تختلف النتيجة بين الأجهزة.
 */
export function weeklyDates(weekday: number, from: string, to: string): string[] {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new ValidationError('يوم الأسبوع غير صالح.');
  assertValidMeetingDate(from);
  assertValidMeetingDate(to);
  if (from > to) throw new ValidationError('بداية الفترة بعد نهايتها.');
  const out: string[] = [];
  const cur = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (cur.getUTCDay() !== weekday) cur.setUTCDate(cur.getUTCDate() + 1);
  while (cur.getTime() <= end.getTime()) {
    out.push(cur.toISOString().slice(0, 10));
    cur.setUTCDate(cur.getUTCDate() + 7);
  }
  return out;
}
