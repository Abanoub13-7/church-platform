// يتطلب تثبيت الحزم (dexie, fake-indexeddb). لم يُشغَّل في بيئة الإنشاء بلا شبكة.
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChurchDatabase } from '../../src/infrastructure/database/indexeddb/database.ts';
import { DexieUnitOfWork } from '../../src/infrastructure/database/indexeddb/dexieUnitOfWork.ts';
import { DexieAuditRepository } from '../../src/infrastructure/database/indexeddb/repositories/dexieAuditRepository.ts';
import { DexieAppSettingsRepository } from '../../src/infrastructure/database/indexeddb/repositories/dexieAppSettingsRepository.ts';
import { createDexieIdentityRepositories } from '../../src/infrastructure/database/indexeddb/repositories/dexieIdentityRepositories.ts';
import { detectInstalledVersion } from '../../src/infrastructure/database/indexeddb/installedVersion.ts';
import { LATEST_SCHEMA_VERSION } from '../../src/infrastructure/database/indexeddb/schema.ts';
import { AuthService } from '../../src/modules/identity/application/authService.ts';
import { Authorizer } from '../../src/modules/identity/application/authorizer.ts';
import { BootstrapService } from '../../src/modules/identity/application/bootstrapService.ts';
import { PersonService } from '../../src/modules/identity/application/personService.ts';
import { APPROVED_ROLES } from '../../src/modules/identity/domain/roles.ts';
import { ConflictError, StorageQuotaError } from '../../src/shared/errors/appErrors.ts';
import { systemClock, uuidGenerator } from '../../src/shared/date-time/clock.ts';
import { Pbkdf2PasswordHasher } from '../../src/shared/security/passwordHasher.ts';
import { SessionRegistry } from '../../src/modules/identity/application/sessionRegistry.ts';
import { renormalizeContactsToDefaultCallingCode } from '../../src/infrastructure/database/indexeddb/schema.ts';

let n = 0;
function fresh() {
  const name = `identity-test-db-${++n}`;
  const db = new ChurchDatabase(name);
  const uow = new DexieUnitOfWork(db);
  const audit = new DexieAuditRepository(db);
  const settingsRepo = new DexieAppSettingsRepository(db);
  const repos = createDexieIdentityRepositories(db);
  const auditedDeps = { uow, audit, clock: systemClock, ids: uuidGenerator };
  const sessions = new SessionRegistry(systemClock, uuidGenerator);
  const deps = { ...auditedDeps, repos, hasher: new Pbkdf2PasswordHasher(1000), settingsRepo, sessions };
  const authorizer = new Authorizer(auditedDeps, repos, sessions, APPROVED_ROLES);
  return { name, db, repos, audit, deps, bootstrap: new BootstrapService(deps), auth: new AuthService(deps), persons: new PersonService(deps, authorizer) };
}
const input = { fullName: 'مدير تجريبي', username: 'gm-one', password: 'correct-horse-1' };

test('المخطط الأحدث يُثبَّت بإصدار 6 ويحوي كل مخازن الهوية والطلبات والدمج وهيكل مدارس الأحد واجتماعاتها وسجل الافتقاد', async () => {
  const f = fresh();
  await f.db.open();
  assert.equal(LATEST_SCHEMA_VERSION, 7);
  for (const t of ['persons', 'personContacts', 'userAccounts', 'accountCredentials', 'services', 'serviceMemberships', 'serviceRoleAssignments', 'operationalAssignments', 'accountRequests', 'correctionRequests', 'personMerges', 'sundaySchoolStages', 'sundaySchoolClasses', 'sundaySchoolYears', 'sundaySchoolMeetings', 'sundaySchoolAttendance', 'sundaySchoolMeetingReopenRequests', 'sundaySchoolFollowUps']) {
    assert.ok(f.db.tables.some((x) => x.name === t), t);
  }
  f.db.close();
  assert.equal(await detectInstalledVersion(f.name), 7);
});

