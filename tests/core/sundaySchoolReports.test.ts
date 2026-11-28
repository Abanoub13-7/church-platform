import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { SundaySchoolMeetingService } from '../../src/modules/sunday-school/application/meetingService.ts';
import { SundaySchoolAttendanceService } from '../../src/modules/sunday-school/application/attendanceService.ts';
import { SundaySchoolStructureService } from '../../src/modules/sunday-school/application/structureService.ts';
import { SundaySchoolYearService } from '../../src/modules/sunday-school/application/academicYearService.ts';
import { SundaySchoolEnrollmentService } from '../../src/modules/sunday-school/application/enrollmentService.ts';
import { SundaySchoolReportService } from '../../src/modules/sunday-school/application/reportService.ts';
import { SundaySchoolFollowUpService } from '../../src/modules/sunday-school/application/followupService.ts';
import { createInMemorySundaySchoolRepositories } from '../../src/infrastructure/memory/inMemorySundaySchool.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

async function setup() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const ss = createInMemorySundaySchoolRepositories(c.db);
  const structure = new SundaySchoolStructureService(c.deps, ss, c.authorizer);
  const years = new SundaySchoolYearService(c.deps, ss, c.authorizer);
  const enrollment = new SundaySchoolEnrollmentService(c.deps, ss, c.authorizer);
  const meetings = new SundaySchoolMeetingService(c.deps, ss, c.authorizer);
  const attendance = new SundaySchoolAttendanceService(c.deps, ss, c.authorizer);
  const reports = new SundaySchoolReportService(c.deps, ss, c.authorizer);
  const followUps = new SundaySchoolFollowUpService(c.deps, ss, c.authorizer);
  const secretary = await c.seedAccount({ username: 'sec1', roleCode: 'SUNDAY_SCHOOL_SECRETARY', serviceCode: 'sunday-school' });
  const servant = await c.seedAccount({ username: 'srv1', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  const servantB = await c.seedAccount({ username: 'srv2', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  await structure.ensureSeeded(gm);
  const stages = await structure.listStages(gm);
  const primary = stages.find((s) => s.isPrimary)!;
  const clsA = await structure.createClass(secretary.session, { stageId: primary.id, division: 'grades-1-2', name: 'أ' });
  const clsB = await structure.createClass(secretary.session, { stageId: primary.id, division: 'grades-1-2', name: 'ب' });
  const year = await years.createYear(secretary.session, { label: '2026/2027', startDate: '2026-09-01' });
  await years.activateYear(secretary.session, year.id);
  await enrollment.assignServantToClass(secretary.session, { personId: servant.personId, classId: clsA.id });
  await enrollment.assignServantToClass(secretary.session, { personId: servantB.personId, classId: clsB.id });
  const child1 = await c.seedPerson('طفل أول');
  const child2 = await c.seedPerson('طفل ثانٍ');
  await enrollment.enrollServedPerson(secretary.session, { personId: child1.personId, classId: clsA.id, yearId: year.id });
  await enrollment.enrollServedPerson(secretary.session, { personId: child2.personId, classId: clsA.id, yearId: year.id });
  return { c, gm, ss, structure, years, enrollment, meetings, attendance, reports, followUps, secretary, servant, servantB, stages, clsA, clsB, year, child1, child2 };
}

async function completedMeetingWithAttendance(x: Awaited<ReturnType<typeof setup>>, date: string) {
  const m = await x.meetings.createManualMeeting(x.secretary.session, { classId: x.clsA.id, date });
  await x.attendance.markAttendance(x.servant.session, { meetingId: m.id, personId: x.child1.personId, state: 'absent' });
  await x.attendance.markAttendance(x.servant.session, { meetingId: m.id, personId: x.child2.personId, state: 'present' });
  await x.meetings.completeMeeting(x.servant.session, m.id);
  return m;
}

test('تقرير الفصل: أعداد خام لكل اجتماع وإجماليات، بلا نسب', async () => {
  const x = await setup();
  await completedMeetingWithAttendance(x, '2026-12-04');
  const m2 = await x.meetings.createManualMeeting(x.secretary.session, { classId: x.clsA.id, date: '2026-12-11' });
  await x.attendance.markAttendance(x.servant.session, { meetingId: m2.id, personId: x.child1.personId, state: 'apologized' });
  const r = await x.reports.classReport(x.servant.session, { classId: x.clsA.id });
  assert.equal(r.meetings.length, 2);
  assert.deepEqual(r.totals, { present: 1, absent: 1, apologized: 1, meetingsCompleted: 1, meetingsDraft: 1 });
  const ranged = await x.reports.classReport(x.servant.session, { classId: x.clsA.id, from: '2026-12-05' });
  assert.equal(ranged.meetings.length, 1);
  assert.deepEqual(ranged.totals, { present: 0, absent: 0, apologized: 1, meetingsCompleted: 0, meetingsDraft: 1 });
});

test('تقرير الخدمة: تجميع بالمرحلة والفصل، للأمين والمدير العام فقط', async () => {
  const x = await setup();
  await completedMeetingWithAttendance(x, '2026-12-04');
  const serviceId = x.clsA.serviceId;
  const bySecretary = await x.reports.serviceReport(x.secretary.session, { serviceId });
  assert.deepEqual(bySecretary.totals, { present: 1, absent: 1, apologized: 0, meetingsCompleted: 1, meetingsDraft: 0 });
  const stage = bySecretary.stages.find((s) => s.stageId === x.clsA.stageId)!;
  assert.equal(stage.classes.length, 2);
  assert.deepEqual(stage.classes.find((cl) => cl.classId === x.clsA.id)!.totals.present, 1);
  const byGm = await x.reports.serviceReport(x.gm, { serviceId });
  assert.deepEqual(byGm.totals, bySecretary.totals);
  await assert.rejects(x.reports.serviceReport(x.servant.session, { serviceId }), PermissionError);
  // تقرير الفصل: الخادم لفصله فقط
  await assert.rejects(x.reports.classReport(x.servant.session, { classId: x.clsB.id }), PermissionError);
  await x.reports.classReport(x.servantB.session, { classId: x.clsB.id });
});

test('الافتقاد: الغائب يظهر حتى افتقاد لا يسبق آخر غياب؛ المعتذر لا يظهر', async () => {
  const x = await setup();
  await completedMeetingWithAttendance(x, '2026-12-04');
  let pending = await x.followUps.pendingFollowUps(x.servant.session, x.clsA.id);
  assert.deepEqual(pending, [{ personId: x.child1.personId, lastAbsenceDate: '2026-12-04', absenceCount: 1 }]);
  // افتقاد بتاريخ يسبق آخر غياب لا يُخرجه
  await x.followUps.recordFollowUp(x.servant.session, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-03', type: 'call' });
  pending = await x.followUps.pendingFollowUps(x.servant.session, x.clsA.id);
  assert.equal(pending.length, 1);
  // افتقاد بتاريخ آخر غياب أو بعده يُخرجه
  await x.followUps.recordFollowUp(x.servant.session, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-05', type: 'visit', note: 'مريض' });
  pending = await x.followUps.pendingFollowUps(x.servant.session, x.clsA.id);
  assert.equal(pending.length, 0);
  // غياب جديد يعيده بعدد تراكمي
  await completedMeetingWithAttendance(x, '2026-12-11');
  pending = await x.followUps.pendingFollowUps(x.secretary.session, x.clsA.id);
  assert.deepEqual(pending, [{ personId: x.child1.personId, lastAbsenceDate: '2026-12-11', absenceCount: 2 }]);
  const history = await x.followUps.listFollowUps(x.gm, x.clsA.id);
  assert.equal(history.length, 2);
  assert.equal(history[0]!.type, 'visit');
});

test('الافتقاد: الصلاحيات والتحقق — الخادم لفصله فقط، والمدير العام اطلاع بلا تسجيل', async () => {
  const x = await setup();
  await completedMeetingWithAttendance(x, '2026-12-04');
  // خادم فصل آخر لا يسجّل ولا يطّلع على قائمة فصل غيره
  await assert.rejects(x.followUps.pendingFollowUps(x.servantB.session, x.clsA.id), PermissionError);
  await assert.rejects(x.followUps.recordFollowUp(x.servantB.session, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-05', type: 'call' }), PermissionError);
  // المدير العام يطّلع ولا يسجّل
  await x.followUps.pendingFollowUps(x.gm, x.clsA.id);
  await assert.rejects(x.followUps.recordFollowUp(x.gm, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-05', type: 'call' }), PermissionError);
  // الأمين يسجّل لأي فصل في خدمته
  await x.followUps.recordFollowUp(x.secretary.session, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-05', type: 'message' });
  // مدخلات غير صالحة
  await assert.rejects(x.followUps.recordFollowUp(x.servant.session, { classId: x.clsA.id, personId: x.child1.personId, date: '05-12-2026', type: 'call' }), ValidationError);
  await assert.rejects(x.followUps.recordFollowUp(x.servant.session, { classId: x.clsA.id, personId: x.child1.personId, date: '2026-12-06', type: 'other' as never }), ValidationError);
});
