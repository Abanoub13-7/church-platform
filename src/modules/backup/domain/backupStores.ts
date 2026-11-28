/**
 * كتالوج مخازن النسخة الاحتياطية (15 مخزنًا، v3). يطابقه اختبار مع schema.ts (الحقيقة الوحيدة للمخطط) ومع Dexie.
 * المفتاح الأساسي لكل مخزن يُستخدم للترتيب القانوني والتجزئة وكشف التكرار.
 */
export const BACKUP_STORE_KEYS = {
  auditLogs: 'id',
  appSettings: 'key',
  fileMetadata: 'id',
  fileBlobs: 'id',
  persons: 'id',
  personContacts: 'id',
  userAccounts: 'id',
  accountCredentials: 'accountId',
  services: 'id',
  serviceMemberships: 'id',
  serviceRoleAssignments: 'id',
  operationalAssignments: 'id',
  accountRequests: 'id',
  correctionRequests: 'id',
  personMerges: 'id',
  // المرحلة 4 (مخطط v4): تُضاف في نهاية الترتيب القانوني حفاظًا على خاصية البادئة لنسخ v3.
  sundaySchoolStages: 'id',
  sundaySchoolClasses: 'id',
  sundaySchoolYears: 'id',
  // مدارس الأحد 2 (مخطط v5): ملحقة في النهاية للسبب نفسه.
  sundaySchoolMeetings: 'id',
  sundaySchoolAttendance: 'id',
  sundaySchoolMeetingReopenRequests: 'id',
  // مدارس الأحد 3 (مخطط v6): ملحق في النهاية للسبب نفسه.
  sundaySchoolFollowUps: 'id',
  // مدرسة الشمامسة (مخطط v7): ملحقة في النهاية للسبب نفسه.
  deaconLevels: 'id',
  deaconClasses: 'id',
  deaconYears: 'id',
  deaconEnrollments: 'id',
  deaconAttendance: 'id',
  deaconCodes: 'id',
  deaconLookupGuard: 'id',
} as const;

export type BackupStoreName = keyof typeof BACKUP_STORE_KEYS;
export const BLOB_STORE = 'fileBlobs' as const;
export const BACKUP_STORE_NAMES = Object.keys(BACKUP_STORE_KEYS) as BackupStoreName[];

/** المخازن النصية (JSON). المرفقات الثنائية (fileBlobs) تُنقل بإطارات مستقلة. */
export type TextStoreName = Exclude<BackupStoreName, 'fileBlobs'>;
export const TEXT_STORES = BACKUP_STORE_NAMES.filter((n): n is TextStoreName => n !== BLOB_STORE);

/** المخازن النصية لمخطط v3 (بادئة الترتيب الحالي؛ مخازن v4 وv5 وv6 ملحقة في النهاية). */
const V3_TEXT_STORES = TEXT_STORES.filter((n) => !n.startsWith('sundaySchool') && !n.startsWith('deacon'));
const V4_ADDED: readonly TextStoreName[] = ['sundaySchoolStages', 'sundaySchoolClasses', 'sundaySchoolYears'];
const V5_ADDED: readonly TextStoreName[] = ['sundaySchoolMeetings', 'sundaySchoolAttendance', 'sundaySchoolMeetingReopenRequests'];
/** المخازن النصية لمخطط v4 (v3 + مخازن الهيكل الثلاثة) وv5 (+ الاجتماعات والحضور وإعادة الفتح). */
const V4_TEXT_STORES: readonly TextStoreName[] = [...V3_TEXT_STORES, ...V4_ADDED];
const V5_TEXT_STORES: readonly TextStoreName[] = [...V4_TEXT_STORES, ...V5_ADDED];
/** v6 = v5 + سجل الافتقاد؛ v7 (الحالي) = v6 + مخازن الشمامسة. */
const V6_TEXT_STORES: readonly TextStoreName[] = [...V5_TEXT_STORES, 'sundaySchoolFollowUps'];

/** المخازن النصية المتوقعة في نسخة بإصدار مخطط معيّن. إصدار أقدم = بادئة الترتيب الحالي، فتبقى نسخ v3 وv4 وv5 قابلة للاستعادة. */
export function textStoresForSchema(schemaVersion: number): readonly TextStoreName[] {
  if (schemaVersion === 3) return V3_TEXT_STORES;
  if (schemaVersion === 4) return V4_TEXT_STORES;
  if (schemaVersion === 5) return V5_TEXT_STORES;
  if (schemaVersion === 6) return V6_TEXT_STORES;
  return TEXT_STORES;
}

export type TextStores = Record<TextStoreName, unknown[]>;

export interface TextSnapshot {
  stores: TextStores;
  /** معرّفات المرفقات الثنائية فقط (المفاتيح)، لا محتواها. */
  blobIds: string[];
}

export function emptyTextStores(): TextStores {
  const out = {} as TextStores;
  for (const s of TEXT_STORES) out[s] = [];
  return out;
}

export function primaryKeyValue(store: BackupStoreName, row: unknown): string | null {
  if (typeof row !== 'object' || row === null) return null;
  const v = (row as Record<string, unknown>)[BACKUP_STORE_KEYS[store]];
  return typeof v === 'string' && v !== '' ? v : null;
}
