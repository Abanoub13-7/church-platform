import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, NotFoundError, PermissionError } from '../../src/shared/errors/appErrors.ts';
import { assertContactUpdateAllowed } from '../../src/modules/identity/domain/person.ts';
import type { RoleDefinition } from '../../src/modules/identity/domain/roles.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const SS = 'sunday-school';
const DS = 'deacons-school';
const R = createIdentityContainer().ROLE_CODES;
const phone = (rawValue: string, ownerType: 'self' | 'guardian' = 'guardian') => ({ kind: 'phone' as const, rawValue, ownerType });

/** دور اختباري يملك person.view دون رؤية بيانات الاتصال (لاختبار الإخفاء N11). */
const VIEW_NO_CONTACTS: RoleDefinition = { code: 'TEST_VIEW_NO_CONTACTS', label: 'اختبار', serviceCode: SS, permissions: ['person.view'] };

async function world() {
  const c = createIdentityContainer([VIEW_NO_CONTACTS]);
  const gm = await c.bootstrapGm();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  const dsv = await c.seedAccount({ username: 'dsv1', roleCode: R.DEACONS_SCHOOL_SERVANT, serviceCode: DS });
  await c.seedClassAssignment(sv.personId, SS, 'class-A');
  await c.seedClassAssignment(dsv.personId, DS, 'ds-1');
  const a = await c.seedPerson('مخدوم من الفصل أ', { serviceCode: SS, unitId: 'class-A', email: 'a@example.org', contacts: [phone('01001111111')] });
  const b = await c.seedPerson('مخدوم من الفصل ب', { serviceCode: SS, unitId: 'class-B', email: 'b@example.org', contacts: [phone('01002222222')] });
  const d1 = await c.seedPerson('شماس من الفصل الأول', { serviceCode: DS, unitId: 'ds-1', email: 'd1@example.org', contacts: [phone('01003333333')] });
  const d2 = await c.seedPerson('شماس من الفصل الثاني', { serviceCode: DS, unitId: 'ds-2', email: 'd2@example.org', contacts: [phone('01004444444')] });
  const free = await c.seedPerson('شخص بلا خدمة', { email: 'free@example.org', contacts: [phone('01005555555')] });
  return { c, gm, sec, sv, dsv, a, b, d1, d2, free };
}

test('المدير العام يرى كل الأشخاص وبياناتهم', async () => {
  const { c, gm, a, d2, free } = await world();
  const found = await c.persons.searchPersons(gm);
  assert.ok(found.some((p) => p.id === a.personId) && found.some((p) => p.id === d2.personId) && found.some((p) => p.id === free.personId));
  const got = await c.persons.getPerson(gm, d2.personId);
  assert.equal(got.person.contactsVisible, true);
  assert.equal(got.person.email, 'd2@example.org');
  assert.equal(got.contacts[0]!.rawValue, '01004444444');
});

test('أمين الخدمة: أشخاص خدمته فقط في البحث والعرض؛ غيرهم كأنه غير موجود', async () => {
  const { c, sec, a, b, d1, free } = await world();
  const ids = (await c.persons.searchPersons(sec.session)).map((p) => p.id);
  assert.ok(ids.includes(a.personId) && ids.includes(b.personId));
  assert.ok(!ids.includes(d1.personId) && !ids.includes(free.personId));
  assert.equal((await c.persons.searchPersons(sec.session, { text: 'شماس' })).length, 0); // لا تسريب بالبحث النصي
  const own = await c.persons.getPerson(sec.session, a.personId);
  assert.equal(own.contacts[0]!.rawValue, '01001111111');
  // خارج النطاق ≡ غير موجود (نفس الخطأ والرسالة)
  const e1 = await c.persons.getPerson(sec.session, d1.personId).catch((e: Error) => e);
  const e2 = await c.persons.getPerson(sec.session, 'no-such-person').catch((e: Error) => e);
  assert.ok(e1 instanceof NotFoundError && e2 instanceof NotFoundError);
  assert.equal((e1 as Error).message, (e2 as Error).message);
});

