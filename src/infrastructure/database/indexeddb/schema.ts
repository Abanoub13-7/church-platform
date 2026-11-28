import { DEFAULT_CALLING_CODE, normalizePhone } from '../../../modules/identity/domain/person.ts';

/**
 * تعريف إصدارات مخطط IndexedDB وإطار الترحيل (بيانات ومنطق صرف بلا اعتماد على Dexie، فيقبل الاختبار).
 * قواعد ملزمة (تفرضها validateSchemaVersions): الإصدارات متصلة من 1، لا حذف لمخزن (null ممنوع)،
 * لا تغيير للمفتاح الأساسي، وكل ترحيل خطر (risky) يوصي بنسخة احتياطية قبله. لا مسح للقاعدة كاختصار.
 */
export const DATABASE_NAME = 'church-platform-db';
/** أسماء قاعدة التطبيق القديم؛ يُمنع فتحها من المشروع الجديد (D12). */
export const LEGACY_DATABASE_NAMES: readonly string[] = ['khedmet-thanawy-db', 'KhedmetThanawyDB'];

export interface MigrationTable {
  toCollection(): { modify(callback: (row: Record<string, unknown>) => void): Promise<unknown> };
}
export interface MigrationTransaction {
  table(name: string): MigrationTable;
}

export interface SchemaVersion {
  version: number;
  description: string;
  /** اسم المخزن ← مواصفة الفهارس (أول عنصر هو المفتاح الأساسي). المخازن غير المذكورة تبقى كما هي. */
  stores: Record<string, string>;
  /** ترحيل بيانات يُنفَّذ داخل معاملة الترقية. حتميّ وقابل لإعادة التشغيل. */
  upgrade?: (tx: MigrationTransaction) => Promise<void>;
  /** ترحيل ينقل/يحوّل بيانات فعلية ← يوصى بنسخة احتياطية قبله. */
  risky?: boolean;
}

/**
 * ترحيل v2→v3 (N15): الأرقام المخزَّنة في v2 طُبِّعت بلا رمز بلد. نعيد حساب normalizedValue فقط برمز البلد الافتراضي (+20)
 * فيتطابق المحلي والدولي. rawValue وبقية الحقول لا تُمس. حتميّ وقابل لإعادة التشغيل.
 */
export async function renormalizeContactsToDefaultCallingCode(tx: MigrationTransaction): Promise<void> {
  await tx.table('personContacts').toCollection().modify((row) => {
    if (row['kind'] === 'email' || typeof row['rawValue'] !== 'string') return;
    const n = normalizePhone(row['rawValue'], DEFAULT_CALLING_CODE);
    if (n !== null) row['normalizedValue'] = n;
  });
}

export const SCHEMA_VERSIONS: readonly SchemaVersion[] = [
  {
    version: 1,
    description: 'الأساس: التدقيق والإعدادات والملفات. لا مخازن هوية قبل اعتماد D13.',
    stores: {
      auditLogs: 'id, timestamp, entityType, entityId, action, serviceId, actorId, [entityType+entityId]',
      appSettings: 'key',
      fileMetadata: 'id, ownerEntityType, ownerEntityId, status, uploadedAt, [ownerEntityType+ownerEntityId]',
      fileBlobs: 'id',
    },
  },
  {
    version: 2,
    description: 'الهوية (المرحلة 2): الأشخاص ووسائل الاتصال (D13-A) والحسابات وبيانات الاعتماد والخدمات والعضويات وتكليفات الأدوار. مخازن جديدة فقط بلا تحويل بيانات.',
    stores: {
      persons: 'id, fullName, status, mergedIntoPersonId, createdAt',
      personContacts: 'id, personId, kind, normalizedValue, status, [personId+kind], [kind+normalizedValue]',
      userAccounts: 'id, &username, personId, status',
      accountCredentials: 'accountId',
      services: 'id, &code, status',
      serviceMemberships: 'id, personId, serviceId, status, [personId+serviceId]',
      serviceRoleAssignments: 'id, personId, serviceId, roleCode, status, [personId+status]',
    },
  },
  {
    version: 3,
    description:
      'N2/N5/N10/N11/N15: طلبات الحسابات (accountRequests) وطلبات التصحيح (correctionRequests) وسجل دمج الأشخاص (personMerges) '
      + 'والتكليفات التشغيلية (operationalAssignments) وفهرس unitId على العضويات. ترحيل بيانات: إعادة حساب normalizedValue لأرقام الهاتف برمز البلد +20 (rawValue لا يُمس).',
    stores: {
      accountRequests: 'id, personId, serviceId, status, requestedBy, createdAt, [serviceId+status]',
      correctionRequests: 'id, entityId, status, serviceId, requestedBy, createdAt, [entityType+entityId]',
      personMerges: 'id, keptPersonId, mergedPersonId, createdAt',
      operationalAssignments: 'id, personId, serviceId, assignmentType, targetEntityId, status, [personId+status], [serviceId+targetEntityId]',
      serviceMemberships: 'id, personId, serviceId, status, unitId, [personId+serviceId], [serviceId+unitId]',
    },
    upgrade: renormalizeContactsToDefaultCallingCode,
    risky: true,
  },
  {
    version: 4,
    description: 'المرحلة 4 (مدارس الأحد 1): هيكل المراحل (sundaySchoolStages) والفصول (sundaySchoolClasses) والسنوات الدراسية (sundaySchoolYears) وفهرس yearId على العضويات (سجل مستقل لكل سنة وفصل — D1). مخازن وفهارس جديدة فقط بلا تحويل بيانات.',
    stores: {
      sundaySchoolStages: 'id, serviceId, order, status, [serviceId+order]',
      sundaySchoolClasses: 'id, serviceId, stageId, division, status, [stageId+status]',
      sundaySchoolYears: 'id, serviceId, status, startDate, [serviceId+status]',
      serviceMemberships: 'id, personId, serviceId, status, unitId, yearId, [personId+serviceId], [serviceId+unitId]',
    },
  },
  {
    version: 5,
    description: 'مدارس الأحد (2): الاجتماعات (sundaySchoolMeetings) والحضور (sundaySchoolAttendance) وطلبات إعادة الفتح (sundaySchoolMeetingReopenRequests). مخازن وفهارس جديدة فقط بلا تحويل بيانات.',
    stores: {
      sundaySchoolMeetings: 'id, serviceId, classId, yearId, date, status, [classId+date], [serviceId+status]',
      sundaySchoolAttendance: 'id, meetingId, personId, [meetingId+personId]',
      sundaySchoolMeetingReopenRequests: 'id, meetingId, serviceId, status, requestedBy, [serviceId+status]',
    },
  },
  {
    version: 6,
    description: 'مدارس الأحد (3): سجل الافتقاد (sundaySchoolFollowUps). مخزن وفهارس جديدة فقط بلا تحويل بيانات.',
    stores: {
      sundaySchoolFollowUps: 'id, serviceId, classId, personId, date, [classId+personId], [serviceId+date]',
    },
  },
  {
    version: 7,
    description: 'مدرسة الشمامسة: المستويان والفصول والسنوات والقيد والحضور والأكواد وحارس المحاولات. مخازن جديدة فقط بلا تحويل بيانات.',
    stores: {
      deaconLevels: 'id, serviceId, order',
      deaconClasses: 'id, serviceId, levelId, status',
      deaconYears: 'id, serviceId, status, startDate',
      deaconEnrollments: 'id, yearId, classId, personId, [yearId+classId]',
      deaconAttendance: 'id, yearId, classId, personId, date',
      deaconCodes: 'id, personId, code, qrToken',
      deaconLookupGuard: 'id',
    },
  },
];

