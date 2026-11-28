/**
 * افتقاد مدارس الأحد — القواعد (لا مواصفة في المستندات؛ قرارات مفوَّضة 2026-11-28، مسجَّلة في قائمة «قرارات اتخذتها نيابة عنه»):
 * - قائمة الافتقاد: كل مخدوم غاب (غائب، لا معتذر) في اجتماع مكتمل، ويبقى فيها حتى يُسجَّل له افتقاد بتاريخ لا يسبق آخر غياب.
 * - السجل: التاريخ + النوع (مكالمة/زيارة/رسالة) + ملاحظة اختيارية.
 * - التسجيل: خادم الفصل المكلَّف وأمين الخدمة؛ المدير العام اطلاع فقط.
 * - المعتذر لا يدخل القائمة — أعلن سببه بالفعل.
 */

export type FollowUpType = 'call' | 'visit' | 'message';

export const FOLLOWUP_TYPES: readonly { code: FollowUpType; label: string }[] = [
  { code: 'call', label: 'مكالمة' },
  { code: 'visit', label: 'زيارة' },
  { code: 'message', label: 'رسالة' },
];

export interface SundaySchoolFollowUp {
  id: string;
  serviceId: string;
  classId: string;
  personId: string;
  /** تاريخ الافتقاد (yyyy-mm-dd). */
  date: string;
  type: FollowUpType;
  note: string | null;
  recordedBy: string | null;
  createdAt: string;
}