test('التهيئة ثم الدخول على IndexedDB فعليًا، والتهيئة الثانية مرفوضة', async () => {
  const f = fresh();
  await f.bootstrap.bootstrap(input);
  assert.equal(await f.bootstrap.isBootstrapNeeded(), false);
  const s = await f.auth.login('GM-ONE', input.password);
  assert.equal((await f.auth.getProfile(s)).roles.length, 1);
  await assert.rejects(f.bootstrap.bootstrap({ ...input, username: 'other-user' }), ConflictError);
  f.db.close();
});

test('فهرس اسم المستخدم وكود الخدمة فريدان', async () => {
  const f = fresh();
  await f.bootstrap.bootstrap(input);
  const acc = (await f.repos.accounts.getByUsername('gm-one'))!;
  await assert.rejects(f.repos.accounts.add({ ...acc, id: 'dup-id' }), ConflictError);
  const svc = (await f.repos.services.getByCode('sunday-school'))!;
  await assert.rejects(f.repos.services.add({ ...svc, id: 'dup-svc' }), ConflictError);
  f.db.close();
});

test('فشل في منتصف التهيئة يتراجع عن كل المخازن', async () => {
  const f = fresh();
  const failing = { ...f.repos, roleAssignments: { ...f.repos.roleAssignments, add: async () => { throw new DOMException('full', 'QuotaExceededError'); } } };
  const bs = new BootstrapService({ ...f.deps, repos: failing });
  await assert.rejects(bs.bootstrap(input), StorageQuotaError);
  assert.equal(await f.db.userAccounts.count(), 0);
  assert.equal(await f.db.persons.count(), 0);
  assert.equal(await f.db.services.count(), 0);
  assert.equal(await f.db.auditLogs.count(), 0);
  f.db.close();
});

test('D13 على Dexie: سجلان بنفس رقم ولي الأمر مسموحان ويُجلَبان بالفهرس المركّب، بالمدير العام', async () => {
  const f = fresh();
  await f.bootstrap.bootstrap(input);
  const session = await f.auth.login('gm-one', input.password);
  await f.persons.createPerson(session, { fullName: 'مينا اختبار أول', contacts: [{ kind: 'phone', rawValue: '5550100', ownerType: 'father' }] });
  await f.persons.createPerson(session, { fullName: 'مارك اختبار أول', contacts: [{ kind: 'phone', rawValue: '5550100', ownerType: 'father' }] });
  assert.equal((await f.repos.contacts.findByNormalizedValue('phone', '5550100')).length, 2);
  f.db.close();
});

test('D13 على Dexie: مستودع جهات الاتصال يرفض تعديل rawValue أو الهوية ويسمح بالتطبيع', async () => {
  const f = fresh();
  await f.bootstrap.bootstrap(input);
  const session = await f.auth.login('gm-one', input.password);
  const { contacts } = await f.persons.createPerson(session, { fullName: 'اسم تجريبي', contacts: [{ kind: 'phone', rawValue: '01001234567', ownerType: 'self' }] });
  const c = (await f.repos.contacts.getById(contacts[0]!.id))!;
  await assert.rejects(f.repos.contacts.update({ ...c, rawValue: '01099999999' }), ConflictError);
  await assert.rejects(f.repos.contacts.update({ ...c, personId: 'other' }), ConflictError);
  await f.repos.contacts.update({ ...c, normalizedValue: '+966501234567' });
  const after = (await f.repos.contacts.getById(c.id))!;
  assert.equal(after.rawValue, '01001234567');
  assert.equal(after.normalizedValue, '+966501234567');
  assert.equal((await f.repos.contacts.listAll()).length >= 1, true);
  f.db.close();
});

