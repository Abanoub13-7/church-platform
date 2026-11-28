import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

async function setup() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const ss = (await c.repos.services.getByCode('sunday-school'))!;
  const ds = (await c.repos.services.getByCode('deacons-school'))!;
  const cand = await c.seedAccount({ username: 'cand1' });
  return { c, gm, ss, ds, cand };
}

test('المدير العام يكلّف أمين مدارس الأحد، فيملك الأمين قراره ضمن خدمته', async () => {
  const { c, gm, ss, cand } = await setup();
  const a = await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id, reason: 'تكليف تجريبي' });
  assert.equal(a.roleCode, 'SUNDAY_SCHOOL_SECRETARY');
  assert.equal(a.status, 'active');
  const actor = await c.authorizer.authorize(cand.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id });
  assert.equal(actor.actorRole, 'SUNDAY_SCHOOL_SECRETARY');
  const ev = (await c.audit.list({ entityId: a.id }))[0]!;
  assert.equal(ev.action, 'assignment_change');
  assert.equal(ev.actorRole, 'CHURCH_GENERAL_MANAGER');
});

test('غير المدير العام لا يعيّن (الأمين نفسه)', async () => {
  const { c, gm, ss, cand } = await setup();
  await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id });
  const other = await c.seedAccount({ username: 'other1' });
  await assert.rejects(c.roleAssignments.assignServiceSecretary(cand.session, { personId: other.personId, serviceId: ss.id }), PermissionError);
});

test('تكليف مكرر مرفوض، وخدمة غير مطابقة للدور مرفوضة', async () => {
  const { c, gm, ss, ds, cand } = await setup();
  await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id });
  await assert.rejects(c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id }), ConflictError);
  await assert.rejects(c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ds.id }), ValidationError);
});

test('شخص غير نشط أو غير موجود لا يُكلَّف', async () => {
  const { c, gm, ss, cand } = await setup();
  await c.repos.persons.update({ ...(await c.repos.persons.getById(cand.personId))!, status: 'inactive' });
  await assert.rejects(c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id }), ValidationError);
  await assert.rejects(c.roleAssignments.assignServiceSecretary(gm, { personId: 'nope', serviceId: ss.id }));
});

test('إنهاء التكليف يحفظ السجل ويسحب الصلاحية فورًا، ويُسمح بتكليف جديد بعده بسجل مستقل', async () => {
  const { c, gm, ss, cand } = await setup();
  const a = await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id });
  c.advance(1000);
  const ended = await c.roleAssignments.endAssignment(gm, a.id, 'انتهاء الخدمة');
  assert.equal(ended.status, 'ended');
  assert.ok(ended.endAt);
  assert.equal((await c.repos.roleAssignments.listByPerson(cand.personId)).length, 1);
  await assert.rejects(c.authorizer.authorize(cand.session, 'sundaySchool.meeting.reopen.decide', { serviceId: ss.id }), PermissionError);
  await assert.rejects(c.roleAssignments.endAssignment(gm, a.id), ConflictError);
  const again = await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id });
  assert.notEqual(again.id, a.id);
  assert.equal((await c.repos.roleAssignments.listByPerson(cand.personId)).length, 2);
});

test('لا يمكن إنهاء دور المدير العام عبر هذه الخدمة', async () => {
  const { c, gm } = await setup();
  const gmAssignment = (await c.repos.roleAssignments.listByPerson(gm.personId))[0]!;
  await assert.rejects(c.roleAssignments.endAssignment(gm, gmAssignment.id), ValidationError);
});

test('المدير العام يعيّن مدير الشمامسة ونائبه (N17 محسوم 2026-11-27)، والخدام يبقون عبر طلب الحساب فقط', async () => {
  const { c, gm, ds, cand } = await setup();
  for (const roleCode of ['DEACONS_SCHOOL_SERVANT', 'SUNDAY_SCHOOL_SERVANT']) {
    await assert.rejects(c.roleAssignments.assignServiceRole(gm, { personId: cand.personId, serviceId: ds.id, roleCode }), ValidationError, roleCode);
  }
  await c.roleAssignments.assignServiceRole(gm, { personId: cand.personId, serviceId: ds.id, roleCode: 'DEACONS_SCHOOL_MANAGER' });
  assert.equal((await c.repos.roleAssignments.listByPerson(cand.personId)).length, 1);
});

test('خيارات الواجهة وقائمة التكليفات: للمدير العام فقط، وتحوي القابل للتعيين فقط', async () => {
  const { c, gm, ss, cand } = await setup();
  const opts = await c.roleAssignments.getAssignableOptions(gm);
  assert.deepEqual(opts.roles.map((r) => r.code), ['SUNDAY_SCHOOL_SECRETARY', 'DEACONS_SCHOOL_MANAGER', 'DEACONS_SCHOOL_DEPUTY']);
  assert.equal(opts.services.length, 2);
  const a = await c.roleAssignments.assignServiceSecretary(gm, { personId: cand.personId, serviceId: ss.id, reason: 'تجريبي' });
  let rows = await c.roleAssignments.listAssignments(gm);
  assert.equal(rows.length, 1);
  assert.deepEqual({ status: rows[0]!.status, serviceName: rows[0]!.serviceName }, { status: 'active', serviceName: 'مدارس الأحد' });
  c.advance(1000);
  await c.roleAssignments.endAssignment(gm, a.id);
  rows = await c.roleAssignments.listAssignments(gm);
  assert.equal(rows[0]!.status, 'ended');
  await assert.rejects(c.roleAssignments.getAssignableOptions(cand.session), PermissionError);
  await assert.rejects(c.roleAssignments.listAssignments(cand.session), PermissionError);
});
