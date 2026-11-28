import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBulkText, parseTable, matchClass } from '../../src/modules/onboarding/domain/bulkParse.ts';
import { generatePassword, nextUsername } from '../../src/modules/onboarding/domain/credentials.ts';
import { OnboardingService } from '../../src/modules/onboarding/application/onboardingService.ts';
import { SundaySchoolStructureService } from '../../src/modules/sunday-school/application/structureService.ts';
import { SundaySchoolYearService } from '../../src/modules/sunday-school/application/academicYearService.ts';
import { SundaySchoolEnrollmentService } from '../../src/modules/sunday-school/application/enrollmentService.ts';
import { DeaconStructureService } from '../../src/modules/deacons/application/deaconStructureService.ts';
import { DeaconRegistryService } from '../../src/modules/deacons/application/deaconRegistryService.ts';
import { createInMemorySundaySchoolRepositories } from '../../src/infrastructure/memory/inMemorySundaySchool.ts';
import { createInMemoryDeaconsRepositories } from '../../src/infrastructure/memory/inMemoryDeacons.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

test('تحليل النص: تاب من إكسيل، فاصلة، أرقام عربية، عنوان أعمدة، تاريخ ميلاد يُتجاهل', () => {
  const a = parseBulkText('مينا جرجس\t٠١٠١٢٣٤٥٦٧٨\tأولى\nمريم سمير\t\t');
  assert.equal(a.hadHeader, false);
  assert.equal(a.rows[0]!.name, 'مينا جرجس');
  assert.equal(a.rows[0]!.phone, '01012345678');
  assert.equal(a.rows[0]!.className, 'أولى');
  assert.equal(a.rows[1]!.phone, undefined);
  const b = parseBulkText('الاسم,الموبايل,الفصل,تاريخ الميلاد\nبيشوي ميخائيل,01234567890,ثانية,2015-03-04\n"سمير, ابن", 011,,');
  assert.equal(b.hadHeader, true);
  assert.equal(b.rows[0]!.birthdayIgnored, true);
  assert.equal(b.rows[0]!.className, 'ثانية');
  assert.equal(b.rows[1]!.name, 'سمير, ابن');
  assert.ok(b.rows[1]!.problems.some((p) => p.includes('الهاتف')));
});

test('تحليل: اسم ناقص، أرقام فقط، تكرار داخل القائمة، أسطر فارغة', () => {
  const r = parseBulkText('\nا\n12345\nجورج نبيل\n\nجورج نبيل').rows;
  assert.equal(r.length, 4);
  assert.ok(r[0]!.problems[0]!.includes('ناقص'));
  assert.ok(r[1]!.problems[0]!.includes('أرقام'));
  assert.deepEqual(r[2]!.problems, []);
  assert.ok(r[3]!.problems[0]!.includes('مكرر'));
  assert.deepEqual(parseTable([]).rows, []);
});

test('مطابقة الفصل: تطابق، جزئي، غامض، غير موجود', () => {
  const cl = [{ id: '1', label: 'خدمة ابتدائي — فصل أ' }, { id: '2', label: 'خدمة ابتدائي — فصل ب' }, { id: '3', label: 'خدمة إعدادي — فصل أ' }];
  assert.deepEqual(matchClass('خدمة ابتدائي — فصل أ', cl), { id: '1' });
  assert.deepEqual(matchClass('ابتدائي فصل ب'.replace(' فصل', ' — فصل'), cl), { id: '2' });
  assert.equal(matchClass('فصل أ', cl), 'ambiguous');
  assert.equal(matchClass('ثانوي', cl), 'none');
});

test('كلمات المرور عشوائية وصالحة وأسماء المستخدمين تتجنب المأخوذ', () => {
  const set = new Set<string>();
  for (let i = 0; i < 50; i++) { const p = generatePassword(); assert.equal(p.length, 12); assert.match(p, /^[A-HJ-NP-Za-km-z2-9]+$/); set.add(p); }
  assert.equal(set.size, 50);
  assert.equal(nextUsername('khadem', new Set(['khadem-01', 'khadem-02'])), 'khadem-03');
});

async function world() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const ss = createInMemorySundaySchoolRepositories(c.db);
  const dr = createInMemoryDeaconsRepositories(c.db);
  const structure = new SundaySchoolStructureService(c.deps, ss, c.authorizer);
  const years = new SundaySchoolYearService(c.deps, ss, c.authorizer);
  const enrollment = new SundaySchoolEnrollmentService(c.deps, ss, c.authorizer);
  const dStructure = new DeaconStructureService(c.deps, dr, c.authorizer);
  const dRegistry = new DeaconRegistryService(c.deps, dr, c.authorizer);
  const onboarding = new OnboardingService({ persons: c.persons, accounts: c.accounts, roles: c.roleAssignments, enrollment, deacons: dRegistry });
  return { c, gm, ss, structure, years, enrollment, dStructure, dRegistry, onboarding };
}

