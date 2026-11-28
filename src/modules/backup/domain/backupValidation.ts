import { BackupFormatError } from '../../../shared/errors/appErrors.ts';
import { isIsoTimestamp } from '../../../shared/date-time/clock.ts';
import { MAX_FILE_SIZE_BYTES } from '../../../shared/files/fileValidation.ts';
import { AUDIT_ACTIONS } from '../../audit/domain/auditEvent.ts';
import { assertValidSettingKey } from '../../platform-admin/domain/appSetting.ts';
import { CONTACT_KINDS, CONTACT_OWNER_TYPES } from '../../identity/domain/person.ts';
import { ROLE_CODES } from '../../identity/domain/roles.ts';
import { isAssignmentActive, type ServiceRoleAssignment } from '../../identity/domain/service.ts';
import { BACKUP_STORE_KEYS, TEXT_STORES, type TextStoreName, type TextStores } from './backupStores.ts';

type Check = (v: unknown) => boolean;
const str: Check = (v) => typeof v === 'string';
const nonEmpty: Check = (v) => typeof v === 'string' && v.trim() !== '';
const iso: Check = (v) => typeof v === 'string' && isIsoTimestamp(v);
const bool: Check = (v) => typeof v === 'boolean';
const int: Check = (v) => typeof v === 'number' && Number.isInteger(v) && v >= 0;
const posInt: Check = (v) => typeof v === 'number' && Number.isInteger(v) && v > 0;
const nul = (c: Check): Check => (v) => v === null || c(v);
const oneOf = (list: readonly string[]): Check => (v) => typeof v === 'string' && list.includes(v);
const strArray: Check = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const any: Check = () => true;

interface Field { check: Check; required: boolean }
const req = (check: Check): Field => ({ check, required: true });
const opt = (check: Check): Field => ({ check, required: false });

/**
 * مخططات الصفوف: الحقول الأساسية (المعرّفات والمفاتيح الأجنبية والحالات) إلزامية، والبقية تُفحص نوعها إن وُجدت.
 * الحقول الإضافية غير المعروفة مسموحة (توافق مستقبلي). لا تُذكر قيم الصفوف في رسائل الأخطاء (قد تكون حساسة).
 */
