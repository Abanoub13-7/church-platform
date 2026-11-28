import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError, PasswordChangeRequiredError, PermissionError, SessionExpiredError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const SS = 'sunday-school';
const DS = 'deacons-school';
const R = createIdentityContainer().ROLE_CODES;

test('بلا جلسة: خطأ مصادقة', async () => {
  const c = createIdentityContainer();
  await assert.rejects(c.authorizer.authorize(null, 'account.manage'), AuthenticationError);
});

test('المدير العام: صلاحياته المركزية، والدور المستخدم يُرجَع للتدقيق', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const actor = await c.authorizer.authorize(gm.session, 'service.secretary.manage');
  assert.equal(actor.actorRole, 'CHURCH_GENERAL_MANAGER');
});

test('المدير العام لا يقرر إعادة فتح الاجتماع ولا يحوز صلاحيات الأمين', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  for (const p of ['sundaySchool.meeting.reopen.decide', 'sundaySchool.servedPerson.moveRemove.approve'] as const) {
    await assert.rejects(c.authorizer.authorize(gm.session, p, { serviceId: 'x' }), PermissionError);
  }
});

test('الأمين لا يرث المدير العام ويملك قراره ضمن خدمته فقط', async () => {
  const c = createIdentityContainer();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const ss = (await c.repos.services.getByCode(SS))!;
  const ok = await c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id });
  assert.equal(ok.actorRole, 'SUNDAY_SCHOOL_SECRETARY');
  for (const p of ['account.manage', 'sundaySchool.year.reopen.approve', 'service.secretary.manage', 'person.merge.approve'] as const) {
    await assert.rejects(c.authorizer.authorize(sec.session, p, { serviceId: ss.id }), PermissionError, p);
  }
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide'), PermissionError); // بلا نطاق
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: 'other-service' }), PermissionError);
});

test('خادم مدارس الأحد لا يملك قرار إعادة الفتح، ويطلبه فقط', async () => {
  const c = createIdentityContainer();
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  const ss = (await c.repos.services.getByCode(SS))!;
  await c.authorizer.authorize(sv.session, 'sundaySchool.meeting.reopen.request', { serviceId: ss.id });
  await assert.rejects(c.authorizer.authorize(sv.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id }), PermissionError);
});

test('النائب لا يرث المدير والمدير لا يُمنح الحضور بالوراثة', async () => {
  const c = createIdentityContainer();
  const dep = await c.seedAccount({ username: 'dep1', roleCode: R.DEACONS_SCHOOL_DEPUTY, serviceCode: DS });
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  const ds = (await c.repos.services.getByCode(DS))!;
  await c.authorizer.authorize(dep.session, 'deacons.attendance.manage', { serviceId: ds.id });
  for (const p of ['deacons.result.approve', 'deacons.year.manage', 'deacons.rollover.execute', 'deacons.archive.manage'] as const) {
    await assert.rejects(c.authorizer.authorize(dep.session, p, { serviceId: ds.id }), PermissionError, p);
  }
  await c.authorizer.authorize(mgr.session, 'deacons.result.approve', { serviceId: ds.id });
  await assert.rejects(c.authorizer.authorize(mgr.session, 'deacons.attendance.manage', { serviceId: ds.id }), PermissionError); // لم يُعتمد للمدير نصًا (N7)
});

test('أدوار مدرسة الشمامسة لا تعمل في مدارس الأحد والعكس', async () => {
  const c = createIdentityContainer();
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const ss = (await c.repos.services.getByCode(SS))!;
  await assert.rejects(c.authorizer.authorize(mgr.session, 'deacons.result.approve', { serviceId: ss.id }), PermissionError);
});

test('شخص بدورين: كل عملية بالدور المرتبط بها لا باتحاد عام', async () => {
  const c = createIdentityContainer();
  const both = await c.seedAccount({ username: 'both', roleCode: R.CHURCH_GENERAL_MANAGER });
  const ss = (await c.repos.services.getByCode(SS)) ?? null;
  const service = ss ?? { id: 'svc-ss' };
  if (!ss) await c.repos.services.add({ id: 'svc-ss', code: SS, name: 'x', status: 'active', createdAt: '', updatedAt: '' });
  const now = c.clock.nowIso();
  await c.repos.roleAssignments.add({ id: 'ra2', personId: both.personId, serviceId: service.id, roleCode: R.SUNDAY_SCHOOL_SECRETARY, scope: 'service', startAt: now, endAt: null, status: 'active', createdAt: now, createdBy: null });
  assert.equal((await c.authorizer.authorize(both.session, 'service.secretary.manage')).actorRole, 'CHURCH_GENERAL_MANAGER');
  assert.equal((await c.authorizer.authorize(both.session, 'sundaySchool.meeting.reopen.decide', { serviceId: service.id })).actorRole, 'SUNDAY_SCHOOL_SECRETARY');
  await assert.rejects(c.authorizer.authorize(both.session, 'sundaySchool.meeting.reopen.decide')); // دور الأمين يحتاج نطاق خدمة
});