test('أمين الخدمة لا يعدّل خارج نطاقه ولا ينشئ في خدمة غيره', async () => {
  const { c, sec, d1, a } = await world();
  await assert.rejects(c.persons.updatePerson(sec.session, d1.personId, { fullName: 'اسم جديد' }), NotFoundError);
  await assert.rejects(c.persons.addContact(sec.session, d1.personId, phone('01009999999', 'self')), NotFoundError);
  await assert.rejects(c.persons.deactivateContact(sec.session, d1.contactIds[0]!), NotFoundError);
  await assert.rejects(c.persons.setPrimaryContact(sec.session, d1.contactIds[0]!), NotFoundError);
  await assert.rejects(c.persons.updateContactMetadata(sec.session, d1.contactIds[0]!, { needsReview: true }), NotFoundError);
  const dsId = await c.ensureService(DS);
  await assert.rejects(c.persons.createPerson(sec.session, { fullName: 'شخص جديد', serviceId: dsId }), PermissionError);
  // داخل نطاقه يعمل
  const up = await c.persons.updatePerson(sec.session, a.personId, { fullName: 'اسم مصحَّح' });
  assert.equal(up.fullName, 'اسم مصحَّح');
  // ولا يحوز مراجعة التكرار ولا الدمج (صلاحية المدير العام)
  await assert.rejects(c.persons.reviewDuplicates(sec.session, a.personId), PermissionError);
});

test('الأمين ينشئ شخصًا فتُنشأ عضويته في خدمته فيدخل نطاقه ولا يراه أمين خدمة أخرى', async () => {
  const { c, sec } = await world();
  const r = await c.persons.createPerson(sec.session, { fullName: 'شخص جديد تمامًا', contacts: [phone('01006666666', 'self')] });
  const memberships = await c.repos.memberships.listByPerson(r.person.id);
  assert.equal(memberships.length, 1);
  assert.equal(memberships[0]!.serviceId, await c.ensureService(SS));
  assert.equal((await c.persons.getPerson(sec.session, r.person.id)).person.fullName, 'شخص جديد تمامًا');
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  await assert.rejects(c.persons.getPerson(mgr.session, r.person.id), PermissionError); // لا person.view لمدير الشمامسة
});

test('الخادم: مخدومو فصله الحالي فقط، لا بحث ولا عرض خارجه ولا خارج خدمته (N7/N11)', async () => {
  const { c, sv, a, b, d1, free } = await world();
  const ids = (await c.persons.searchPersons(sv.session)).map((p) => p.id);
  assert.deepEqual(ids, [a.personId]);
  assert.equal((await c.persons.getPerson(sv.session, a.personId)).contacts[0]!.rawValue, '01001111111');
  for (const other of [b, d1, free]) await assert.rejects(c.persons.getPerson(sv.session, other.personId), NotFoundError);
  assert.equal((await c.persons.searchPersons(sv.session, { text: 'الفصل ب' })).length, 0);
  // لا إنشاء ولا تعديل ولا مراجعة تكرار
  await assert.rejects(c.persons.createPerson(sv.session, { fullName: 'اسم' }), PermissionError);
  await assert.rejects(c.persons.updatePerson(sv.session, a.personId, { fullName: 'اسم آخر' }), PermissionError);
  await assert.rejects(c.persons.addContact(sv.session, a.personId, phone('01007777777', 'self')), PermissionError);
  await assert.rejects(c.persons.reviewDuplicates(sv.session, a.personId), PermissionError);
});

test('انتهاء تكليف الخادم بالفصل أو نقله إلى فصل آخر يغيّر نطاقه فورًا مع بقاء السجل', async () => {
  const { c, sv, a, b } = await world();
  const op = (await c.repos.operationalAssignments.listByPerson(sv.personId))[0]!;
  await c.repos.operationalAssignments.update({ ...op, status: 'ended', endAt: c.clock.nowIso() });
  assert.deepEqual(await c.persons.searchPersons(sv.session), []);
  await c.seedClassAssignment(sv.personId, SS, 'class-B');
  assert.deepEqual((await c.persons.searchPersons(sv.session)).map((p) => p.id), [b.personId]);
  await assert.rejects(c.persons.getPerson(sv.session, a.personId), NotFoundError);
  assert.equal((await c.repos.operationalAssignments.listByPerson(sv.personId)).length, 2); // التاريخ محفوظ
});

test('خادم الشمامسة لا يصل إلى فصول أو بيانات خارج تكليفاته ولا إلى مدارس الأحد', async () => {
  const { c, dsv, a, d1, d2 } = await world();
  assert.deepEqual((await c.persons.searchPersons(dsv.session)).map((p) => p.id), [d1.personId]);
  await assert.rejects(c.persons.getPerson(dsv.session, d2.personId), NotFoundError); // فصل آخر
  await assert.rejects(c.persons.getPerson(dsv.session, a.personId), NotFoundError); // خدمة أخرى
  // تكليف تشغيلي بفصل في خدمة أخرى لا يمنح نطاقًا في هذه
  await c.seedClassAssignment(dsv.personId, SS, 'class-A');
  await assert.rejects(c.persons.getPerson(dsv.session, a.personId), NotFoundError);
});

