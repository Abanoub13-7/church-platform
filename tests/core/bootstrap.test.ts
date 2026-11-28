import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { SETTING_KEYS } from '../../src/modules/platform-admin/domain/appSetting.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const input = { fullName: 'مدير تجريبي', username: 'GM.Admin', password: 'correct-horse-1' };

test('قبل التهيئة: مطلوبة وقاعدة فارغة', async () => {
  const c = createIdentityContainer();
  assert.equal(await c.bootstrap.isBootstrapNeeded(), true);
  assert.equal(await c.repos.accounts.count(), 0);
  assert.equal((await c.repos.services.list()).length, 0);
});

test('التهيئة تنشئ الشخص والحساب والدور المركزي والخدمتين والإعداد وأحداث التدقيق', async () => {
  const c = createIdentityContainer();
  const { personId, accountId } = await c.bootstrap.bootstrap({ ...input, phone: '555-0100' });
  assert.equal(await c.bootstrap.isBootstrapNeeded(), false);
  const account = await c.repos.accounts.getById(accountId);
  assert.equal(account!.username, 'gm.admin');
  assert.equal(account!.personId, personId);
  const roles = await c.repos.roleAssignments.listByPerson(personId);
  assert.deepEqual(roles.map((r) => [r.roleCode, r.serviceId, r.scope, r.status]), [['CHURCH_GENERAL_MANAGER', null, 'platform', 'active']]);
  assert.deepEqual((await c.repos.services.list()).map((s) => s.code).sort(), ['deacons-school', 'sunday-school']);
  assert.ok(await c.settingsRepo.get(SETTING_KEYS.bootstrapCompletedAt));
  const contacts = await c.repos.contacts.listByPerson(personId);
  assert.equal(contacts.length, 1);
  assert.equal(contacts[0]!.ownerType, 'self');
  assert.equal((await c.repos.persons.getById(personId))!.phone, '555-0100');
  const kinds = (await c.audit.list()).map((e) => e.entityType).sort();
  assert.deepEqual(kinds, ['bootstrap', 'person', 'personContact', 'service', 'service', 'serviceRoleAssignment', 'userAccount']);
});

test('كلمة المرور لا تُخزَّن نصًا في أي مكان', async () => {
  const c = createIdentityContainer();
  await c.bootstrap.bootstrap(input);
  const dump = JSON.stringify([...(c.db as unknown as { stores: Map<string, Map<string, unknown>> }).stores].map(([k, v]) => [k, [...v.values()]]));
  assert.ok(!dump.includes('correct-horse-1'));
});

test('تُرفض التهيئة الثانية بلا أي كتابة إضافية', async () => {
  const c = createIdentityContainer();
  await c.bootstrap.bootstrap(input);
  const before = await c.audit.count();
  await assert.rejects(c.bootstrap.bootstrap({ ...input, username: 'other-user' }), ConflictError);
  assert.equal(await c.audit.count(), before);
  assert.equal(await c.repos.accounts.count(), 1);
});

test('تُرفض التهيئة إن وُجد حساب مسبقًا (مثل قاعدة مستعادة بلا الإعداد)', async () => {
  const c = createIdentityContainer();
  await c.seedAccount({ username: 'existing' });
  await assert.rejects(c.bootstrap.bootstrap(input), ConflictError);
});

test('مدخلات غير صالحة تُرفض قبل أي كتابة', async () => {
  const c = createIdentityContainer();
  await assert.rejects(c.bootstrap.bootstrap({ ...input, password: 'short' }), ValidationError);
  await assert.rejects(c.bootstrap.bootstrap({ ...input, username: 'x' }), ValidationError);
  await assert.rejects(c.bootstrap.bootstrap({ ...input, fullName: ' ' }), ValidationError);
  await assert.rejects(c.bootstrap.bootstrap({ ...input, phone: '12' }), ValidationError);
  assert.equal(await c.audit.count(), 0);
  assert.equal(await c.bootstrap.isBootstrapNeeded(), true);
});

test('فشل في منتصف التهيئة يتراجع عن كل شيء وتبقى التهيئة متاحة', async () => {
  const c = createIdentityContainer();
  c.db.onWrite = (store) => { if (store === 'serviceRoleAssignments') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(c.bootstrap.bootstrap(input), StorageQuotaError);
  c.db.onWrite = null;
  assert.equal(await c.repos.accounts.count(), 0);
  assert.equal((await c.repos.persons.list()).length, 0);
  assert.equal((await c.repos.services.list()).length, 0);
  assert.equal(await c.audit.count(), 0);
  assert.equal(await c.bootstrap.isBootstrapNeeded(), true);
  await c.bootstrap.bootstrap(input);
  assert.equal(await c.bootstrap.isBootstrapNeeded(), false);
});
