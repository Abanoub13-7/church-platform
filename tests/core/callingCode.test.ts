import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { normalizeCallingCode, normalizePhone } from '../../src/modules/identity/domain/person.ts';
import { renormalizeContactsToDefaultCallingCode, type MigrationTransaction } from '../../src/infrastructure/database/indexeddb/schema.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const self = (rawValue: string) => ({ kind: 'phone' as const, rawValue, ownerType: 'self' as const });

test('normalizePhone مع +20: المحلي والدولي بأشكاله رقم واحد', () => {
  for (const raw of ['01001234567', '+201001234567', '201001234567', '00201001234567', '٠١٠٠١٢٣٤٥٦٧', '+20 100 123 4567']) {
    assert.equal(normalizePhone(raw, '20'), '+201001234567', raw);
  }
  assert.equal(normalizePhone('0212345678', '20'), '+20212345678'); // خط أرضي
  assert.equal(normalizePhone('01001234567'), '01001234567'); // بلا رمز: لا افتراض
  assert.equal(normalizePhone('5550100', '20'), '5550100'); // لا يبدأ بصفر ولا برمز البلد: يبقى كما هو
  assert.equal(normalizePhone('12', '20'), null);
});

test('normalizeCallingCode يقبل +20 و20 و0020 ويرفض غير الصالح', () => {
  for (const raw of ['+20', '20', '0020', ' +20 ']) assert.equal(normalizeCallingCode(raw), '20');
  assert.equal(normalizeCallingCode('+966'), '966');
  for (const bad of ['', '+', 'abc', '+0', '+12345', '+2a']) assert.throws(() => normalizeCallingCode(bad), ValidationError, bad);
});

test('N15: التهيئة تخزّن +20 افتراضيًا في appSettings ويمرَّر إلى التطبيع', async () => {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm({ phone: '01001234567' });
  assert.equal(await c.callingCode.get(), '+20');
  assert.equal((await c.settingsRepo.get('identity.defaultCallingCode'))!.value, '+20');
  const gmPerson = (await c.repos.persons.getById(gm.personId))!;
  const contact = (await c.repos.contacts.listByPerson(gmPerson.id))[0]!;
  assert.equal(contact.rawValue, '01001234567');
  assert.equal(contact.normalizedValue, '+201001234567');
});

test('N15: رمز بلد مختلف عند التهيئة', async () => {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm({ callingCode: '+966', phone: '0501234567' });
  assert.equal(await c.callingCode.get(), '+966');
  assert.equal((await c.repos.contacts.listByPerson(gm.personId))[0]!.normalizedValue, '+966501234567');
});

test('N15: الأرقام المصرية المحلية والدولية تُحفظ حرفيًا وتتطابق مطبَّعةً، ويُكشف التكرار بينها', async () => {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const a = await c.persons.createPerson(gm, { fullName: 'مينا جرجس اختبار', contacts: [self('01001234567')] });
  const b = await c.persons.createPerson(gm, { fullName: 'مينا جرجس اختبار', contacts: [self('+20 100 123 4567')] });
  assert.equal(a.contacts[0]!.rawValue, '01001234567');
  assert.equal(b.contacts[0]!.rawValue, '+20 100 123 4567');
  assert.equal(a.contacts[0]!.normalizedValue, b.contacts[0]!.normalizedValue);
  assert.equal(b.duplicates.matches[0]!.personId, a.person.id);
  assert.equal((await c.repos.contacts.findByNormalizedValue('phone', '+201001234567')).length, 2);
});

test('N15: تغيير الرمز بيد المدير العام فقط ويعيد حساب normalizedValue دون المساس بـ rawValue', async () => {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const { contacts } = await c.persons.createPerson(gm, { fullName: 'اسم تجريبي', contacts: [self('01001234567'), { kind: 'email', rawValue: 'A@Example.org', ownerType: 'self' }] });
  const sec = await c.seedAccount({ username: 'sec1', roleCode: 'SUNDAY_SCHOOL_SECRETARY', serviceCode: 'sunday-school' });
  await assert.rejects(c.callingCode.change(sec.session, '+966'), PermissionError);
  await assert.rejects(c.callingCode.change(gm, 'xx'), ValidationError);
  const r = await c.callingCode.change(gm, '966');
  assert.deepEqual({ previous: r.previous, current: r.current, skipped: r.skipped }, { previous: '+20', current: '+966', skipped: 0 });
  assert.ok(r.renormalized >= 1);
  const phoneContact = (await c.repos.contacts.getById(contacts[0]!.id))!;
  assert.equal(phoneContact.rawValue, '01001234567');
  assert.equal(phoneContact.normalizedValue, '+9661001234567');
  const emailContact = (await c.repos.contacts.getById(contacts[1]!.id))!;
  assert.equal(emailContact.normalizedValue, 'a@example.org');
  assert.equal(await c.callingCode.get(), '+966');
  const ev = (await c.audit.list({ entityType: 'appSetting' }))[0]!;
  assert.equal((ev.before as { value: string }).value, '+20');
  // أرقام جديدة تستخدم الرمز الجديد
  const n = await c.persons.createPerson(gm, { fullName: 'اسم آخر', contacts: [self('0501234567')] });
  assert.equal(n.contacts[0]!.normalizedValue, '+966501234567');
});

test('ترحيل v2→v3: يعيد حساب normalizedValue لأرقام الهاتف برمز +20 ولا يمس rawValue أو البريد', async () => {
  const rows: Record<string, unknown>[] = [
    { id: '1', kind: 'phone', rawValue: '01001234567', normalizedValue: '01001234567' },
    { id: '2', kind: 'whatsapp', rawValue: '+201001234567', normalizedValue: '+201001234567' },
    { id: '3', kind: 'email', rawValue: 'A@B.org', normalizedValue: 'a@b.org' },
    { id: '4', kind: 'phone', rawValue: '12', normalizedValue: 'legacy' },
  ];
  const tx: MigrationTransaction = { table: () => ({ toCollection: () => ({ modify: async (cb) => { rows.forEach((r) => cb(r)); } }) }) };
  await renormalizeContactsToDefaultCallingCode(tx);
  await renormalizeContactsToDefaultCallingCode(tx); // قابل لإعادة التشغيل
  assert.deepEqual(rows.map((r) => r['normalizedValue']), ['+201001234567', '+201001234567', 'a@b.org', 'legacy']);
  assert.deepEqual(rows.map((r) => r['rawValue']), ['01001234567', '+201001234567', 'A@B.org', '12']);
});