export const LATEST_SCHEMA_VERSION = SCHEMA_VERSIONS[SCHEMA_VERSIONS.length - 1]!.version;

export function primaryKeyOf(spec: string): string {
  return spec.split(',')[0]!.trim();
}

export function assertSafeDatabaseName(name: string): void {
  if (LEGACY_DATABASE_NAMES.some((n) => n.toLowerCase() === name.toLowerCase())) {
    throw new Error('اسم قاعدة البيانات محجوز للتطبيق القديم ولا يجوز استخدامه.');
  }
}

/** يرجع قائمة مشاكل (فارغة = سليم). */
export function validateSchemaVersions(versions: readonly SchemaVersion[]): string[] {
  const problems: string[] = [];
  if (versions.length === 0) return ['لا توجد إصدارات مخطط'];
  const pk = new Map<string, string>();
  versions.forEach((v, i) => {
    if (v.version !== i + 1) problems.push(`الإصدار ${v.version} في الموضع ${i + 1}: يجب أن تكون الإصدارات متصلة من 1`);
    if (!v.description.trim()) problems.push(`الإصدار ${v.version}: الوصف مطلوب`);
    for (const [store, spec] of Object.entries(v.stores)) {
      if (typeof spec !== 'string') {
        problems.push(`الإصدار ${v.version}: ${store} ليس نصًا (حذف المخازن ممنوع)`);
        continue;
      }
      const key = primaryKeyOf(spec);
      if (!key) problems.push(`الإصدار ${v.version}: ${store} بلا مفتاح أساسي`);
      const prev = pk.get(store);
      if (prev !== undefined && prev !== key) problems.push(`الإصدار ${v.version}: تغيّر المفتاح الأساسي لـ ${store}`);
      pk.set(store, key);
    }
    if (i === 0 && Object.keys(v.stores).length === 0) problems.push('الإصدار 1 يجب أن يعرّف مخازن');
    if (v.risky && !v.upgrade) problems.push(`الإصدار ${v.version}: وُسم risky بلا دالة ترحيل`);
  });
  return problems;
}

/** الإصدارات المطلوب تطبيقها لقاعدة مثبّتة بإصدار installed (null = قاعدة جديدة). */
export function versionsToApply(versions: readonly SchemaVersion[], installed: number | null): SchemaVersion[] {
  return versions.filter((v) => installed === null || v.version > installed);
}

export interface UpgradeAdvice {
  pending: number[];
  backupRecommended: boolean;
  reasons: string[];
}

/** توصية النسخ الاحتياطي قبل ترحيل خطر. القاعدة الجديدة لا تحتاج نسخة. */
export function adviseUpgrade(versions: readonly SchemaVersion[], installed: number | null): UpgradeAdvice {
  const pending = versionsToApply(versions, installed);
  const risky = installed === null ? [] : pending.filter((v) => v.risky || v.upgrade);
  return {
    pending: pending.map((v) => v.version),
    backupRecommended: risky.length > 0,
    reasons: risky.map((v) => `الإصدار ${v.version}: ${v.description}`),
  };
}
