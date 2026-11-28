import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DATABASE_NAME, LATEST_SCHEMA_VERSION, LEGACY_DATABASE_NAMES, SCHEMA_VERSIONS, adviseUpgrade, assertSafeDatabaseName,
  validateSchemaVersions, versionsToApply, type SchemaVersion,
} from '../../src/infrastructure/database/indexeddb/schema.ts';

const base: SchemaVersion = { version: 1, description: 'أساس', stores: { a: 'id, x', b: 'key' } };

test('تعريف الإصدارات الفعلي سليم', () => {
  assert.deepEqual(validateSchemaVersions(SCHEMA_VERSIONS), []);
  assert.equal(LATEST_SCHEMA_VERSION, SCHEMA_VERSIONS.length);
});

test('الإصدار 1 لا يحوي مخازن هوية (D13 غير معتمد) ولا مخازن ترحيل', () => {
  assert.deepEqual(Object.keys(SCHEMA_VERSIONS[0]!.stores).sort(), ['appSettings', 'auditLogs', 'fileBlobs', 'fileMetadata']);
});

test('المدقّق يلتقط: ثغرة في الأرقام', () => {
  assert.ok(validateSchemaVersions([base, { ...base, version: 3 }]).some((p) => p.includes('متصلة')));
});
test('المدقّق يلتقط: حذف مخزن (null)', () => {
  const bad = { ...base, version: 2, stores: { a: null as unknown as string } };
  assert.ok(validateSchemaVersions([base, bad]).some((p) => p.includes('حذف')));
});
test('المدقّق يلتقط: تغيير المفتاح الأساسي', () => {
  assert.ok(validateSchemaVersions([base, { ...base, version: 2, stores: { a: 'otherKey' } }]).some((p) => p.includes('المفتاح الأساسي')));
});
test('المدقّق يلتقط: risky بلا دالة ترحيل ووصف فارغ', () => {
  const p = validateSchemaVersions([base, { version: 2, description: ' ', stores: {}, risky: true }]);
  assert.ok(p.some((x) => x.includes('risky')));
  assert.ok(p.some((x) => x.includes('الوصف')));
});
test('المدقّق يقبل إصدارًا لاحقًا يضيف فهرسًا ويذكر مخزنًا جديدًا', () => {
  assert.deepEqual(validateSchemaVersions([base, { version: 2, description: 'فهرس', stores: { a: 'id, x, y', c: 'id' } }]), []);
});

test('versionsToApply: قاعدة جديدة تأخذ الكل والقديمة تأخذ الأحدث فقط', () => {
  const v2: SchemaVersion = { version: 2, description: 'ثانٍ', stores: { c: 'id' } };
  assert.equal(versionsToApply([base, v2], null).length, 2);
  assert.deepEqual(versionsToApply([base, v2], 1).map((v) => v.version), [2]);
  assert.equal(versionsToApply([base, v2], 2).length, 0);
});

test('adviseUpgrade: النسخة الاحتياطية موصى بها قبل ترحيل خطر فقط', () => {
  const safe: SchemaVersion = { version: 2, description: 'فهرس', stores: { a: 'id, x, y' } };
  const risky: SchemaVersion = { version: 3, description: 'تحويل بيانات', stores: {}, risky: true, upgrade: async () => {} };
  assert.equal(adviseUpgrade([base, safe], 1).backupRecommended, false);
  const a = adviseUpgrade([base, safe, risky], 1);
  assert.equal(a.backupRecommended, true);
  assert.deepEqual(a.pending, [2, 3]);
  assert.equal(a.reasons.length, 1);
  assert.equal(adviseUpgrade([base, safe, risky], null).backupRecommended, false);
});

test('عزل D12: اسم القاعدة مختلف ومحظور استخدام أسماء القديم', () => {
  assert.ok(!LEGACY_DATABASE_NAMES.includes(DATABASE_NAME));
  assert.doesNotThrow(() => assertSafeDatabaseName(DATABASE_NAME));
  for (const n of LEGACY_DATABASE_NAMES) assert.throws(() => assertSafeDatabaseName(n));
  assert.throws(() => assertSafeDatabaseName('KHEDMET-THANAWY-DB'));
});

test('الإصدار 2 يضيف مخازن الهوية فقط ولا يمس مخازن الإصدار 1', () => {
  const v1 = Object.keys(SCHEMA_VERSIONS[0]!.stores);
  const v2 = SCHEMA_VERSIONS[1]!;
  assert.deepEqual(Object.keys(v2.stores).sort(), ['accountCredentials', 'personContacts', 'persons', 'serviceMemberships', 'serviceRoleAssignments', 'services', 'userAccounts']);
  for (const s of v1) assert.ok(!(s in v2.stores));
  assert.equal(v2.risky, undefined);
  assert.equal(v2.upgrade, undefined);
});
test('فهارس الهوية: اسم المستخدم وكود الخدمة فريدان، وسجل مستقل لكل رقم', () => {
  const s = SCHEMA_VERSIONS[1]!.stores;
  assert.match(s.userAccounts!, /&username/);
  assert.match(s.services!, /&code/);
  assert.match(s.personContacts!, /personId/);
  assert.ok(!/&normalizedValue/.test(s.personContacts!)); // الإخوة يشتركون في رقم ولي الأمر (D13)
});

test('المخطط الفعلي سليم ومتصل حتى v6 وفق القواعد، والترقية من v2 تتطلب توصية نسخة احتياطية', () => {
  assert.deepEqual(validateSchemaVersions(SCHEMA_VERSIONS), []);
  assert.equal(LATEST_SCHEMA_VERSION, 7);
  const v4 = SCHEMA_VERSIONS[3]!;
  for (const store of ['sundaySchoolStages', 'sundaySchoolClasses', 'sundaySchoolYears']) assert.ok(store in v4.stores, store);
  assert.ok(v4.stores['serviceMemberships']!.includes('yearId'));
  assert.deepEqual(versionsToApply(SCHEMA_VERSIONS, 3).map((v) => v.version), [4, 5, 6, 7]);
  const v3 = SCHEMA_VERSIONS[2]!;
  for (const store of ['accountRequests', 'correctionRequests', 'personMerges', 'operationalAssignments']) assert.ok(store in v3.stores, store);
  assert.ok(v3.stores['serviceMemberships']!.includes('unitId'));
  assert.equal(v3.risky, true);
  assert.ok(v3.upgrade);
  const v5 = SCHEMA_VERSIONS[4]!;
  for (const store of ['sundaySchoolMeetings', 'sundaySchoolAttendance', 'sundaySchoolMeetingReopenRequests']) assert.ok(store in v5.stores, store);
  const v6 = SCHEMA_VERSIONS[5]!;
  assert.ok('sundaySchoolFollowUps' in v6.stores);
  const advice = adviseUpgrade(SCHEMA_VERSIONS, 2);
  assert.deepEqual(advice.pending, [3, 4, 5, 6, 7]);
  assert.equal(advice.backupRecommended, true);
  assert.equal(adviseUpgrade(SCHEMA_VERSIONS, null).backupRecommended, false);
});