const SCHEMAS: Record<TextStoreName, Record<string, Field>> = {
  auditLogs: {
    id: req(nonEmpty), timestamp: req(iso), actorId: opt(nul(str)), actorLabel: req(nonEmpty), actorRole: opt(nul(str)), serviceId: opt(nul(str)),
    action: req(oneOf(AUDIT_ACTIONS)), entityType: req(nonEmpty), entityId: req(nonEmpty),
  },
  appSettings: { key: req(nonEmpty), value: opt(any), updatedAt: req(iso), updatedBy: opt(nul(str)) },
  fileMetadata: {
    id: req(nonEmpty), fileName: req(nonEmpty), mimeType: req(nonEmpty), size: req(int), ownerEntityType: req(nonEmpty), ownerEntityId: req(nonEmpty),
    uploadedBy: opt(nul(str)), uploadedAt: req(iso), status: req(oneOf(['active'])),
  },
  persons: {
    id: req(nonEmpty), fullName: req(nonEmpty), status: req(oneOf(['active', 'inactive', 'merged'])), mergedIntoPersonId: opt(nul(str)),
    createdAt: req(iso), updatedAt: req(iso), createdBy: opt(nul(str)), updatedBy: opt(nul(str)), phone: opt(str), email: opt(str),
  },
  personContacts: {
    id: req(nonEmpty), personId: req(nonEmpty), kind: req(oneOf(CONTACT_KINDS)), rawValue: req(str), normalizedValue: req(str),
    ownerType: req(oneOf(CONTACT_OWNER_TYPES)), isPrimary: req(bool), needsReview: req(bool), status: req(oneOf(['active', 'inactive'])),
    createdAt: req(iso), updatedAt: req(iso), createdBy: opt(nul(str)), updatedBy: opt(nul(str)),
  },
  userAccounts: {
    id: req(nonEmpty), personId: req(nonEmpty), username: req(nonEmpty), status: req(oneOf(['active', 'suspended'])),
    failedAttempts: req(int), lockedUntil: req(nul(iso)), mustChangePassword: opt(bool), createdAt: req(iso), updatedAt: req(iso),
    createdBy: opt(nul(str)), updatedBy: opt(nul(str)),
  },
  accountCredentials: {
    accountId: req(nonEmpty), algorithm: req(oneOf(['PBKDF2-SHA256'])), iterations: req(posInt), salt: req(nonEmpty), hash: req(nonEmpty), updatedAt: req(iso),
  },
  services: { id: req(nonEmpty), code: req(nonEmpty), name: req(nonEmpty), status: req(oneOf(['active', 'suspended'])), createdAt: req(iso), updatedAt: req(iso) },
  serviceMemberships: {
    id: req(nonEmpty), personId: req(nonEmpty), serviceId: req(nonEmpty), membershipType: req(str), unitId: opt(nul(str)), yearId: opt(nul(str)),
    status: req(oneOf(['active', 'ended', 'suspended'])), startDate: req(iso), endDate: req(nul(iso)), createdAt: req(iso), updatedAt: req(iso),
  },
  serviceRoleAssignments: {
    id: req(nonEmpty), personId: req(nonEmpty), serviceId: req(nul(str)), roleCode: req(nonEmpty), scope: req(oneOf(['platform', 'service'])),
    startAt: req(iso), endAt: req(nul(iso)), status: req(oneOf(['active', 'ended'])), createdAt: req(iso), createdBy: opt(nul(str)),
  },
  operationalAssignments: {
    id: req(nonEmpty), personId: req(nonEmpty), serviceId: req(nonEmpty), assignmentType: req(oneOf(['class'])), targetEntityId: req(nonEmpty),
    startAt: req(iso), endAt: req(nul(iso)), status: req(oneOf(['active', 'ended'])), createdAt: req(iso), createdBy: opt(nul(str)),
  },
  accountRequests: {
    id: req(nonEmpty), personId: req(nonEmpty), serviceId: req(nonEmpty), roleCode: req(nonEmpty), reason: req(str),
    status: req(oneOf(['pending', 'executed', 'rejected'])), requestedBy: req(nonEmpty), requestedByPersonId: req(nonEmpty), requestedAt: req(iso),
    createdAccountId: opt(str), createdAt: req(iso), updatedAt: req(iso),
  },
  correctionRequests: {
    id: req(nonEmpty), entityType: req(oneOf(['person'])), entityId: req(nonEmpty), serviceId: req(nul(str)), field: req(oneOf(['fullName', 'email'])),
    oldValue: req(nul(str)), proposedValue: req(nul(str)), reason: req(str), requestedBy: req(nonEmpty), requestedByPersonId: req(nonEmpty),
    requestedAt: req(iso), status: req(oneOf(['pending', 'approved', 'rejected'])), createdAt: req(iso), updatedAt: req(iso),
  },
  personMerges: {
    id: req(nonEmpty), keptPersonId: req(nonEmpty), mergedPersonId: req(nonEmpty), reason: req(str), mergedBy: req(nonEmpty), mergedAt: req(iso),
    copiedContactIds: req(strArray), copiedMembershipIds: req(strArray), copiedRoleAssignmentIds: req(strArray), copiedOperationalAssignmentIds: req(strArray),
    endedMembershipIds: req(strArray), endedRoleAssignmentIds: req(strArray), endedOperationalAssignmentIds: req(strArray), movedAccountIds: req(strArray),
    createdAt: req(iso),
  },
  sundaySchoolStages: {
    id: req(nonEmpty), serviceId: req(nonEmpty), name: req(nonEmpty), order: req(posInt), isPrimary: req(bool),
    status: req(oneOf(['active', 'inactive'])), createdAt: req(iso), updatedAt: req(iso),
  },
  sundaySchoolClasses: {
    id: req(nonEmpty), serviceId: req(nonEmpty), stageId: req(nonEmpty), division: req(nul(str)), name: req(nonEmpty), order: req(posInt),
    status: req(oneOf(['active', 'inactive'])), createdAt: req(iso), updatedAt: req(iso),
  },
  sundaySchoolYears: {
    id: req(nonEmpty), serviceId: req(nonEmpty), label: req(nonEmpty), startDate: req(nonEmpty), endDate: req(nul(nonEmpty)),
    status: req(oneOf(['draft', 'active', 'closed'])), createdAt: req(iso), createdBy: opt(nul(str)), updatedAt: req(iso),
  },
  sundaySchoolMeetings: {
    id: req(nonEmpty), serviceId: req(nonEmpty), classId: req(nonEmpty), yearId: req(nul(nonEmpty)), date: req(nonEmpty), topic: req(nul(str)),
    status: req(oneOf(['draft', 'completed'])), generationBatchId: req(nul(nonEmpty)), createdBy: opt(nul(str)),
    createdAt: req(iso), updatedAt: req(iso), completedAt: req(nul(nonEmpty)),
  },
  sundaySchoolAttendance: {
    id: req(nonEmpty), meetingId: req(nonEmpty), personId: req(nonEmpty), state: req(oneOf(['present', 'absent', 'apologized'])),
    markedBy: opt(nul(str)), markedAt: req(iso),
  },
  sundaySchoolMeetingReopenRequests: {
    id: req(nonEmpty), meetingId: req(nonEmpty), serviceId: req(nonEmpty), requestedBy: req(nonEmpty), reason: req(nonEmpty),
    status: req(oneOf(['pending', 'approved', 'rejected'])), decidedBy: req(nul(nonEmpty)), decidedAt: req(nul(nonEmpty)),
    decisionReason: req(nul(str)), createdAt: req(iso),
  },
  sundaySchoolFollowUps: {
    id: req(nonEmpty), serviceId: req(nonEmpty), classId: req(nonEmpty), personId: req(nonEmpty),
    date: req(nonEmpty), type: req(oneOf(['call', 'visit', 'message'])), note: req(nul(str)),
    recordedBy: req(nul(str)), createdAt: req(iso),
  },
  deaconLevels: { id: req(nonEmpty), serviceId: req(nonEmpty), order: req(posInt), name: req(nonEmpty), updatedAt: req(iso) },
  deaconClasses: {
    id: req(nonEmpty), serviceId: req(nonEmpty), levelId: req(nonEmpty), name: req(nonEmpty), status: req(oneOf(['active', 'suspended'])),
    suspendReason: req(nul(str)), createdAt: req(iso), updatedAt: req(iso),
  },
  deaconYears: {
    id: req(nonEmpty), serviceId: req(nonEmpty), label: req(nonEmpty), startDate: req(nonEmpty), endDate: req(nul(nonEmpty)),
    status: req(oneOf(['preparing', 'active', 'closed', 'archived'])), minPresent: req(int), minScore: req((v) => typeof v === 'number' && v >= 0 && v <= 100),
    createdAt: req(iso), updatedAt: req(iso),
  },
  deaconEnrollments: {
    id: req(nonEmpty), serviceId: req(nonEmpty), yearId: req(nonEmpty), classId: req(nonEmpty), levelId: req(nonEmpty), personId: req(nonEmpty),
    score: req(nul((v) => typeof v === 'number' && v >= 0 && v <= 100)), outcome: req(oneOf(['pending', 'passed', 'failed'])), approved: req(bool),
    approvedBy: req(nul(str)), approvedAt: req(nul(str)), destination: req(nul(oneOf(['next-level', 'repeat', 'graduated']))),
    createdAt: req(iso), updatedAt: req(iso),
  },
  deaconAttendance: {
    id: req(nonEmpty), serviceId: req(nonEmpty), yearId: req(nonEmpty), classId: req(nonEmpty), date: req(nonEmpty), personId: req(nonEmpty),
    state: req(oneOf(['present', 'absent', 'apologized'])), markedBy: req(nul(str)), markedAt: req(iso),
  },
  deaconCodes: {
    id: req(nonEmpty), serviceId: req(nonEmpty), personId: req(nonEmpty), code: req(nonEmpty), qrToken: req(nonEmpty),
    status: req(oneOf(['active', 'revoked'])), createdAt: req(iso),
  },
  deaconLookupGuard: { id: req(nonEmpty), failures: req(int), lockedUntil: req(nul(str)) },
};