test('المدير العام ينشئ أمين الشمامسة والمدير والنائب بحسابات مؤقتة؛ دخول بكلمة مؤقتة ثم تغيير إجباري', async () => {
  const w = await world();
  const out = await w.onboarding.createStaff(w.gm, [
    { name: 'الأمين الأول', roleCode: 'SUNDAY_SCHOOL_SECRETARY' }, { name: 'المدير الأول', roleCode: 'DEACONS_SCHOOL_MANAGER' }, { name: 'النائب الأول', roleCode: 'DEACONS_SCHOOL_DEPUTY' },
  ]);
  assert.deepEqual(out.failed, []);
  assert.deepEqual(out.sheet.map((s) => s.username), ['amin-01', 'modeer-01', 'naeb-01']);
  assert.equal(new Set(out.sheet.map((s) => s.password)).size, 3);
  const s = await w.c.auth.login('amin-01', out.sheet[0]!.password);
  assert.equal(s.mustChangePassword, true);
  assert.ok(!JSON.stringify(await w.c.audit.list()).includes(out.sheet[0]!.password));
});

test('الأمين: استيراد مخدومين بالجملة (مكرر يُتخطى، فصل غير موجود يُبلَّغ) والخدام ثم المدير العام ينفذ كل الطلبات', async () => {
  const w = await world();
  await w.structure.ensureSeeded(w.gm);
  const staff = await w.onboarding.createStaff(w.gm, [{ name: 'أمين المدارس', roleCode: 'SUNDAY_SCHOOL_SECRETARY' }]);
  const sec = await w.c.auth.login('amin-01', staff.sheet[0]!.password);
  const secOk = await w.c.auth.changeOwnPassword(sec, staff.sheet[0]!.password, 'new-long-password-1').catch(() => null);
  void secOk;
  const session = await w.c.auth.login('amin-01', 'new-long-password-1');
  const [, primary] = await w.structure.listStages(session);
  const cls = await w.structure.createClass(session, { stageId: primary!.id, division: 'grades-1-2', name: 'فصل أ' });
  const year = await w.years.createYear(session, { label: '2030/2031', startDate: '2030-09-01' });
  await w.years.activateYear(session, year.id);
  const classes = [{ id: cls.id, label: 'خدمة ابتدائي — فصل أ' }];
  const parsed = parseBulkText('مينا جرجس\t01012345678\nمريم سمير\nمينا جرجس\nبيتر\tثانوي\nجورج نبيل');
  const pv = await w.onboarding.preview(session, 'served', parsed.rows, { classes, defaultClassId: cls.id });
  assert.deepEqual(pv.map((p) => p.state), ['ok', 'ok', 'problem', 'problem', 'ok']);
  const res = await w.onboarding.importPeople(session, 'served', pv, { yearId: year.id });
  assert.deepEqual(res.map((r) => r.status), ['created', 'created', 'failed', 'failed', 'created']);
  assert.equal((await w.enrollment.listClassMembers(session, cls.id, year.id)).length, 3);
  // إعادة الاستيراد تتخطى الموجودين
  const again = await w.onboarding.preview(session, 'served', parseBulkText('مينا جرجس').rows, { classes, defaultClassId: cls.id });
  assert.equal(again[0]!.state, 'duplicate');
  assert.equal((await w.onboarding.importPeople(session, 'served', again, { yearId: year.id }))[0]!.status, 'skipped');
  // خدام: شخص + طلب حساب + تكليف بالفصل
  const sv = await w.onboarding.preview(session, 'servants', parseBulkText('خادم واحد\nخادمة اثنين').rows, { classes, defaultClassId: cls.id });
  const sres = await w.onboarding.importPeople(session, 'servants', sv, {});
  assert.deepEqual(sres.map((r) => r.status), ['created', 'created']);
  // الأمين لا ينفذ؛ المدير العام ينفذ الكل بكلمات عشوائية
  const exec = await w.onboarding.executeAllRequests(w.gm);
  assert.deepEqual(exec.failed, []);
  assert.deepEqual(exec.sheet.map((r) => r.username), ['khadem-01', 'khadem-02']);
  const servantSession = await w.c.auth.login('khadem-01', exec.sheet[0]!.password);
  assert.equal(servantSession.mustChangePassword, true);
  assert.equal((await w.onboarding.executeAllRequests(w.gm)).sheet.length, 0);
});