test('إخفاء rawValue/البريد/الهاتف دون صلاحية رؤية بيانات الاتصال (N11)', async () => {
  const { c, a } = await world();
  const viewer = await c.seedAccount({ username: 'viewer1', roleCode: VIEW_NO_CONTACTS.code, serviceCode: SS });
  const got = await c.persons.getPerson(viewer.session, a.personId);
  assert.equal(got.person.contactsVisible, false);
  assert.equal(got.person.phone, undefined);
  assert.equal(got.person.email, undefined);
  assert.equal(got.contacts[0]!.masked, true);
  assert.equal(got.contacts[0]!.rawValue, null);
  assert.equal(got.contacts[0]!.normalizedValue, null);
  const listed = await c.persons.searchPersons(viewer.session);
  assert.ok(listed.length >= 2 && listed.every((p) => p.phone === undefined && p.email === undefined && !p.contactsVisible));
  assert.ok(!JSON.stringify(got).includes('01001111111') && !JSON.stringify(listed).includes('example.org'));
});

test('كشف التكرار لا يسرّب: ما خارج النطاق يُعدّ فقط بلا هوية ولا درجة ولا أسباب', async () => {
  const { c, sec, a, d1 } = await world();
  // تطابق بريد مع شخص في خدمة أخرى (خارج نطاق الأمين)
  const hidden = await c.persons.createPerson(sec.session, { fullName: 'اسم مختلف تمامًا', email: 'd1@example.org' });
  assert.deepEqual(hidden.duplicates, { matches: [], hiddenCount: 1 });
  assert.ok(!JSON.stringify(hidden.duplicates).includes(d1.personId));
  // تطابق مع شخص داخل نطاقه يظهر كاملًا
  const visible = await c.persons.createPerson(sec.session, { fullName: 'اسم آخر مختلف', email: 'a@example.org' });
  assert.equal(visible.duplicates.hiddenCount, 0);
  assert.equal(visible.duplicates.matches[0]!.personId, a.personId);
  assert.equal(visible.duplicates.matches[0]!.level, 'strong');
});

test('المدير العام يراجع التكرار الكامل عبر المراجعة المركزية', async () => {
  const { c, gm, d1 } = await world();
  const x = await c.persons.createPerson(gm, { fullName: 'اسم مختلف تمامًا ٢', email: 'd1@example.org' });
  assert.equal(x.duplicates.matches[0]!.personId, d1.personId); // نطاقه الكل
  const review = await c.persons.reviewDuplicates(gm, x.person.id);
  assert.equal(review[0]!.personId, d1.personId);
});

test('كل قراءة تتطلب جلسة سارية وتُسجَّل الرفوضات', async () => {
  const { c, sv } = await world();
  c.advance(31 * 60_000);
  await assert.rejects(c.persons.searchPersons(sv.session));
  await assert.rejects(c.persons.searchPersons(null));
});

test('D13 على مستوى المستودع: rawValue وهوية السجل لا تتغير ولو تجاوزنا الخدمة', async () => {
  const { c, a } = await world();
  const contact = (await c.repos.contacts.getById(a.contactIds[0]!))!;
  await assert.rejects(c.repos.contacts.update({ ...contact, rawValue: '01099999999' }), ConflictError);
  await assert.rejects(c.repos.contacts.update({ ...contact, personId: 'someone-else' }), ConflictError);
  await assert.rejects(c.repos.contacts.update({ ...contact, kind: 'whatsapp' }), ConflictError);
  await assert.rejects(c.repos.contacts.update({ ...contact, createdAt: '2000-01-01T00:00:00.000Z' }), ConflictError);
  assert.equal((await c.repos.contacts.getById(contact.id))!.rawValue, '01001111111');
  // المسموح: التطبيع والوصف والحالة والأساسي
  await c.repos.contacts.update({ ...contact, normalizedValue: '+201001111111', ownerType: 'father', isPrimary: true, status: 'inactive', needsReview: true });
  assert.equal((await c.repos.contacts.getById(contact.id))!.normalizedValue, '+201001111111');
  assert.throws(() => assertContactUpdateAllowed(contact, { ...contact, rawValue: 'x' }), ConflictError);
});

test('لا مسار حذف فعلي للأشخاص أو جهات الاتصال في أي مستودع هوية (D13)', async () => {
  const { c } = await world();
  for (const repo of Object.values(c.repos)) {
    const names = new Set<string>();
    for (let p: object | null = Object.getPrototypeOf(repo); p && p !== Object.prototype; p = Object.getPrototypeOf(p)) {
      for (const n of Object.getOwnPropertyNames(p)) names.add(n);
    }
    for (const n of Object.keys(repo)) names.add(n);
    assert.ok(![...names].some((n) => /delete|remove|clear/i.test(n)), [...names].join(','));
  }
});