const FORBIDDEN_KEYS = ['password', 'plainPassword', 'newPassword', 'currentPassword', 'sessionId', 'session'];

function obj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export interface BlobInfo { id: string; size: number }

/** يرجع قائمة مشاكل (فارغة = سليم). لا يتضمن أي قيمة من الصفوف. */
export function findBackupIssues(
  stores: TextStores,
  blobs: readonly BlobInfo[],
  nowIso: string,
): string[] {
  const issues: string[] = [];
  const add = (m: string) => { if (issues.length < 50) issues.push(m); };
  const ids: Record<string, Set<string>> = {};

  for (const s of TEXT_STORES) {
    const rows = (stores as Partial<Record<TextStoreName, unknown[]>>)[s];
    if (!Array.isArray(rows)) { add(`المخزن ${s} مفقود من النسخة.`); ids[s] = new Set(); continue; }
    const seen = new Set<string>();
    const pk = BACKUP_STORE_KEYS[s];
    rows.forEach((row, i) => {
      if (!obj(row)) { add(`${s}[${i}]: الصف ليس كائنًا.`); return; }
      for (const [field, spec] of Object.entries(SCHEMAS[s])) {
        const v = row[field];
        if (v === undefined) { if (spec.required) add(`${s}[${i}]: الحقل ${field} مفقود.`); continue; }
        if (!spec.check(v)) add(`${s}[${i}]: قيمة غير صالحة في الحقل ${field}.`);
      }
      for (const k of FORBIDDEN_KEYS) if (k in row) add(`${s}[${i}]: حقل غير مسموح (${k}).`);
      const key = row[pk];
      if (typeof key === 'string') {
        if (seen.has(key)) add(`${s}: معرّف مكرر.`);
        seen.add(key);
      }
    });
    ids[s] = seen;
  }
  if (issues.length > 0) return issues; // العلاقات لا معنى لفحصها على بنية معطوبة

  const rows = stores as Record<TextStoreName, Record<string, unknown>[]>;
  const ref = (store: TextStoreName, field: string, target: TextStoreName, nullable = false) => {
    rows[store].forEach((r, i) => {
      const v = r[field];
      if (v === undefined || v === null) { if (!nullable && v === null) add(`${store}[${i}]: ${field} فارغ.`); return; }
      if (!ids[target]!.has(v as string)) add(`${store}[${i}]: ${field} يشير إلى سجل غير موجود في ${target}.`);
    });
  };
  ref('userAccounts', 'personId', 'persons');
  ref('accountCredentials', 'accountId', 'userAccounts');
  ref('personContacts', 'personId', 'persons');
  ref('serviceMemberships', 'personId', 'persons');
  ref('serviceMemberships', 'serviceId', 'services');
  ref('serviceRoleAssignments', 'personId', 'persons');
  ref('serviceRoleAssignments', 'serviceId', 'services', true);
  ref('operationalAssignments', 'personId', 'persons');
  ref('operationalAssignments', 'serviceId', 'services');
  ref('accountRequests', 'personId', 'persons');
  ref('accountRequests', 'serviceId', 'services');
  ref('accountRequests', 'createdAccountId', 'userAccounts', true);
  ref('correctionRequests', 'entityId', 'persons');
  ref('correctionRequests', 'serviceId', 'services', true);
  ref('personMerges', 'keptPersonId', 'persons');
  ref('personMerges', 'mergedPersonId', 'persons');
  ref('persons', 'mergedIntoPersonId', 'persons', true);
  ref('sundaySchoolStages', 'serviceId', 'services');
  ref('sundaySchoolClasses', 'serviceId', 'services');
  ref('sundaySchoolClasses', 'stageId', 'sundaySchoolStages');
  ref('sundaySchoolYears', 'serviceId', 'services');
  ref('sundaySchoolMeetings', 'serviceId', 'services');
  ref('sundaySchoolMeetings', 'classId', 'sundaySchoolClasses');
  ref('sundaySchoolMeetings', 'yearId', 'sundaySchoolYears', true);
  ref('sundaySchoolAttendance', 'meetingId', 'sundaySchoolMeetings');
  ref('sundaySchoolAttendance', 'personId', 'persons');
  ref('sundaySchoolMeetingReopenRequests', 'meetingId', 'sundaySchoolMeetings');
  ref('sundaySchoolMeetingReopenRequests', 'serviceId', 'services');
  ref('sundaySchoolFollowUps', 'classId', 'sundaySchoolClasses');
  ref('sundaySchoolFollowUps', 'serviceId', 'services');
  ref('sundaySchoolFollowUps', 'personId', 'persons');
  ref('deaconLevels', 'serviceId', 'services');
  ref('deaconClasses', 'levelId', 'deaconLevels');
  ref('deaconYears', 'serviceId', 'services');
  ref('deaconEnrollments', 'yearId', 'deaconYears');
  ref('deaconEnrollments', 'classId', 'deaconClasses');
  ref('deaconEnrollments', 'personId', 'persons');
  ref('deaconAttendance', 'yearId', 'deaconYears');
  ref('deaconAttendance', 'classId', 'deaconClasses');
  ref('deaconAttendance', 'personId', 'persons');
  ref('deaconCodes', 'personId', 'persons');

  uniqueField('userAccounts', 'username', rows, add);
  uniqueField('services', 'code', rows, add);

  // المرفقات: كل سجل fileMetadata له محتوى ثنائي بالحجم نفسه، ولا محتوى بلا سجل.
  const blobMap = new Map<string, number>();
  for (const b of blobs) {
    if (blobMap.has(b.id)) add('معرّف مرفق ثنائي مكرر.');
    blobMap.set(b.id, b.size);
    if (b.size > MAX_FILE_SIZE_BYTES) add('مرفق يتجاوز الحد الأقصى المسموح (20MB).');
  }
  for (const m of rows.fileMetadata) {
    const size = blobMap.get(m['id'] as string);
    if (size === undefined) add('سجل مرفق بلا محتوى ثنائي في النسخة.');
    else if (size !== m['size']) add('حجم المرفق في السجل لا يطابق محتواه.');
  }
  for (const id of blobMap.keys()) if (!ids['fileMetadata']!.has(id)) add('محتوى ثنائي لمرفق بلا سجل بيانات وصفية.');

  // لا تُقبل نسخة تقفل المنصة: مدير عام نشط له تكليف مركزي ساري وبيانات اعتماد.
  const credentialIds = ids['accountCredentials']!;
  const gmPersons = new Set(
    (rows.serviceRoleAssignments as unknown as ServiceRoleAssignment[])
      .filter((a) => a.roleCode === ROLE_CODES.CHURCH_GENERAL_MANAGER && a.serviceId === null && a.scope === 'platform' && isAssignmentActive(a, nowIso))
      .map((a) => a.personId),
  );
  const hasGm = rows.userAccounts.some((a) => a['status'] === 'active' && gmPersons.has(a['personId'] as string) && credentialIds.has(a['id'] as string));
  if (!hasGm) add('النسخة لا تحتوي حساب مدير عام نشطًا بتكليف مركزي ساري وبيانات اعتماد؛ استعادتها ستقفل المنصة.');

  rows.appSettings.forEach((r, i) => {
    try { assertValidSettingKey(r['key'] as string); } catch { add(`appSettings[${i}]: مفتاح إعداد غير صالح.`); }
  });
  return issues;
}

function uniqueField(store: TextStoreName, field: string, rows: Record<TextStoreName, Record<string, unknown>[]>, add: (m: string) => void): void {
  const seen = new Set<unknown>();
  for (const r of rows[store]) {
    if (seen.has(r[field])) add(`${store}: قيمة مكررة في الحقل ${field}.`);
    seen.add(r[field]);
  }
}

export function assertBackupContent(stores: TextStores, blobs: readonly BlobInfo[], nowIso: string): void {
  const issues = findBackupIssues(stores, blobs, nowIso);
  if (issues.length > 0) {
    throw new BackupFormatError(`محتوى النسخة الاحتياطية غير سليم: ${issues.slice(0, 3).join(' | ')}${issues.length > 3 ? ` (و${issues.length - 3} مشكلة أخرى)` : ''}`, { details: { issues } });
  }
}
