import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { DeaconStructureService } from '../../src/modules/deacons/application/deaconStructureService.ts';
import { DeaconRegistryService } from '../../src/modules/deacons/application/deaconRegistryService.ts';
import { DeaconCodeService } from '../../src/modules/deacons/application/deaconCodeService.ts';
import { createInMemoryDeaconsRepositories } from '../../src/infrastructure/memory/inMemoryDeacons.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

async function setup() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const repos = createInMemoryDeaconsRepositories(c.db);
  const structure = new DeaconStructureService(c.deps, repos, c.authorizer);
  const registry = new DeaconRegistryService(c.deps, repos, c.authorizer);
  const codes = new DeaconCodeService(c.deps, repos, c.authorizer);
  const mgr = await c.seedAccount({ username: 'dm1', roleCode: 'DEACONS_SCHOOL_MANAGER', serviceCode: 'deacons-school' });
  const dep = await c.seedAccount({ username: 'dd1', roleCode: 'DEACONS_SCHOOL_DEPUTY', serviceCode: 'deacons-school' });
  const srv = await c.seedAccount({ username: 'ds1', roleCode: 'DEACONS_SCHOOL_SERVANT', serviceCode: 'deacons-school' });
  const levels = await structure.ensureLevels(mgr.session);
  const cls1 = await structure.createClass(mgr.session, { levelId: levels[0]!.id, name: 'أ' });
  const cls2 = await structure.createClass(mgr.session, { levelId: levels[1]!.id, name: 'ب' });
  const year = await structure.createYear(mgr.session, { label: '2026/2027', startDate: '2026-09-01', minPresent: 2, minScore: 50 });
  await structure.activateYear(mgr.session, year.id);
  return { c, gm, structure, registry, codes, mgr, dep, srv, levels, cls1, cls2, year };
}

test('مستويان ثابتان بأسماء قابلة للتعديل؛ الفصل يوقف بسبب إلزامي', async () => {
  const t = await setup();
  assert.equal(t.levels.length, 2);
  await t.structure.renameLevel(t.mgr.session, t.levels[0]!.id, 'اسم جديد');
  assert.equal((await t.structure.listLevels(t.mgr.session))[0]!.name, 'اسم جديد');
  await assert.rejects(t.structure.setClassStatus(t.mgr.session, t.cls1.id, 'suspended'), ValidationError);
  await t.structure.setClassStatus(t.mgr.session, t.cls1.id, 'suspended', 'لا خادم');
  await assert.rejects(t.structure.renameLevel(t.srv.session, t.levels[0]!.id, 'x'), PermissionError);
});