test('إنهاء التكليف يسحب الصلاحية فورًا', async () => {
  const c = createIdentityContainer();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const ss = (await c.repos.services.getByCode(SS))!;
  await c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id });
  const a = (await c.repos.roleAssignments.getById(sec.assignmentId!))!;
  await c.repos.roleAssignments.update({ ...a, status: 'ended', endAt: c.clock.nowIso() });
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id }), PermissionError);
});

test('التكليف المؤجَّل لا يسري قبل موعده ويسري بعده', async () => {
  const c = createIdentityContainer();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS, startOffsetMs: 3_600_000 });
  const ss = (await c.repos.services.getByCode(SS))!;
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id }), PermissionError);
  c.advance(3_600_001);
  const fresh = { ...sec.session, sessionId: c.sessions.open(sec.accountId) }; // الجلسة الأولى انتهت بالخمول (N3)
  await c.authorizer.authorize(fresh, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id });
});

test('الحساب الموقوف والمستخدم بلا تكليف ممنوعان', async () => {
  const c = createIdentityContainer();
  const sus = await c.seedAccount({ username: 'sus1', roleCode: R.CHURCH_GENERAL_MANAGER, status: 'suspended' });
  const none = await c.seedAccount({ username: 'none1' });
  await assert.rejects(c.authorizer.authorize(sus.session, 'account.manage'), AuthenticationError); // الحساب الموقوف لا جلسة صالحة له
  await assert.rejects(c.authorizer.authorize(none.session, 'account.manage'), PermissionError);
});

test('كل رفض يُسجَّل access_denied بلا تسريب', async () => {
  const c = createIdentityContainer();
  const none = await c.seedAccount({ username: 'none1' });
  await assert.rejects(c.authorizer.authorize(none.session, 'account.manage'), PermissionError);
  const [ev] = await c.audit.list({ action: 'access_denied' });
  assert.equal(ev!.entityId, 'account.manage');
  assert.equal(ev!.actorLabel, 'none1');
});

test('person.* ممنوحة للمدير العام والأمين فقط (N7)، لا للخادم ولا للنائب ولا لمدير الشمامسة', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  const dsv = await c.seedAccount({ username: 'dsv1', roleCode: R.DEACONS_SCHOOL_SERVANT, serviceCode: DS });
  const dep = await c.seedAccount({ username: 'dep1', roleCode: R.DEACONS_SCHOOL_DEPUTY, serviceCode: DS });
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  const ss = (await c.repos.services.getByCode(SS))!;
  const ds = (await c.repos.services.getByCode(DS))!;
  for (const p of ['person.create', 'person.update', 'person.view', 'person.contacts.view'] as const) {
    await c.authorizer.authorize(gm.session, p);
    await c.authorizer.authorize(sec.session, p, { serviceId: ss.id });
    await assert.rejects(c.authorizer.authorize(sv.session, p, { serviceId: ss.id }), PermissionError, `servant ${p}`);
    await assert.rejects(c.authorizer.authorize(dsv.session, p, { serviceId: ds.id }), PermissionError, `deacons servant ${p}`);
    await assert.rejects(c.authorizer.authorize(dep.session, p, { serviceId: ds.id }), PermissionError, `deputy ${p}`);
    await assert.rejects(c.authorizer.authorize(mgr.session, p, { serviceId: ds.id }), PermissionError, `deacons manager ${p}`);
  }
  // الخادم يملك صلاحيات المخدومين المقيَّدة فقط
  await c.authorizer.authorize(sv.session, 'person.viewAssigned', { serviceId: ss.id });
  await c.authorizer.authorize(dsv.session, 'person.viewAssigned', { serviceId: ds.id });
  await assert.rejects(c.authorizer.authorize(gm.session, 'person.viewAssigned'), PermissionError);
});

test('N16: مدير الشمامسة يعادل الأمين في اعتماد التصحيح/النقل فقط ولا وراثة بين الدورين', async () => {
  const c = createIdentityContainer();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  const ss = (await c.repos.services.getByCode(SS))!;
  const ds = (await c.repos.services.getByCode(DS))!;
  for (const p of ['correction.submit', 'correction.approve.service'] as const) {
    await c.authorizer.authorize(sec.session, p, { serviceId: ss.id });
    await c.authorizer.authorize(mgr.session, p, { serviceId: ds.id });
  }
  await c.authorizer.authorize(mgr.session, 'deacons.transfer.approve', { serviceId: ds.id });
  // لا وراثة: الأمين لا يملك صلاحيات المدير، والمدير لا يملك صلاحيات الأمين الأخرى
  await assert.rejects(c.authorizer.authorize(sec.session, 'deacons.result.approve', { serviceId: ss.id }), PermissionError);
  await assert.rejects(c.authorizer.authorize(mgr.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ds.id }), PermissionError);
  await c.authorizer.authorize(mgr.session, 'account.servantRequest.submit', { serviceId: ds.id }); // يدير خدّام خدمته (طلب فقط)
  await assert.rejects(c.authorizer.authorize(mgr.session, 'account.servantRequest.submit', { serviceId: ss.id }), PermissionError); // لا خدمة غيره
  await assert.rejects(c.authorizer.authorize(mgr.session, 'account.manage', { serviceId: ds.id }), PermissionError); // لا تنفيذ
  await assert.rejects(c.authorizer.authorize(mgr.session, 'person.update', { serviceId: ds.id }), PermissionError);
  // المدير العام لا يحوز الاعتماد الخدمي ولا التوسعات غير المعتمدة
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  for (const p of ['correction.approve.service', 'deacons.attendance.manage', 'deacons.servant.manage'] as const) {
    await assert.rejects(c.authorizer.authorize(gm.session, p, { serviceId: ds.id }), PermissionError, p);
  }
});