test('الأمين لا يستطيع تنفيذ الحسابات والمدير العام لا يستورد مخدومين', async () => {
  const w = await world();
  await assert.rejects(w.onboarding.executeAllRequests(null));
  const pv = await w.onboarding.preview(w.gm, 'served', parseBulkText('اسم ثلاثي').rows, { classes: [{ id: 'x', label: 'x' }], defaultClassId: 'x' });
  const res = await w.onboarding.importPeople(w.gm, 'served', pv, { yearId: 'y' });
  assert.equal(res[0]!.status, 'failed');
});

test('الشمامسة بالجملة بيد مدير المدرسة', async () => {
  const w = await world();
  const staff = await w.onboarding.createStaff(w.gm, [{ name: 'مدير الشمامسة', roleCode: 'DEACONS_SCHOOL_MANAGER' }]);
  await w.c.auth.changeOwnPassword(await w.c.auth.login('modeer-01', staff.sheet[0]!.password), staff.sheet[0]!.password, 'new-long-password-2');
  const mgr = await w.c.auth.login('modeer-01', 'new-long-password-2');
  const levels = await w.dStructure.ensureLevels(mgr);
  const cls = await w.dStructure.createClass(mgr, { levelId: levels[0]!.id, name: 'أ' });
  const year = await w.dStructure.createYear(mgr, { label: '2030/2031', startDate: '2030-09-01', minPresent: 1, minScore: 50 });
  await w.dStructure.activateYear(mgr, year.id);
  const pv = await w.onboarding.preview(mgr, 'deacons', parseBulkText('شماس أول\nشماس ثاني').rows, { classes: [{ id: cls.id, label: 'أ' }], defaultClassId: cls.id });
  const res = await w.onboarding.importPeople(mgr, 'deacons', pv, { yearId: year.id });
  assert.deepEqual(res.map((r) => r.status), ['created', 'created']);
  assert.equal((await w.dRegistry.listDeacons(mgr, cls.id, year.id)).length, 2);
});

test('الصلاحيات تُفرض في كل صف: الخادم لا يستورد، والأمين لا ينفذ الحسابات ولا ينشئ موظفين', async () => {
  const w = await world();
  const servant = await w.c.seedAccount({ username: 'srv-x', roleCode: 'SUNDAY_SCHOOL_SERVANT', serviceCode: 'sunday-school' });
  const secretary = await w.c.seedAccount({ username: 'sec-x', roleCode: 'SUNDAY_SCHOOL_SECRETARY', serviceCode: 'sunday-school' });
  const rows = parseBulkText('اسم أول\nاسم ثان').rows;
  const pv = await w.onboarding.preview(servant.session, 'servants', rows, { classes: [] });
  const res = await w.onboarding.importPeople(servant.session, 'servants', pv, {});
  assert.deepEqual(res.map((r) => r.status), ['failed', 'failed']);
  assert.equal((await w.c.persons.searchPersons(w.gm, { text: 'اسم أول' })).length, 0);
  await assert.rejects(w.onboarding.createStaff(secretary.session, [{ name: 'موظف', roleCode: 'DEACONS_SCHOOL_MANAGER' }]));
  await assert.rejects(w.onboarding.executeAllRequests(secretary.session));
  const r3 = await w.onboarding.createStaff(w.gm, [{ name: 'خادم', roleCode: 'SUNDAY_SCHOOL_SERVANT' }]);
  assert.equal(r3.failed.length, 1); // المدير العام لا يعيّن الخدام مباشرة (N2)
});

test('ملفات العينة: أسماء فريدة وهواتف وهمية وتمر كلها من المحلل بلا مشاكل؛ الفصول الحقيقية توزَّع بالتناوب', async () => {
  const { buildSampleRows, toCsv } = await import('../../src/modules/onboarding/domain/sampleData.ts');
  for (const [kind, count] of [['servants', 12], ['served', 40], ['deacons', 10]] as const) {
    const rows = buildSampleRows(kind, []);
    assert.equal(rows.length, count + 1);
    const parsed = parseBulkText(toCsv(rows));
    assert.equal(parsed.hadHeader, true);
    assert.equal(parsed.rows.length, count);
    assert.deepEqual(parsed.rows.flatMap((r) => r.problems), []);
    assert.ok(parsed.rows.every((r) => r.phone!.startsWith('010000')));
    assert.equal(new Set(parsed.rows.map((r) => r.name)).size, count);
  }
  const real = buildSampleRows('served', ['خدمة ابتدائي — فصل أ', 'خدمة ابتدائي — فصل ب']);
  assert.deepEqual([real[1]![2], real[2]![2], real[3]![2]], ['خدمة ابتدائي — فصل أ', 'خدمة ابتدائي — فصل ب', 'خدمة ابتدائي — فصل أ']);
  assert.deepEqual(matchClass('ابتدائي فصل أ', [{ id: '1', label: 'خدمة ابتدائي — فصل أ' }, { id: '2', label: 'خدمة إعدادي — فصل أ' }]), { id: '1' });
});
