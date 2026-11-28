import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError, ConflictError, NotFoundError, PasswordChangeRequiredError, PermissionError, StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const SS = 'sunday-school';
const R = createIdentityContainer().ROLE_CODES;
const TEMP = 'temporary-pass-1';

async function world() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const cand = await c.seedPerson('مرشح للخدمة', { serviceCode: SS, unitId: 'class-A' });
  const outside = await c.seedPerson('شخص خارج الخدمة');
  return { c, gm, sec, cand, outside };
}

test('أمين الخدمة يطلب حساب خادم لشخص ضمن نطاقه بسبب إلزامي', async () => {
  const { c, sec, cand } = await world();
  await assert.rejects(c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: ' ' }), ValidationError);
  const r = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم جديد في الفصل أ' });
  assert.equal(r.status, 'pending');
  assert.equal(r.roleCode, R.SUNDAY_SCHOOL_SERVANT);
  assert.equal(r.serviceId, await c.ensureService(SS));
  const ev = (await c.audit.list({ entityId: r.id }))[0]!;
  assert.equal(ev.action, 'create');
  await assert.rejects(c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'مرة ثانية' }), ConflictError);
});

test('رفض الطلب خارج النطاق/بدور غير الخادم/من غير الأمين', async () => {
  const { c, gm, sec, cand, outside } = await world();
  await assert.rejects(c.accounts.submitRequest(sec.session, { personId: outside.personId, reason: 'سبب كافٍ' }), NotFoundError);
  await assert.rejects(c.accounts.submitRequest(sec.session, { personId: cand.personId, roleCode: R.SUNDAY_SCHOOL_SECRETARY, reason: 'سبب كافٍ' }), ValidationError);
  await assert.rejects(c.accounts.submitRequest(gm, { personId: cand.personId, reason: 'سبب كافٍ' }), PermissionError); // المدير العام لا يقدّم
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  await assert.rejects(c.accounts.submitRequest(sv.session, { personId: cand.personId, reason: 'سبب كافٍ' }), PermissionError);
});

test('N2: المدير العام ينفّذ بكلمة مؤقتة؛ تغيير إجباري عند أول دخول ثم يعمل الخادم ضمن نطاقه', async () => {
  const { c, gm, sec, cand } = await world();
  const req = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم جديد' });
  await assert.rejects(c.accounts.executeRequest(sec.session, req.id, { username: 'servant-one', temporaryPassword: TEMP }), PermissionError); // الأمين لا ينفّذ
  await assert.rejects(c.accounts.executeRequest(gm, req.id, {}), ValidationError); // بيانات الدخول مطلوبة
  await assert.rejects(c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: 'short' }), ValidationError);
  const done = await c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: TEMP });
  assert.equal(done.status, 'executed');
  const account = (await c.repos.accounts.getByUsername('servant-one'))!;
  assert.equal(account.mustChangePassword, true);
  assert.equal(done.createdAccountId, account.id);
  const assignments = await c.repos.roleAssignments.listByPerson(cand.personId);
  assert.equal(assignments[0]!.roleCode, R.SUNDAY_SCHOOL_SERVANT);
  // لا كلمة مرور في أي سجل أو رسالة
  assert.ok(!JSON.stringify(await c.audit.list()).includes(TEMP));
  assert.ok(!JSON.stringify(await c.repos.accountRequests.list()).includes(TEMP));
  // أول دخول: كل عملية محجوبة حتى تغيير كلمة المرور
  const s = await c.auth.login('servant-one', TEMP);
  assert.equal(s.mustChangePassword, true);
  assert.equal((await c.auth.getProfile(s)).mustChangePassword, true);
  await assert.rejects(c.persons.searchPersons(s), PasswordChangeRequiredError);
  await assert.rejects(c.auth.changeOwnPassword(s, TEMP, TEMP), ValidationError); // يجب أن تختلف
  await c.auth.changeOwnPassword(s, TEMP, 'servant-final-pass-9');
  assert.deepEqual(await c.persons.searchPersons(s), []); // لا فصل مسند بعد: نطاق فارغ حقيقي
  assert.equal((await c.repos.accounts.getByUsername('servant-one'))!.mustChangePassword, false);
  await assert.rejects(c.auth.login('servant-one', TEMP), AuthenticationError);
  await c.auth.login('servant-one', 'servant-final-pass-9');
});

