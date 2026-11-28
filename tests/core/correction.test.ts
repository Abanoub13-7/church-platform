import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const SS = 'sunday-school';
const DS = 'deacons-school';
const R = createIdentityContainer().ROLE_CODES;

async function world() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  const sv = await c.seedAccount({ username: 'sv1', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  const p = await c.seedPerson('مينا جرجس خطأ إملائي', { serviceCode: SS, email: 'old@example.org' });
  const other = await c.seedPerson('شخص خارج النطاق', { serviceCode: DS });
  return { c, gm, sec, sv, p, other };
}

test('تقديم الطلب لا يغيّر السجل الأصلي ويحفظ القيمة القديمة والمقترحة والسبب', async () => {
  const { c, sec, p } = await world();
  const r = await c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'مينا جرجس صحيح', reason: 'خطأ إملائي في الاسم' });
  assert.equal(r.status, 'pending');
  assert.equal(r.oldValue, 'مينا جرجس خطأ إملائي');
  assert.equal(r.proposedValue, 'مينا جرجس صحيح');
  assert.equal(r.requestedBy, sec.accountId);
  assert.equal((await c.repos.persons.getById(p.personId))!.fullName, 'مينا جرجس خطأ إملائي');
  await assert.rejects(c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم آخر', reason: 'مكرر' }), ConflictError);
});

test('المدير العام يعتمد: يُطبَّق التصحيح ويُدقَّق مقدم الطلب والمراجع والقرار والتاريخ وقبل/بعد', async () => {
  const { c, gm, sec, p } = await world();
  const r = await c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'مينا جرجس صحيح', reason: 'خطأ إملائي' });
  c.advance(1000);
  const done = await c.corrections.approve(gm, r.id);
  assert.equal(done.status, 'approved');
  assert.equal((await c.repos.persons.getById(p.personId))!.fullName, 'مينا جرجس صحيح');
  const events = await c.audit.list({ entityId: r.id });
  const approve = events.find((e) => e.action === 'approve')!;
  assert.equal(approve.actorLabel, 'gm-one');
  assert.equal((approve.before as { status: string }).status, 'pending');
  assert.equal((approve.after as { requestedBy: string; decidedBy: string; decidedAt: string }).requestedBy, sec.accountId);
  assert.ok((approve.after as { decidedAt: string }).decidedAt);
  const personEv = (await c.audit.list({ entityId: p.personId, action: 'update' }))[0]!;
  assert.equal((personEv.before as { fullName: string }).fullName, 'مينا جرجس خطأ إملائي');
  assert.equal((personEv.after as { fullName: string }).fullName, 'مينا جرجس صحيح');
  await assert.rejects(c.corrections.approve(gm, r.id), ConflictError); // ليس معلّقًا
});

test('الرفض يتطلب سببًا ويحفظ السجل الأصلي دون تغيير', async () => {
  const { c, gm, sec, p } = await world();
  const r = await c.corrections.submit(sec.session, { personId: p.personId, field: 'email', proposedValue: 'new@example.org', reason: 'بريد جديد' });
  await assert.rejects(c.corrections.reject(gm, r.id, ''), ValidationError);
  const rej = await c.corrections.reject(gm, r.id, 'لم يتم التحقق من البريد');
  assert.equal(rej.status, 'rejected');
  assert.equal(rej.decisionReason, 'لم يتم التحقق من البريد');
  assert.equal((await c.repos.persons.getById(p.personId))!.email, 'old@example.org');
});

test('صلاحيات الاعتماد: الأمين والخادم لا يعتمدان المركزي؛ والخادم لا يقدّم', async () => {
  const { c, sec, sv, p } = await world();
  const r = await c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم مصحَّح', reason: 'سبب' });
  await assert.rejects(c.corrections.approve(sec.session, r.id), PermissionError);
  await assert.rejects(c.corrections.reject(sec.session, r.id, 'سبب'), PermissionError);
  await assert.rejects(c.corrections.submit(sv.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم', reason: 'سبب' }), PermissionError);
});

test('الأمين يقدّم لأشخاص خدمته فقط', async () => {
  const { c, sec, other } = await world();
  await assert.rejects(c.corrections.submit(sec.session, { personId: other.personId, field: 'fullName', proposedValue: 'اسم', reason: 'سبب' }), NotFoundError);
});

test('فصل المسؤوليات: لا يعتمد المستخدم (أو شخصه) طلبًا قدّمه', async () => {
  const { c, p } = await world();
  const both = await c.seedAccount({ username: 'both1', roleCode: R.CHURCH_GENERAL_MANAGER });
  const ss = await c.ensureService(SS);
  await c.repos.roleAssignments.add({ id: 'ra-both', personId: both.personId, serviceId: ss, roleCode: R.SUNDAY_SCHOOL_SECRETARY, scope: 'service', startAt: c.clock.nowIso(), endAt: null, status: 'active', createdAt: c.clock.nowIso(), createdBy: null });
  const r = await c.corrections.submit(both.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم مصحَّح', reason: 'سبب' });
  await assert.rejects(c.corrections.approve(both.session, r.id), PermissionError);
  await assert.rejects(c.corrections.reject(both.session, r.id, 'سبب'), PermissionError);
  assert.equal((await c.repos.corrections.getById(r.id))!.status, 'pending');
});

test('تغيّر القيمة قبل الاعتماد يمنع التطبيق الصامت', async () => {
  const { c, gm, sec, p } = await world();
  const r = await c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم مقترح', reason: 'سبب' });
  await c.persons.updatePerson(gm, p.personId, { fullName: 'اسم عُدِّل مباشرة' });
  await assert.rejects(c.corrections.approve(gm, r.id), ConflictError);
  assert.equal((await c.repos.persons.getById(p.personId))!.fullName, 'اسم عُدِّل مباشرة');
});

test('مدخلات غير صالحة: حقل غير قابل للتصحيح، مطابق للحالي، بريد خاطئ، بلا سبب', async () => {
  const { c, sec, p } = await world();
  await assert.rejects(c.corrections.submit(sec.session, { personId: p.personId, field: 'status' as never, proposedValue: 'x', reason: 'سبب' }), ValidationError);
  await assert.rejects(c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'مينا جرجس خطأ إملائي', reason: 'سبب' }), ValidationError);
  await assert.rejects(c.corrections.submit(sec.session, { personId: p.personId, field: 'email', proposedValue: 'not-an-email', reason: 'سبب' }), ValidationError);
  await assert.rejects(c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم', reason: '' }), ValidationError);
});

test('العرض: المدير العام الكل، الأمين طلبات خدمته فقط', async () => {
  const { c, gm, sec, p } = await world();
  await c.corrections.submit(sec.session, { personId: p.personId, field: 'fullName', proposedValue: 'اسم مقترح', reason: 'سبب' });
  assert.equal((await c.corrections.list(gm)).length, 1);
  assert.equal((await c.corrections.list(sec.session)).length, 1);
  const mgr = await c.seedAccount({ username: 'mgr1', roleCode: R.DEACONS_SCHOOL_MANAGER, serviceCode: DS });
  assert.equal((await c.corrections.list(mgr.session)).length, 0); // خدمة أخرى
});
