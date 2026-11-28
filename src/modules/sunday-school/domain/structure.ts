/**
 * هيكل مدارس الأحد (المرحلة 4): خمس مراحل مرتبة بأسماء اعتمدها المستخدم وقابلة للتعديل،
 * وخدمة ابتدائي (المرحلة الثانية) بثلاث شُعب ثابتة. لا حذف لأي كيان؛ التعطيل بدل الحذف (حفظ التاريخ).
 */

export const SUNDAY_SCHOOL_STAGE_SEED: readonly { order: number; name: string; isPrimary: boolean }[] = [
  { order: 1, name: 'حضانة (خدمة الملايكة)', isPrimary: false },
  { order: 2, name: 'خدمة ابتدائي', isPrimary: true },
  { order: 3, name: 'خدمة إعدادي', isPrimary: false },
  { order: 4, name: 'خدمة ثانوي', isPrimary: false },
  { order: 5, name: 'خدمة جامعة وخريجين', isPrimary: false },
];

/** شُعب ابتدائي الثابتة (قرار المستخدم): أولى وتانيه / تالته ورابعة / خامسه وسادسه. */
export const PRIMARY_DIVISIONS = [
  { code: 'grades-1-2', label: 'أولى وتانيه' },
  { code: 'grades-3-4', label: 'تالته ورابعة' },
  { code: 'grades-5-6', label: 'خامسه وسادسه' },
] as const;
export type PrimaryDivisionCode = (typeof PRIMARY_DIVISIONS)[number]['code'];
export const PRIMARY_DIVISION_CODES: readonly string[] = PRIMARY_DIVISIONS.map((d) => d.code);

export type SundaySchoolStageStatus = 'active' | 'inactive';
export interface SundaySchoolStage {
  id: string;
  serviceId: string;
  name: string;
  order: number;
  isPrimary: boolean;
  status: SundaySchoolStageStatus;
  createdAt: string;
  updatedAt: string;
}

export type SundaySchoolClassStatus = 'active' | 'inactive';
export interface SundaySchoolClass {
  id: string;
  serviceId: string;
  stageId: string;
  /** الشعبة داخل مرحلة ابتدائي؛ null في باقي المراحل. */
  division: PrimaryDivisionCode | null;
  name: string;
  order: number;
  status: SundaySchoolClassStatus;
  createdAt: string;
  updatedAt: string;
}

export type SundaySchoolYearStatus = 'draft' | 'active' | 'closed';
export interface SundaySchoolYear {
  id: string;
  serviceId: string;
  label: string;
  startDate: string;
  endDate: string | null;
  status: SundaySchoolYearStatus;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

/** قواعد الفصول: فصول ابتدائي تحمل شعبة من الثلاث الثابتة؛ فصول باقي المراحل بلا شعبة. */
export function assertClassDivisionAllowed(stage: SundaySchoolStage, division: string | null): void {
  if (stage.isPrimary) {
    if (division === null || !PRIMARY_DIVISION_CODES.includes(division)) {
      throw new Error('فصل ابتدائي يجب أن ينتمي لإحدى الشُعب الثلاث الثابتة.');
    }
  } else if (division !== null) {
    throw new Error('الشُعب مقصورة على مرحلة ابتدائي فقط.');
  }
}

/** انتقالات السنة الدراسية: مسودة ← نشطة ← مغلقة. المغلقة نهائية (إعادة الفتح مسار مستقل باعتماد المدير العام). */
export function assertYearTransition(from: SundaySchoolYearStatus, to: SundaySchoolYearStatus): void {
  const allowed: Record<SundaySchoolYearStatus, readonly SundaySchoolYearStatus[]> = {
    draft: ['active'],
    active: ['closed'],
    closed: [],
  };
  if (!allowed[from].includes(to)) throw new Error(`انتقال غير مسموح لحالة السنة الدراسية: ${from} ← ${to}.`);
}