test('الطلب لا يُنفَّذ مرتين، والمنفِّذ لا ينفّذ طلبًا قدّمه (فصل المسؤوليات)', async () => {
  const { c, gm, sec, cand } = await world();
  const req = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم' });
  await c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: TEMP });
  await assert.rejects(c.accounts.executeRequest(gm, req.id, { username: 'servant-two', temporaryPassword: TEMP }), ConflictError);
  // حساب واحد يجمع دور المدير العام وأمين الخدمة
  const both = await c.seedAccount({ username: 'both1', roleCode: R.CHURCH_GENERAL_MANAGER });
  await c.seedMembership(both.personId, SS);
  const ss = await c.ensureService(SS);
  await c.repos.roleAssignments.add({ id: 'ra-both', personId: both.personId, serviceId: ss, roleCode: R.SUNDAY_SCHOOL_SECRETARY, scope: 'service', startAt: c.clock.nowIso(), endAt: null, status: 'active', createdAt: c.clock.nowIso(), createdBy: null });
  const other = await c.seedPerson('مرشح آخر', { serviceCode: SS });
  const mine = await c.accounts.submitRequest(both.session, { personId: other.personId, reason: 'طلبي' });
  await assert.rejects(c.accounts.executeRequest(both.session, mine.id, { username: 'servant-x', temporaryPassword: TEMP }), PermissionError);
  assert.equal((await c.repos.accountRequests.getById(mine.id))!.status, 'pending');
});

test('الرفض بسبب إلزامي محفوظ ولا تنفيذ بعده', async () => {
  const { c, gm, sec, cand } = await world();
  const req = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم' });
  await assert.rejects(c.accounts.rejectRequest(gm, req.id, ' '), ValidationError);
  await assert.rejects(c.accounts.rejectRequest(sec.session, req.id, 'ليس من صلاحيتي'), PermissionError);
  const rej = await c.accounts.rejectRequest(gm, req.id, 'بيانات غير مكتملة');
  assert.equal(rej.status, 'rejected');
  assert.equal(rej.decisionReason, 'بيانات غير مكتملة');
  await assert.rejects(c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: TEMP }), ConflictError);
  const again = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'استكملت البيانات' }); // طلب جديد مسموح
  assert.notEqual(again.id, req.id);
});

test('عرض الطلبات: المدير العام الكل، الأمين خدمته، الخادم لا يملك العرض', async () => {
  const { c, gm, sec, cand } = await world();
  await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم' });
  assert.equal((await c.accounts.listRequests(gm)).length, 1);
  const list = await c.accounts.listRequests(sec.session, { status: 'pending' });
  assert.equal(list[0]!.personName, 'مرشح للخدمة');
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  await assert.rejects(c.accounts.listRequests(sv.session), PermissionError);
});

test('شخص له حساب قائم: يُضاف التكليف فقط ولا تُقبل بيانات دخول جديدة', async () => {
  const { c, gm, sec } = await world();
  const existing = await c.seedAccount({ username: 'has-account' });
  await c.seedMembership(existing.personId, SS);
  const req = await c.accounts.submitRequest(sec.session, { personId: existing.personId, reason: 'خادم' });
  await assert.rejects(c.accounts.executeRequest(gm, req.id, { username: 'new-name-1', temporaryPassword: TEMP }), ValidationError);
  await c.accounts.executeRequest(gm, req.id);
  assert.equal((await c.repos.accounts.getByPersonId(existing.personId)).length, 1);
  assert.equal((await c.repos.roleAssignments.listByPerson(existing.personId))[0]!.roleCode, R.SUNDAY_SCHOOL_SERVANT);
});

test('فشل في منتصف التنفيذ يتراجع بالكامل (لا حساب ولا تكليف ولا تغيير حالة)', async () => {
  const { c, gm, sec, cand } = await world();
  const req = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم' });
  const before = await c.audit.count();
  c.db.onWrite = (store) => { if (store === 'serviceRoleAssignments') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: TEMP }), StorageQuotaError);
  c.db.onWrite = null;
  assert.equal(await c.repos.accounts.getByUsername('servant-one'), null);
  assert.equal((await c.repos.roleAssignments.listByPerson(cand.personId)).length, 0);
  assert.equal((await c.repos.accountRequests.getById(req.id))!.status, 'pending');
  assert.equal(await c.audit.count(), before);
});

test('إعادة تعيين كلمة المرور: المدير العام فقط، مؤقتة، تفك القفل وتنهي الجلسات', async () => {
  const { c, gm, sec, cand } = await world();
  const req = await c.accounts.submitRequest(sec.session, { personId: cand.personId, reason: 'خادم' });
  await c.accounts.executeRequest(gm, req.id, { username: 'servant-one', temporaryPassword: TEMP });
  const s = await c.auth.login('servant-one', TEMP);
  await c.auth.changeOwnPassword(s, TEMP, 'servant-final-pass-9');
  const s2 = await c.auth.login('servant-one', 'servant-final-pass-9');
  const account = (await c.repos.accounts.getByUsername('servant-one'))!;
  for (let i = 0; i < 5; i++) await assert.rejects(c.auth.login('servant-one', 'wrong-password-x'), AuthenticationError); // قفل
  await assert.rejects(c.accounts.resetPassword(sec.session, account.id, 'another-temp-pass-1'), PermissionError);
  await assert.rejects(c.accounts.resetPassword(gm, account.id, 'short'), ValidationError);
  await c.accounts.resetPassword(gm, account.id, 'another-temp-pass-1');
  assert.equal(c.auth.isSessionActive(s2), false); // الجلسات القديمة أُنهيت
  const fresh = (await c.repos.accounts.getById(account.id))!;
  assert.equal(fresh.mustChangePassword, true);
  assert.equal(fresh.lockedUntil, null);
  await assert.rejects(c.auth.login('servant-one', 'servant-final-pass-9'), AuthenticationError);
  const s3 = await c.auth.login('servant-one', 'another-temp-pass-1');
  await assert.rejects(c.persons.searchPersons(s3), PasswordChangeRequiredError);
  assert.ok(!JSON.stringify(await c.audit.list()).includes('another-temp-pass-1'));
  await assert.rejects(c.accounts.resetPassword(gm, (await c.repos.accounts.getByUsername('gm-one'))!.id, 'self-reset-pass-1'), PermissionError); // لا لنفسه
});