test('N3: الجلسة تنتهي بعد 30 دقيقة خمول داخل Authorizer نفسه، والنشاط يمدّدها', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const MIN = 60_000;
  c.advance(29 * MIN);
  await c.authorizer.authorize(gm.session, 'account.manage'); // نشاط ← يمدّد
  c.advance(29 * MIN);
  await c.authorizer.authorize(gm.session, 'account.manage'); // ما زالت سارية (29 دقيقة من آخر نشاط)
  c.advance(30 * MIN);
  await assert.rejects(c.authorizer.authorize(gm.session, 'account.manage'), SessionExpiredError);
  // لا إحياء بعد الانتهاء حتى لو انقضى الوقت المسموح من جديد أو حُدّث من الواجهة
  await assert.rejects(c.authorizer.authorize(gm.session, 'account.manage'), AuthenticationError);
  assert.throws(() => c.auth.touch(gm.session));
  const closed = await c.audit.list({ action: 'close', entityType: 'session' });
  assert.equal(closed.length, 1);
});

test('N3: التلاعب بكائن الجلسة لا يتجاوز المهلة ولا ينتحل حسابًا آخر', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const other = await c.seedAccount({ username: 'other1' });
  // انتحال: معرّف جلسة حساب آخر مع حساب المدير
  await assert.rejects(c.authorizer.authorize({ ...other.session, accountId: gm.accountId, personId: gm.personId }, 'account.manage'), AuthenticationError);
  // تزوير sessionId
  await assert.rejects(c.authorizer.authorize({ ...gm.session, sessionId: 'forged' }, 'account.manage'), AuthenticationError);
  // تعديل startedAt/النشاط في كائن الواجهة بلا أثر: السجل هو المرجع
  c.advance(31 * 60_000);
  await assert.rejects(c.authorizer.authorize({ ...gm.session, startedAt: c.clock.nowIso() }, 'account.manage'), SessionExpiredError);
});

test('تسجيل الخروج ينهي الجلسة فعليًا في السجل', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  await c.auth.logout(gm.session);
  await assert.rejects(c.authorizer.authorize(gm.session, 'account.manage'), AuthenticationError);
});

test('N2: كلمة مرور مؤقتة تحجب كل العمليات حتى التغيير', async () => {
  const c = createIdentityContainer();
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER, mustChangePassword: true, password: 'temporary-pass-1' });
  await assert.rejects(c.authorizer.authorize(gm.session, 'account.manage'), PasswordChangeRequiredError);
  await c.auth.changeOwnPassword(gm.session, 'temporary-pass-1', 'brand-new-pass-1');
  await c.authorizer.authorize(gm.session, 'account.manage');
});

test('Authorizer يتحقق من تطابق خدمة التكليف مع خدمة الدور في كل تفويض', async () => {
  const c = createIdentityContainer();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const ssId = (await c.repos.services.getByCode(SS))!.id;
  const dsId = await c.ensureService(DS);
  await c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ssId });
  // تلف/تلاعب: تكليف دور أمين مدارس الأحد مربوط بخدمة الشمامسة
  const a = (await c.repos.roleAssignments.getById(sec.assignmentId!))!;
  await c.repos.roleAssignments.update({ ...a, serviceId: dsId });
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: dsId }), PermissionError);
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ssId }), PermissionError);
  // دور مركزي مربوط بخدمة ← مرفوض، ودور خدمي بلا خدمة ← مرفوض
  const gm = await c.seedAccount({ username: 'gm1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const ga = (await c.repos.roleAssignments.getById(gm.assignmentId!))!;
  await c.repos.roleAssignments.update({ ...ga, serviceId: ssId });
  await assert.rejects(c.authorizer.authorize(gm.session, 'account.manage'), PermissionError);
  await c.repos.roleAssignments.update({ ...a, serviceId: null });
  await assert.rejects(c.authorizer.authorize(sec.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ssId }), PermissionError);
});
