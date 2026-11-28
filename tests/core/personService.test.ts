import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionError, StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

async function setup() {
  const c = createIdentityContainer();
  const s = await c.bootstrapGm(); // المدير العام (N7): person.* على مستوى المنصة
  return { c, s };
}
type C = Awaited<ReturnType<typeof setup>>['c'];
/** الأشخاص المنشأون عبر الخدمة فقط (المزروعون للحسابات createdBy=null). */
const made = async (c: C) => (await c.repos.persons.list()).filter((p) => p.createdBy !== null && p.fullName !== 'مدير تجريبي');
const phone = (rawValue: string, ownerType: 'self' | 'guardian' | 'father' | 'mother' | 'unknown' = 'guardian', extra = {}) => ({ kind: 'phone' as const, rawValue, ownerType, ...extra });

test('مستخدم بلا دور لا يستطيع إنشاء شخص، والمدير العام يستطيع (N7)', async () => {
  const { c, s } = await setup();
  const none = await c.seedAccount({ username: 'none1' });
  await assert.rejects(c.persons.createPerson(none.session, { fullName: 'اسم تجريبي ١' }), PermissionError);
  const ok = await c.persons.createPerson(s, { fullName: 'اسم تجريبي ١' });
  assert.equal(ok.person.fullName, 'اسم تجريبي ١');
});

test('D13: القيمة الأصلية تُحفظ حرفيًا والمطبَّعة منفصلة، والأساسي يُنسخ إلى Person.phone', async () => {
  const { c, s } = await setup();
  const raw = ' ٥٥٥-٠١٠٠ ';
  const { person, contacts } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي ١', contacts: [phone(raw, 'father', { isPrimary: true, ownerName: 'ولي تجريبي', relationNote: 'الأب' })] });
  assert.equal(contacts[0]!.rawValue, raw);
  assert.equal(contacts[0]!.normalizedValue, '5550100');
  assert.equal(contacts[0]!.ownerName, 'ولي تجريبي');
  assert.equal(person.phone, raw);
  assert.equal((await c.audit.list({ entityType: 'personContact' })).length, 1);
});

test('D13: إخوة بنفس رقم ولي الأمر يُحفظون كأشخاص مستقلين دون تنبيه تكرار', async () => {
  const { c, s } = await setup();
  const a = await c.persons.createPerson(s, { fullName: 'مينا اختبار أول', contacts: [phone('5550100', 'father')] });
  const b = await c.persons.createPerson(s, { fullName: 'مارك اختبار أول', contacts: [phone('5550100', 'father')] });
  assert.deepEqual(b.duplicates, { matches: [], hiddenCount: 0 });
  assert.equal((await made(c)).length, 2);
  assert.notEqual(a.person.id, b.person.id);
  assert.equal((await c.repos.contacts.findByNormalizedValue('phone', '5550100')).length, 2); // سجل مستقل لكل رقم
});

test('تحذير تكرار قوي (بريد مطابق) دون منع الإنشاء ودون دمج تلقائي', async () => {
  const { c, s } = await setup();
  await c.persons.createPerson(s, { fullName: 'شخص أول', email: 'same@example.org' });
  const r = await c.persons.createPerson(s, { fullName: 'شخص ثانٍ مختلف', email: 'SAME@example.org' });
  assert.equal(r.duplicates.matches[0]!.level, 'strong');
  assert.equal((await made(c)).length, 2);
  assert.ok((await made(c)).every((p) => p.status === 'active'));
});

test('أكثر من أساسي من نوع واحد أو رقم غير صالح: رفض بلا أثر', async () => {
  const { c, s } = await setup();
  await assert.rejects(c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'self', { isPrimary: true }), phone('5550101', 'self', { isPrimary: true })] }), ValidationError);
  await assert.rejects(c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('12')] }), ValidationError);
  assert.equal((await made(c)).length, 0);
});

test('إضافة رقم أساسي جديد: القديم يبقى كاملًا بلا أساسي، وPerson.phone يتبع الجديد', async () => {
  const { c, s } = await setup();
  const { person, contacts } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'self', { isPrimary: true })] });
  const added = await c.persons.addContact(s, person.id, phone('5550199', 'self', { isPrimary: true }));
  const all = await c.repos.contacts.listByPerson(person.id);
  assert.equal(all.length, 2);
  assert.equal(all.find((x) => x.id === contacts[0]!.id)!.isPrimary, false);
  assert.equal(all.find((x) => x.id === contacts[0]!.id)!.rawValue, '5550100');
  assert.equal((await c.repos.persons.getById(person.id))!.phone, '5550199');
  assert.equal(added.isPrimary, true);
});