test('المدير العام ينشئ حسابًا مؤقتًا لشخص (للأدوار الإدارية) ولا يكرره', async () => {
  const { c, gm, outside } = await world();
  await assert.rejects(c.accounts.createAccount(gm, { personId: outside.personId, username: 'ab', temporaryPassword: TEMP }), ValidationError);
  const a = await c.accounts.createAccount(gm, { personId: outside.personId, username: 'admin-two', temporaryPassword: TEMP });
  assert.equal(a.mustChangePassword, true);
  await assert.rejects(c.accounts.createAccount(gm, { personId: outside.personId, username: 'admin-three', temporaryPassword: TEMP }), ConflictError);
  await assert.rejects(c.accounts.createAccount(gm, { personId: 'nope', username: 'admin-four', temporaryPassword: TEMP }), NotFoundError);
  const sec = await c.seedAccount({ username: 'sec9', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  await assert.rejects(c.accounts.createAccount(sec.session, { personId: outside.personId, username: 'admin-five', temporaryPassword: TEMP }), PermissionError);
});

test('عرض الحسابات للمدير العام فقط وبلا بيانات اعتماد', async () => {
  const { c, gm, sec } = await world();
  const list = await c.accounts.listAccounts(gm);
  assert.ok(list.some((a) => a.username === 'gm-one') && list.some((a) => a.username === 'sec1'));
  assert.ok(!JSON.stringify(list).match(/hash|salt|iterations/i));
  await assert.rejects(c.accounts.listAccounts(sec.session), PermissionError);
});

test('سير طلب حساب خادم الشمامسة: المدير يطلب لخدمته فقط، والمدير العام ينفّذ، ولا صلاحيات إضافية', async () => {
  const { c, gm } = await world();
  const DS = 'deacons-school';
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  const dep = await c.seedAccount({ username: 'dep1', roleCode: R.DEACONS_SCHOOL_DEPUTY, serviceCode: DS });
  const cand = await c.seedPerson('مرشح لخدمة الشمامسة', { serviceCode: DS });
  const ssPerson = await c.seedPerson('شخص من مدارس الأحد', { serviceCode: SS });
  // المرشحون: أسماء خدمته فقط بلا بيانات اتصال
  assert.deepEqual(await c.accounts.listRequestCandidates(mgr.session), [{ id: cand.personId, fullName: 'مرشح لخدمة الشمامسة' }]);
  await assert.rejects(c.accounts.listRequestCandidates(dep.session), PermissionError); // النائب لا يقدّم
  await assert.rejects(c.accounts.submitRequest(mgr.session, { personId: ssPerson.personId, reason: 'سبب كافٍ' }), NotFoundError); // خارج خدمته
  await assert.rejects(c.accounts.submitRequest(mgr.session, { personId: cand.personId, roleCode: R.DEACONS_SCHOOL_DEPUTY, reason: 'سبب كافٍ' }), ValidationError); // الخادم فقط
  await assert.rejects(c.accounts.submitRequest(dep.session, { personId: cand.personId, reason: 'سبب كافٍ' }), PermissionError);
  const req = await c.accounts.submitRequest(mgr.session, { personId: cand.personId, reason: 'خادم جديد' });
  assert.equal(req.roleCode, R.DEACONS_SCHOOL_SERVANT);
  assert.equal((await c.accounts.listRequests(mgr.session)).length, 1);
  await assert.rejects(c.accounts.executeRequest(mgr.session, req.id, { username: 'ds-servant', temporaryPassword: TEMP }), PermissionError); // لا تنفيذ
  await assert.rejects(c.accounts.rejectRequest(mgr.session, req.id, 'سبب'), PermissionError);
  await c.accounts.executeRequest(gm, req.id, { username: 'ds-servant', temporaryPassword: TEMP });
  const s = await c.auth.login('ds-servant', TEMP);
  await c.auth.changeOwnPassword(s, TEMP, 'servant-final-pass-9');
  assert.deepEqual(await c.persons.searchPersons(s), []); // نطاقه فصوله المسندة فقط (لا فصل بعد)
  await assert.rejects(c.persons.createPerson(s, { fullName: 'اسم' }), PermissionError);
  // أمين مدارس الأحد لا يرى طلبات الشمامسة
  const sec = await c.seedAccount({ username: 'sec2', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  assert.equal((await c.accounts.listRequests(sec.session)).length, 0);
});