test('مخازن v3 تعمل فعليًا: طلبات الحسابات والتصحيح والدمج والتكليفات التشغيلية', async () => {
  const f = fresh();
  await f.bootstrap.bootstrap(input);
  const now = '2030-01-01T00:00:00.000Z';
  await f.repos.accountRequests.add({ id: 'ar1', personId: 'p', serviceId: 's', roleCode: 'SUNDAY_SCHOOL_SERVANT', reason: 'x', status: 'pending', requestedBy: 'a', requestedByPersonId: 'p', requestedAt: now, createdAt: now, updatedAt: now });
  assert.equal((await f.repos.accountRequests.list({ status: 'pending', serviceId: 's' })).length, 1);
  await f.repos.corrections.add({ id: 'c1', entityType: 'person', entityId: 'p', serviceId: 's', field: 'fullName', oldValue: 'a', proposedValue: 'b', reason: 'x', requestedBy: 'a', requestedByPersonId: 'p', requestedAt: now, status: 'pending', createdAt: now, updatedAt: now });
  assert.equal((await f.repos.corrections.list({ entityId: 'p' })).length, 1);
  await f.repos.operationalAssignments.add({ id: 'o1', personId: 'p', serviceId: 's', assignmentType: 'class', targetEntityId: 'u1', startAt: now, endAt: null, status: 'active', createdAt: now, createdBy: null });
  assert.equal((await f.repos.operationalAssignments.listByPerson('p')).length, 1);
  await f.repos.merges.add({ id: 'm1', keptPersonId: 'k', mergedPersonId: 'x', reason: 'r', mergedBy: 'a', mergedAt: now, mergedPersonSnapshot: {}, copiedContactIds: [], copiedMembershipIds: [], copiedRoleAssignmentIds: [], copiedOperationalAssignmentIds: [], endedMembershipIds: [], endedRoleAssignmentIds: [], endedOperationalAssignmentIds: [], movedAccountIds: [], createdAt: now });
  assert.equal((await f.repos.merges.list({ personId: 'x' })).length, 1);
  await assert.rejects(f.repos.merges.add({ ...(await f.repos.merges.getById('m1'))! }), ConflictError);
  f.db.close();
});

test('ترقية فعلية v2→v3 على قاعدة قديمة: البيانات محفوظة وnormalizedValue يُعاد حسابه بـ +20', async () => {
  const name = `identity-upgrade-${++n}`;
  // قاعدة بإصدار 2 كما كانت تُنشأ قبل هذه الترقية
  const { default: Dexie } = await import('dexie');
  const old = new Dexie(name);
  old.version(1).stores({ auditLogs: 'id, timestamp, entityType, entityId, action, serviceId, actorId, [entityType+entityId]', appSettings: 'key', fileMetadata: 'id, ownerEntityType, ownerEntityId, status, uploadedAt, [ownerEntityType+ownerEntityId]', fileBlobs: 'id' });
  old.version(2).stores({
    persons: 'id, fullName, status, mergedIntoPersonId, createdAt', personContacts: 'id, personId, kind, normalizedValue, status, [personId+kind], [kind+normalizedValue]',
    userAccounts: 'id, &username, personId, status', accountCredentials: 'accountId', services: 'id, &code, status',
    serviceMemberships: 'id, personId, serviceId, status, [personId+serviceId]', serviceRoleAssignments: 'id, personId, serviceId, roleCode, status, [personId+status]',
  });
  await old.open();
  const now = '2030-01-01T00:00:00.000Z';
  await old.table('persons').add({ id: 'p1', fullName: 'قديم', status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null });
  await old.table('personContacts').add({ id: 'c1', personId: 'p1', kind: 'phone', rawValue: '01001234567', normalizedValue: '01001234567', ownerType: 'self', isPrimary: true, needsReview: false, status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null });
  old.close();
  const db = new ChurchDatabase(name);
  await db.open();
  assert.equal((await db.persons.get('p1'))!.fullName, 'قديم');
  const c = (await db.personContacts.get('c1'))!;
  assert.equal(c.rawValue, '01001234567');
  assert.equal(c.normalizedValue, '+201001234567');
  assert.ok(db.tables.some((t) => t.name === 'accountRequests'));
  void renormalizeContactsToDefaultCallingCode;
  db.close();
});