test('التعطيل بدل الحذف: الرقم يبقى والأساسي يُزال من Person.phone؛ ولا delete في المستودع', async () => {
  const { c, s } = await setup();
  const { person, contacts } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'self', { isPrimary: true })] });
  const off = await c.persons.deactivateContact(s, contacts[0]!.id);
  assert.equal(off.status, 'inactive');
  assert.equal(off.isPrimary, false);
  assert.equal(off.rawValue, '5550100');
  assert.equal((await c.repos.persons.getById(person.id))!.phone, undefined);
  assert.equal((await c.repos.contacts.listByPerson(person.id)).length, 1);
  const methods = [...Object.getOwnPropertyNames(Object.getPrototypeOf(c.repos.contacts)), ...Object.getOwnPropertyNames(Object.getPrototypeOf(Object.getPrototypeOf(c.repos.contacts)))];
  assert.ok(!methods.some((m) => /delete|remove/i.test(m)));
  const on = await c.persons.reactivateContact(s, contacts[0]!.id);
  assert.equal(on.status, 'active');
});

test('تعديل بيانات الوصف لا يمس القيمة الأصلية ويُدقَّق قبل/بعد', async () => {
  const { c, s } = await setup();
  const { contacts } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'unknown')] });
  const u = await c.persons.updateContactMetadata(s, contacts[0]!.id, { ownerType: 'mother', ownerName: 'ولية تجريبية', needsReview: true });
  assert.equal(u.rawValue, '5550100');
  assert.equal(u.normalizedValue, '5550100');
  assert.equal(u.ownerType, 'mother');
  const ev = (await c.audit.list({ entityId: contacts[0]!.id, action: 'update' }))[0]!;
  assert.equal((ev.before as { ownerType: string }).ownerType, 'unknown');
  assert.equal((ev.after as { ownerType: string }).ownerType, 'mother');
  await assert.rejects(c.persons.updateContactMetadata(s, contacts[0]!.id, { ownerType: 'alien' as never }), ValidationError);
});

test('جعل رقم معطَّل أساسيًا مرفوض؛ وsetPrimary ينقل الأساسي', async () => {
  const { c, s } = await setup();
  const { person, contacts } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'self', { isPrimary: true }), phone('5550101', 'self')] });
  await c.persons.setPrimaryContact(s, contacts[1]!.id);
  assert.equal((await c.repos.persons.getById(person.id))!.phone, '5550101');
  await c.persons.deactivateContact(s, contacts[0]!.id);
  await assert.rejects(c.persons.setPrimaryContact(s, contacts[0]!.id), ValidationError);
});

test('واتساب الأساسي لا يغيّر Person.phone', async () => {
  const { c, s } = await setup();
  const { person } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [{ kind: 'whatsapp', rawValue: '5550100', ownerType: 'self', isPrimary: true }] });
  assert.equal(person.phone, undefined);
});

test('الأرقام الهندية واللاتينية تتطابق بعد التطبيع (بحث بالقيمة المطبَّعة)', async () => {
  const { c, s } = await setup();
  await c.persons.createPerson(s, { fullName: 'اسم تجريبي أول', contacts: [phone('٥٥٥٠١٠٠', 'self')] });
  assert.equal((await c.repos.contacts.findByNormalizedValue('phone', '5550100')).length, 1);
});

test('مراجعة التكرار تتطلب صلاحية، وتكتشف المطابقة', async () => {
  const { c, s } = await setup();
  const a = await c.persons.createPerson(s, { fullName: 'مينا اختبار', contacts: [phone('5550100', 'self')] });
  await c.persons.createPerson(s, { fullName: 'مينا اختبار ثانٍ', contacts: [phone('5550100', 'self')] });
  const m = await c.persons.reviewDuplicates(s, a.person.id);
  assert.equal(m[0]!.level, 'strong');
  const none = await c.seedAccount({ username: 'none1' });
  await assert.rejects(c.persons.reviewDuplicates(none.session, a.person.id), PermissionError);
});

test('تعديل شخص مدموج مرفوض، وتحديث الاسم يُدقَّق', async () => {
  const { c, s } = await setup();
  const { person } = await c.persons.createPerson(s, { fullName: 'اسم تجريبي' });
  const up = await c.persons.updatePerson(s, person.id, { fullName: 'اسم معدَّل' });
  assert.equal(up.fullName, 'اسم معدَّل');
  await c.repos.persons.update({ ...(await c.repos.persons.getById(person.id))!, status: 'merged' });
  await assert.rejects(c.persons.updatePerson(s, person.id, { fullName: 'آخر' }), ValidationError);
});

test('البحث والعرض يتطلبان person.view', async () => {
  const { c, s } = await setup();
  await c.persons.createPerson(s, { fullName: 'مينا اختبار' });
  await c.persons.createPerson(s, { fullName: 'سارة اختبار' });
  assert.equal((await c.persons.searchPersons(s, { text: 'مينا' })).length, 1);
  const none = await c.seedAccount({ username: 'none1' });
  await assert.rejects(c.persons.searchPersons(none.session), PermissionError);
});

test('فشل كتابة رقم الاتصال يتراجع عن الشخص والتدقيق', async () => {
  const { c, s } = await setup();
  const before = await c.audit.count();
  c.db.onWrite = (store) => { if (store === 'personContacts') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(c.persons.createPerson(s, { fullName: 'اسم تجريبي', contacts: [phone('5550100', 'self')] }), StorageQuotaError);
  c.db.onWrite = null;
  assert.equal((await made(c)).length, 0);
  assert.equal(await c.audit.count(), before);
});
