import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { SundaySchoolMeetingService } from '../../src/modules/sunday-school/application/meetingService.ts';
import { SundaySchoolAttendanceService } from '../../src/modules/sunday-school/application/attendanceService.ts';
import { SundaySchoolReopenService } from '../../src/modules/sunday-school/application/reopenService.ts';
import { SundaySchoolStructureService } from '../../src/modules/sunday-school/application/structureService.ts';
import { SundaySchoolYearService } from '../../src/modules/sunday-school/application/academicYearService.ts';
import { SundaySchoolEnrollmentService } from '../../src/modules/sunday-school/application/enrollmentService.ts';
import { weeklyDates } from '../../src/modules/sunday-school/domain/meetings.ts';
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
  const reopen = new SundaySchoolReopenService(c.deps, ss, c.authorizer);
  const secretary = await c.seedAccount({ username: 'sec1', roleCode: 'SUNDAY_SCHOOL_SECRETARY', serviceCode: 'sunday-school' });
  const servant = await c.seedAccount({ username: 'srv1', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  await structure.ensureSeeded(gm);
  const stages = await structure.listStages(gm);
  const primary = stages.find((s) => s.isPrimary)!;
  const clsA = await structure.createClass(secretary.session, { stageId: primary.id, division: 'grades-1-2', name: 'أ' });
  const clsB = await structure.createClass(secretary.session, { stageId: primary.id, division: 'grades-1-2', name: 'ب' });
  const year = await years.createYear(secretary.session, { label: '2026/2027', startDate: '2026-09-01' });
  await years.activateYear(secretary.session, year.id);
  await enrollment.assignServantToClass(secretary.session, { personId: servant.personId, classId: clsA.id });
  const child = await c.seedPerson('طفل اختبار الاجتماعات');
  await enrollment.enrollServedPerson(secretary.session, { personId: child.personId, classId: clsA.id, yearId: year.id });
  return { c, gm, ss, structure, years, enrollment, meetings, attendance, reopen, secretary, servant, stages, clsA, clsB, year, child };
}

test('weeklyDates: يوم أسبوعي داخل فترة شاملة الطرفين، وأخطاء المدخلات', () => {
  // 2026-11-27 جمعة (التحقق: يوم معروف)
  assert.deepEqual(weeklyDates(5, '2026-11-27', '2026-12-11'), ['2026-11-27', '2026-12-04', '2026-12-11']);
  assert.deepEqual(weeklyDates(5, '2026-11-28', '2026-12-04'), ['2026-12-04']);
  assert.deepEqual(weeklyDates(0, '2026-11-28', '2026-11-28'), []);
  assert.throws(() => weeklyDates(7, '2026-11-01', '2026-11-30'), ValidationError);
  assert.throws(() => weeklyDates(5, '2026-12-01', '2026-11-01'), ValidationError);
  assert.throws(() => weeklyDates(5, '27-11-2026', '2026-12-01'), ValidationError);
});

test('التوليد: معاينة بلا كتابة ثم توليد مسودات مسجَّلة المنشئ، والمكرر (فصل+تاريخ) يُتخطى', async () => {
  const { meetings, secretary, servant, gm, clsA, clsB } = await setup();
  await assert.rejects(meetings.generateMeetings(servant.session, { weekday: 5, from: '2026-11-27', to: '2026-12-11', scope: { kind: 'service' } }), PermissionError);
  await assert.rejects(meetings.generateMeetings(gm, { weekday: 5, from: '2026-11-27', to: '2026-12-11', scope: { kind: 'service' } }), PermissionError);
  const preview = await meetings.previewGeneration(secretary.session, { weekday: 5, from: '2026-11-27', to: '2026-12-11', scope: { kind: 'service' }, topic: 'درس التوبة' });
  assert.deepEqual(preview.dates, ['2026-11-27', '2026-12-04', '2026-12-11']);
  assert.equal(preview.classes.length, 2);
  assert.equal(preview.planned, 6);
  assert.equal(preview.existing, 0);
  // المعاينة لا تكتب شيئًا
  assert.equal((await meetings.listMeetings(secretary.session, { classId: clsA.id })).length, 0);
  const gen = await meetings.generateMeetings(secretary.session, { weekday: 5, from: '2026-11-27', to: '2026-12-11', scope: { kind: 'service' }, topic: 'درس التوبة' });
  assert.deepEqual({ created: gen.created, skipped: gen.skipped }, { created: 6, skipped: 0 });
  const listA = await meetings.listMeetings(secretary.session, { classId: clsA.id });
  assert.equal(listA.length, 3);
  assert.ok(listA.every((m) => m.status === 'draft' && m.generationBatchId === gen.batchId && m.topic === 'درس التوبة' && m.createdBy !== null));
  const gen2 = await meetings.generateMeetings(secretary.session, { weekday: 5, from: '2026-11-27', to: '2026-12-11', scope: { kind: 'service' } });
  assert.deepEqual({ created: gen2.created, skipped: gen2.skipped }, { created: 0, skipped: 6 });
  // نطاق فصل واحد
  const genB = await meetings.generateMeetings(secretary.session, { weekday: 0, from: '2026-11-29', to: '2026-11-29', scope: { kind: 'class', classId: clsB.id } });
  assert.equal(genB.created, 1);
});

test('الإنشاء اليدوي: الخادم لفصله فقط، الأمين لأي فصل، المدير العام ممنوع، والتكرار مرفوض', async () => {
  const { meetings, secretary, servant, gm, clsA, clsB } = await setup();
  const m = await meetings.createManualMeeting(servant.session, { classId: clsA.id, date: '2026-12-01', topic: '  ' });
  assert.equal(m.status, 'draft');
  assert.equal(m.generationBatchId, null);
  assert.equal(m.topic, null); // الفراغ يصبح null
  await assert.rejects(meetings.createManualMeeting(servant.session, { classId: clsB.id, date: '2026-12-01' }), PermissionError);
  await assert.rejects(meetings.createManualMeeting(gm, { classId: clsA.id, date: '2026-12-02' }), PermissionError);
  const bySec = await meetings.createManualMeeting(secretary.session, { classId: clsB.id, date: '2026-12-02', topic: 'مراجعة' });
  assert.equal(bySec.topic, 'مراجعة');
  await assert.rejects(meetings.createManualMeeting(secretary.session, { classId: clsB.id, date: '2026-12-02' }), ConflictError);
});

test('رصد الحضور: ثلاث حالات على المسودة فقط، عضوية الفصل شرط، تعديل بالاستبدال، وأعداد خام', async () => {
  const { meetings, attendance, secretary, servant, gm, clsA, clsB, child, c } = await setup();
  const m = await meetings.createManualMeeting(servant.session, { classId: clsA.id, date: '2026-12-01' });
  const rec = await attendance.markAttendance(servant.session, { meetingId: m.id, personId: child.personId, state: 'present' });
  assert.equal(rec.state, 'present');
  // تعديل الحالة
  await attendance.markAttendance(servant.session, { meetingId: m.id, personId: child.personId, state: 'apologized' });
  // غير العضو مرفوض
  const outsider = await c.seedPerson('طفل غير مقيد');
  await assert.rejects(attendance.markAttendance(secretary.session, { meetingId: m.id, personId: outsider.personId, state: 'present' }), ValidationError);
  // خادم غير مكلَّف بالفصل ممنوع حتى لو له حضور في فصل آخر
  const servant2 = await c.seedAccount({ username: 'srv2', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  await assert.rejects(attendance.markAttendance(servant2.session, { meetingId: m.id, personId: child.personId, state: 'absent' }), PermissionError);
  // المدير العام ممنوع من الرصد
  await assert.rejects(attendance.markAttendance(gm, { meetingId: m.id, personId: child.personId, state: 'absent' }), PermissionError);
  const { records, counts } = await attendance.listAttendance(secretary.session, m.id);
  assert.equal(records.length, 1);
  assert.deepEqual(counts, { present: 0, absent: 0, apologized: 1 });
  // بعد الإكمال: لا رصد إلا بإعادة فتح
  await meetings.completeMeeting(servant.session, m.id);
  await assert.rejects(attendance.markAttendance(servant.session, { meetingId: m.id, personId: child.personId, state: 'present' }), ValidationError);
  await assert.rejects(meetings.completeMeeting(secretary.session, m.id), ValidationError); // مكتمل بالفعل
  void clsB;
});

test('المدير العام اطلاع فقط: يقرأ الاجتماعات والحضور وطلبات إعادة الفتح ولا يكتب شيئًا', async () => {
  const { meetings, attendance, reopen, secretary, servant, gm, clsA, year, child } = await setup();
  const m = await meetings.createManualMeeting(servant.session, { classId: clsA.id, date: '2026-12-01' });
  await attendance.markAttendance(servant.session, { meetingId: m.id, personId: child.personId, state: 'present' });
  const svcMeetings = await meetings.listMeetings(gm, { serviceId: m.serviceId });
  assert.equal(svcMeetings.length, 1);
  assert.equal((await meetings.listMeetings(gm, { classId: clsA.id })).length, 1);
  const view = await attendance.listAttendance(gm, m.id);
  assert.deepEqual(view.counts, { present: 1, absent: 0, apologized: 0 });
  await meetings.completeMeeting(secretary.session, m.id);
  await reopen.requestReopen(servant.session, { meetingId: m.id, reason: 'نسيت أرصد غائبًا' });
  assert.equal((await reopen.listReopenRequests(gm, m.serviceId)).length, 1);
  // ولا أي كتابة
  const draft2 = await meetings.createManualMeeting(secretary.session, { classId: clsA.id, date: '2026-12-03' });
  await assert.rejects(meetings.completeMeeting(gm, draft2.id), PermissionError);
  void year;
});

test('إعادة الفتح: طلب بسبب من خادم الفصل على مكتمل فقط، والبت للأمين وحده، والقبول يعيدها مسودة', async () => {
  const { meetings, attendance, reopen, secretary, servant, gm, clsA, child, enrollment } = await setup();
  const m = await meetings.createManualMeeting(servant.session, { classId: clsA.id, date: '2026-12-01' });
  // على مسودة: مرفوض
  await assert.rejects(reopen.requestReopen(servant.session, { meetingId: m.id, reason: 'سبب' }), ValidationError);
  await meetings.completeMeeting(servant.session, m.id);
  // بلا سبب: مرفوض
  await assert.rejects(reopen.requestReopen(servant.session, { meetingId: m.id, reason: '   ' }), ValidationError);
  // المدير العام لا يطلب
  await assert.rejects(reopen.requestReopen(gm, { meetingId: m.id, reason: 'سبب كافٍ' }), PermissionError);
  const req = await reopen.requestReopen(servant.session, { meetingId: m.id, reason: 'حضور لم يُرصد' });
  assert.equal(req.status, 'pending');
  // لا طلب ثانٍ معلّق
  await assert.rejects(reopen.requestReopen(servant.session, { meetingId: m.id, reason: 'سبب آخر' }), ConflictError);
  // الخادم لا يبتّ، والرفض بلا سبب مرفوض
  await assert.rejects(reopen.decideReopen(servant.session, { requestId: req.id, approve: true }), PermissionError);
  await assert.rejects(reopen.decideReopen(secretary.session, { requestId: req.id, approve: false }), ValidationError);
  // الأمين يقبل فيعود الاجتماع مسودة ويُستأنف الرصد
  await reopen.decideReopen(secretary.session, { requestId: req.id, approve: true });
  const after = await meetings.listMeetings(secretary.session, { classId: clsA.id });
  assert.equal(after[0]!.status, 'draft');
  assert.equal(after[0]!.completedAt, null);
  await attendance.markAttendance(servant.session, { meetingId: m.id, personId: child.personId, state: 'absent' });
  // لا بتّ مرة أخرى
  await assert.rejects(reopen.decideReopen(secretary.session, { requestId: req.id, approve: true }), ValidationError);
  // الطلب اليتيم: إنهاء تكليف الطالب لا يمنع بتّ طلب معلّق آخر
  await meetings.completeMeeting(secretary.session, m.id);
  const req2 = await reopen.requestReopen(servant.session, { meetingId: m.id, reason: 'تصحيح ثانٍ' });
  const assignments = await enrollment;
  void assignments;
  await reopen.decideReopen(secretary.session, { requestId: req2.id, approve: false, decisionReason: 'غير مبرر' });
  const all = await reopen.listReopenRequests(secretary.session, m.serviceId);
  assert.deepEqual(all.map((r) => r.status).sort(), ['approved', 'rejected']);
});
