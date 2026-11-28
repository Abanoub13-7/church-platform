import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, PermissionError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { SundaySchoolStructureService } from '../../src/modules/sunday-school/application/structureService.ts';
import { SundaySchoolYearService } from '../../src/modules/sunday-school/application/academicYearService.ts';
import { SundaySchoolEnrollmentService } from '../../src/modules/sunday-school/application/enrollmentService.ts';
import { createInMemorySundaySchoolRepositories } from '../../src/infrastructure/memory/inMemorySundaySchool.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

async function setup() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const ss = createInMemorySundaySchoolRepositories(c.db);
  const structure = new SundaySchoolStructureService(c.deps, ss, c.authorizer);
  const years = new SundaySchoolYearService(c.deps, ss, c.authorizer);
  const enrollment = new SundaySchoolEnrollmentService(c.deps, ss, c.authorizer);
  const secretary = await c.seedAccount({ username: 'sec1', roleCode: 'SUNDAY_SCHOOL_SECRETARY', serviceCode: 'sunday-school' });
  const servant = await c.seedAccount({ username: 'srv1', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  return { c, gm, ss, structure, years, enrollment, secretary, servant };
}

test('بذر الهيكل: خمس مراحل بالترتيب المعتمد وابتدائي هي الأساسية، والبذر لا يتكرر', async () => {
  const { gm, structure } = await setup();
  assert.deepEqual(await structure.ensureSeeded(gm), { seeded: true });
  const stages = await structure.listStages(gm);
  assert.deepEqual(stages.map((s) => s.name), ['حضانة (خدمة الملايكة)', 'خدمة ابتدائي', 'خدمة إعدادي', 'خدمة ثانوي', 'خدمة جامعة وخريجين']);
  assert.equal(stages.filter((s) => s.isPrimary).length, 1);
  assert.equal(stages[1]!.isPrimary, true);
  assert.deepEqual(await structure.ensureSeeded(gm), { seeded: false });
});

test('بذر الهيكل مرفوض لغير المخوَّل (خادم بلا structure.manage)', async () => {
  const { servant, structure } = await setup();
  await assert.rejects(structure.ensureSeeded(servant.session), PermissionError);
});

test('قواعد الشُعب: فصل ابتدائي يلزم شعبة من الثلاث، وباقي المراحل بلا شعبة', async () => {
  const { gm, secretary, structure } = await setup();
  await structure.ensureSeeded(gm);
  const [kg, primary] = await structure.listStages(gm);
  await assert.rejects(structure.createClass(secretary.session, { stageId: primary!.id, name: 'فصل أ' }), Error);
  await assert.rejects(structure.createClass(secretary.session, { stageId: primary!.id, division: 'grades-7-8' as never, name: 'فصل أ' }), Error);
  const okCls = await structure.createClass(secretary.session, { stageId: primary!.id, division: 'grades-1-2', name: 'فصل أ' });
  assert.equal(okCls.division, 'grades-1-2');
  await assert.rejects(structure.createClass(secretary.session, { stageId: kg!.id, division: 'grades-1-2', name: 'فصل ب' }), Error);
  const kgCls = await structure.createClass(secretary.session, { stageId: kg!.id, name: 'فصل الحضانة' });
  assert.equal(kgCls.division, null);
});

test('الخادم ينشئ الفصول (قرار المستخدم) ولا يعيد تسمية المراحل', async () => {
  const { gm, servant, structure } = await setup();
  await structure.ensureSeeded(gm);
  const [, primary] = await structure.listStages(gm);
  const cls = await structure.createClass(servant.session, { stageId: primary!.id, division: 'grades-3-4', name: 'فصل الخادم' });
  assert.equal(cls.name, 'فصل الخادم');
  await assert.rejects(structure.renameStage(servant.session, primary!.id, 'اسم جديد'), PermissionError);
});

test('السنة الدراسية: مسودة ← نشطة واحدة ← مغلقة نهائية', async () => {
  const { gm, years } = await setup();
  const y1 = await years.createYear(gm, { label: '2026/2027', startDate: '2026-09-01' });
  assert.equal(y1.status, 'draft');
  await years.activateYear(gm, y1.id);
  const y2 = await years.createYear(gm, { label: '2027/2028', startDate: '2027-09-01' });
  await assert.rejects(years.activateYear(gm, y2.id), ConflictError);
  await years.closeYear(gm, y1.id);
  await years.activateYear(gm, y2.id);
  await assert.rejects(years.activateYear(gm, y1.id), Error); // المغلقة نهائية
  await assert.rejects(years.createYear(gm, { label: '2027/2028', startDate: '2027-09-01' }), ConflictError);
});

test('قيد المخدوم: الخادم في فصله المكلَّف به فقط، والأمين في أي فصل، وسجل مستقل لكل سنة وفصل', async () => {
  const { c, gm, structure, years, enrollment, secretary, servant } = await setup();
  await structure.ensureSeeded(gm);
  const [, primary] = await structure.listStages(gm);
  const clsA = await structure.createClass(secretary.session, { stageId: primary!.id, division: 'grades-1-2', name: 'أ' });
  const clsB = await structure.createClass(secretary.session, { stageId: primary!.id, division: 'grades-1-2', name: 'ب' });
  const year = await years.createYear(gm, { label: '2026/2027', startDate: '2026-09-01' });
  const child = await c.seedPerson('مخدوم تجريبي');
  // سنة مسودة: لا قيد
  await assert.rejects(enrollment.enrollServedPerson(secretary.session, { personId: child.personId, classId: clsA.id, yearId: year.id }), ValidationError);
  await years.activateYear(gm, year.id);
  // الخادم بلا تكليف: مرفوض
  await assert.rejects(enrollment.enrollServedPerson(servant.session, { personId: child.personId, classId: clsA.id, yearId: year.id }), PermissionError);
  // الأمين يكلّف الخادم بالفصل أ
  await enrollment.assignServantToClass(secretary.session, { personId: servant.personId, classId: clsA.id });
  await enrollment.enrollServedPerson(servant.session, { personId: child.personId, classId: clsA.id, yearId: year.id });
  // التكرار مرفوض، والفصل ب غير المكلَّف به مرفوض
  await assert.rejects(enrollment.enrollServedPerson(servant.session, { personId: child.personId, classId: clsA.id, yearId: year.id }), ConflictError);
  await assert.rejects(enrollment.enrollServedPerson(servant.session, { personId: child.personId, classId: clsB.id, yearId: year.id }), PermissionError);
  // الأمين يقيد في أي فصل بخدمته
  const child2 = await c.seedPerson('مخدوم ثانٍ');
  await enrollment.enrollServedPerson(secretary.session, { personId: child2.personId, classId: clsB.id, yearId: year.id });
  const members = await enrollment.listClassMembers(servant.session, clsA.id, year.id);
  assert.equal(members.length, 1);
  await assert.rejects(enrollment.listClassMembers(servant.session, clsB.id, year.id), PermissionError);
});

test('تكليف الخادم بالفصل للأمين فقط، وإنهاؤه يمنع القيد اللاحق', async () => {
  const { c, gm, structure, years, enrollment, secretary, servant } = await setup();
  await structure.ensureSeeded(gm);
  const [, primary] = await structure.listStages(gm);
  const cls = await structure.createClass(secretary.session, { stageId: primary!.id, division: 'grades-5-6', name: 'أ' });
  const year = await years.createYear(gm, { label: '2026/2027', startDate: '2026-09-01' });
  await years.activateYear(gm, year.id);
  const child = await c.seedPerson('مخدوم ثالث');
  await assert.rejects(enrollment.assignServantToClass(servant.session, { personId: servant.personId, classId: cls.id }), PermissionError);
  const a = await enrollment.assignServantToClass(secretary.session, { personId: servant.personId, classId: cls.id });
  await assert.rejects(enrollment.assignServantToClass(secretary.session, { personId: servant.personId, classId: cls.id }), ConflictError);
  await enrollment.endServantAssignment(secretary.session, a.id, 'انتهاء');
  await assert.rejects(enrollment.enrollServedPerson(servant.session, { personId: child.personId, classId: cls.id, yearId: year.id }), PermissionError);
});
