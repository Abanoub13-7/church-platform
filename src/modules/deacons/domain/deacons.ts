/**
 * مدرسة الشمامسة التشغيلية. القواعد التي لا مواصفة لها (قرارات مفوَّضة 2026-11-28، اختياري المهندس، تُعرض في قائمة «قرارات اتخذتها نيابة عنه»):
 * - المستويان الثابتان: أسماؤهما قابلة للتعديل (افتراضي «المستوى الأول/الثاني») حتى يحدد المستخدم الأسماء.
 * - السنة: تجهيز ← نشطة ← مغلقة ← مؤرشفة. المغلقة والمؤرشفة بلا أي كتابة على سجلاتها (الأرشيف مغلق نهائيًا).
 * - قاعدة النجاح تحددها المدير قبل بدء السنة (حد أدنى لعدد مرات الحضور + حد أدنى للدرجة من 100) وتتثبت عند التفعيل.
 * - النتيجة: درجة رقمية من 100 يُدخلها المدير، ثم اعتماد جماعي يحسب ناجح/راسب لكل شماس.
 * - الترحيل: ناجح المستوى الأول ينتقل للثاني، الراسب يعيد مستواه، ناجح الثاني يتخرج.
 * - الشماس: كود 8 أرقام + رمز QR فريد؛ 5 محاولات خاطئة ثم قفل 15 دقيقة؛ يرى اسمه وفصله وحضوره ونتيجته المعتمدة فقط.
 */
export const DEACON_LEVEL_SEED: readonly { order: number; name: string }[] = [
  { order: 1, name: 'المستوى الأول' },
  { order: 2, name: 'المستوى الثاني' },
];

export interface DeaconLevel { id: string; serviceId: string; order: number; name: string; updatedAt: string }

export type DeaconClassStatus = 'active' | 'suspended';
export interface DeaconClass {
  id: string; serviceId: string; levelId: string; name: string; status: DeaconClassStatus;
  suspendReason: string | null; createdAt: string; updatedAt: string;
}

export type DeaconYearStatus = 'preparing' | 'active' | 'closed' | 'archived';
export interface DeaconYear {
  id: string; serviceId: string; label: string; startDate: string; endDate: string | null; status: DeaconYearStatus;
  /** قاعدة النجاح: أدنى عدد مرات حضور، وأدنى درجة (من 100). */
  minPresent: number; minScore: number;
  createdAt: string; updatedAt: string;
}

const YEAR_FLOW: Record<DeaconYearStatus, readonly DeaconYearStatus[]> = {
  preparing: ['active'], active: ['closed'], closed: ['archived'], archived: [],
};
export function assertDeaconYearTransition(from: DeaconYearStatus, to: DeaconYearStatus): void {
  if (!YEAR_FLOW[from].includes(to)) throw new Error('INVALID_YEAR_TRANSITION');
}

export type DeaconOutcome = 'pending' | 'passed' | 'failed';
export type DeaconDestination = 'next-level' | 'repeat' | 'graduated';
export interface DeaconEnrollment {
  id: string; serviceId: string; yearId: string; classId: string; levelId: string; personId: string;
  score: number | null; outcome: DeaconOutcome; approved: boolean; approvedBy: string | null; approvedAt: string | null;
  destination: DeaconDestination | null; createdAt: string; updatedAt: string;
}

export type DeaconAttendanceState = 'present' | 'absent' | 'apologized';
export const DEACON_ATTENDANCE_STATES: readonly { code: DeaconAttendanceState; label: string }[] = [
  { code: 'present', label: 'حاضر' }, { code: 'absent', label: 'غائب' }, { code: 'apologized', label: 'معتذر' },
];
export interface DeaconAttendance {
  id: string; serviceId: string; yearId: string; classId: string; date: string; personId: string;
  state: DeaconAttendanceState; markedBy: string | null; markedAt: string;
}

export interface DeaconCode {
  id: string; serviceId: string; personId: string; code: string; qrToken: string; status: 'active' | 'revoked'; createdAt: string;
}
export interface DeaconLookupGuard { id: string; failures: number; lockedUntil: string | null }

export const MAX_CODE_FAILURES = 5;
export const CODE_LOCK_MINUTES = 15;
export const GUARD_ID = 'lookup-guard';

export function computeOutcome(present: number, score: number, year: Pick<DeaconYear, 'minPresent' | 'minScore'>): 'passed' | 'failed' {
  return present >= year.minPresent && score >= year.minScore ? 'passed' : 'failed';
}