test('الحضور للنائب وحده؛ المدير والخادم مرفوضان؛ الدرجة والاعتماد والإغلاق والترحيل', async () => {
  const t = await setup();
  const d1 = await t.registry.addDeacon(t.mgr.session, { fullName: 'شماس ناجح', classId: t.cls1.id, yearId: t.year.id });
  const d2 = await t.registry.addDeacon(t.mgr.session, { fullName: 'شماس راسب', classId: t.cls1.id, yearId: t.year.id });
  for (const date of ['2026-10-02', '2026-10-09']) {
    await t.registry.markAttendance(t.dep.session, { classId: t.cls1.id, yearId: t.year.id, date, personId: d1.personId, state: 'present' });
    await t.registry.markAttendance(t.dep.session, { classId: t.cls1.id, yearId: t.year.id, date, personId: d2.personId, state: 'absent' });
  }
  await assert.rejects(t.registry.markAttendance(t.mgr.session, { classId: t.cls1.id, yearId: t.year.id, date: '2026-10-16', personId: d1.personId, state: 'present' }), PermissionError);
  await assert.rejects(t.registry.markAttendance(t.srv.session, { classId: t.cls1.id, yearId: t.year.id, date: '2026-10-16', personId: d1.personId, state: 'present' }), PermissionError);
  // اعتماد بلا درجات يُرفض
  await assert.rejects(t.registry.approveYearResults(t.mgr.session, t.year.id), ValidationError);
  await t.registry.recordScore(t.mgr.session, d1.id, 80);
  await t.registry.recordScore(t.mgr.session, d2.id, 90); // درجة عالية لكن حضور ناقص → راسب
  await assert.rejects(t.registry.recordScore(t.mgr.session, d1.id, 101), ValidationError);
  assert.deepEqual(await t.registry.approveYearResults(t.mgr.session, t.year.id), { approved: 2, passed: 1, failed: 1 });
  await assert.rejects(t.registry.recordScore(t.mgr.session, d1.id, 70), ValidationError); // معتمد
  const report = await t.registry.yearReport(t.gm, t.year.id); // المدير العام اطلاع
  assert.deepEqual([report.totals.present, report.totals.absent, report.totals.passed, report.totals.failed], [2, 2, 1, 1]);
  await t.structure.closeYear(t.mgr.session, t.year.id);
  await assert.rejects(t.registry.markAttendance(t.dep.session, { classId: t.cls1.id, yearId: t.year.id, date: '2026-10-23', personId: d1.personId, state: 'present' }), ValidationError);
  // ترحيل: الناجح للمستوى الثاني، الراسب يعيد
  const next = await t.structure.createYear(t.mgr.session, { label: '2027/2028', startDate: '2027-09-01', minPresent: 1, minScore: 50 });
  await assert.rejects(t.registry.rollover(t.mgr.session, { fromYearId: t.year.id, toYearId: next.id, classMap: { [t.cls1.id]: { passedTo: t.cls1.id, failedTo: t.cls1.id } } }), ValidationError); // مستوى خاطئ للناجح
  const res = await t.registry.rollover(t.mgr.session, { fromYearId: t.year.id, toYearId: next.id, classMap: { [t.cls1.id]: { passedTo: t.cls2.id, failedTo: t.cls1.id } } });
  assert.deepEqual(res, { moved: 2, graduated: 0, repeated: 1 });
  await assert.rejects(t.registry.rollover(t.mgr.session, { fromYearId: t.year.id, toYearId: next.id, classMap: {} }), ValidationError); // لا شيء قابل للترحيل
  // أرشفة نهائية
  await t.structure.archiveYear(t.mgr.session, t.year.id);
  await assert.rejects(t.structure.activateYear(t.mgr.session, t.year.id), ValidationError);
});

test('الإغلاق يتطلب اعتماد النتائج؛ المدير العام بلا كتابة', async () => {
  const t = await setup();
  await t.registry.addDeacon(t.mgr.session, { fullName: 'شماس', classId: t.cls1.id, yearId: t.year.id });
  await assert.rejects(t.structure.closeYear(t.mgr.session, t.year.id), ValidationError);
  await assert.rejects(t.structure.createClass(t.gm, { levelId: t.levels[0]!.id, name: 'ج' }), PermissionError);
  await assert.rejects(t.registry.addDeacon(t.gm, { fullName: 'x', classId: t.cls1.id, yearId: t.year.id }), PermissionError);
});

test('كود الشماس: دخول صحيح يرى بياناته، 5 أخطاء تقفل الدخول، والنتيجة تظهر بعد الاعتماد فقط', async () => {
  const t = await setup();
  const d = await t.registry.addDeacon(t.mgr.session, { fullName: 'شماس الكود', classId: t.cls1.id, yearId: t.year.id });
  await assert.rejects(t.codes.issueCode(t.dep.session, d.personId), PermissionError);
  const { code, qrToken } = await t.codes.issueCode(t.mgr.session, d.personId);
  assert.match(code, /^\d{8}$/);
  const view = await t.codes.lookup(code);
  assert.equal(view.fullName, 'شماس الكود');
  assert.equal(view.result, null);
  assert.equal((await t.codes.lookup(qrToken)).fullName, 'شماس الكود');
  // كود جديد يلغي القديم
  const second = await t.codes.issueCode(t.mgr.session, d.personId);
  await assert.rejects(t.codes.lookup(code), PermissionError);
  for (let i = 0; i < 4; i += 1) await assert.rejects(t.codes.lookup('00000000'), PermissionError);
  await assert.rejects(t.codes.lookup(second.code), PermissionError); // مقفول الآن حتى مع الكود الصحيح (الخطأ الخامس سبق)
  t.c.advance(16 * 60_000);
  assert.equal((await t.codes.lookup(second.code)).fullName, 'شماس الكود');
});
