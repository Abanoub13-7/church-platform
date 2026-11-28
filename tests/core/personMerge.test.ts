import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError, NotFoundError, PermissionError, StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const SS = 'sunday-school';
const R = createIdentityContainer().ROLE_CODES;
const phone = (rawValue: string, ownerType: 'self' | 'guardian' = 'guardian', isPrimary = false) => ({ kind: 'phone' as const, rawValue, ownerType, isPrimary });

async function world() {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  // الأساسي: بلا حساب. المدموج: له حساب وتكليف وعضوية وفصل.
  const keep = await c.seedPerson('مينا جرجس عازر', { contacts: [phone('01001111111', 'guardian', true)], email: 'keep@example.org' });
  const mergeAcc = await c.seedAccount({ username: 'servant-m', roleCode: R.SUNDAY_SCHOOL_SERVANT, serviceCode: SS });
  await c.seedMembership(mergeAcc.personId, SS, { unitId: 'class-A', type: 'servant' });
  await c.seedClassAssignment(mergeAcc.personId, SS, 'class-A');
  const phoneId = (await c.repos.contacts.listByPerson(keep.personId))[0]!.id;
  // جهات الاتصال: رقم مطابق للأساسي + رقم جديد + بريد جديد
  const now = c.clock.nowIso();
  const add = async (kind: 'phone' | 'email', raw: string, norm: string, primary = false) => {
    const id = c.ids.next();
    await c.repos.contacts.add({ id, personId: mergeAcc.personId, kind, rawValue: raw, normalizedValue: norm, ownerType: kind === 'email' ? 'self' : 'guardian', isPrimary: primary, needsReview: false, status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null });
    return id;
  };
  const same = await add('phone', '٠١٠٠١١١١١١١', '01001111111', true);
  const fresh = await add('phone', '01002222222', '01002222222');
  const mail = await add('email', 'Other@Example.org', 'other@example.org');
  await c.repos.persons.update({ ...(await c.repos.persons.getById(mergeAcc.personId))!, email: 'merged-person@example.org' });
  return { c, gm, keep, merge: mergeAcc, phoneId, same, fresh, mail };
}

test('المقارنة: تُظهر ما يُنسخ وما هو موجود، دون أي تغيير في البيانات', async () => {
  const { c, gm, keep, merge, same, fresh, mail } = await world();
  const before = await c.audit.count();
  const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
  assert.deepEqual(cmp.contactsToCopy.map((x) => x.id).sort(), [fresh, mail].sort());
  assert.deepEqual(cmp.contactsAlreadyPresent.map((x) => x.id), [same]);
  assert.equal(cmp.emailAction, 'addContact'); // للأساسي بريد مختلف
  assert.equal(cmp.membershipsToCopy.length, 1);
  assert.equal(cmp.roleAssignmentsToCopy.length, 1);
  assert.equal(cmp.operationalToCopy.length, 1);
  assert.equal(cmp.accountsToMove.length, 1);
  assert.deepEqual(cmp.blockers, []);
  assert.ok(cmp.fingerprint);
  assert.equal(await c.audit.count(), before);
  assert.equal((await c.repos.persons.getById(merge.personId))!.status, 'active');
});

test('الدمج: لا فقد لأي رقم، المغايرة تُنسخ بمصدرها، الأصول تبقى، والأساسي يحتفظ ببياناته', async () => {
  const { c, gm, keep, merge, phoneId, same, fresh, mail } = await world();
  const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
  const rec = await c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'نفس الشخص', fingerprint: cmp.fingerprint });
  const keepContacts = await c.repos.contacts.listByPerson(keep.personId);
  const activeNorm = keepContacts.filter((x) => x.status === 'active').map((x) => `${x.kind}:${x.normalizedValue}`).sort();
  assert.deepEqual(activeNorm, ['email:merged-person@example.org', 'email:other@example.org', 'phone:01001111111', 'phone:01002222222']);
  const copyOfFresh = keepContacts.find((x) => x.sourceContactId === fresh)!;
  assert.equal(copyOfFresh.rawValue, '01002222222');
  assert.equal(copyOfFresh.sourcePersonId, merge.personId);
  assert.equal(copyOfFresh.isPrimary, false);
  assert.ok(keepContacts.some((x) => x.sourceContactId === mail));
  assert.ok(!keepContacts.some((x) => x.sourceContactId === same)); // المطابق لا يُكرَّر
  assert.equal((await c.repos.contacts.getById(phoneId))!.rawValue, '01001111111'); // أصل الأساسي كما هو
  // أصول الملف المدموج محفوظة كلها
  const mergedContacts = await c.repos.contacts.listByPerson(merge.personId);
  assert.equal(mergedContacts.length, 3);
  assert.equal(mergedContacts.find((x) => x.id === same)!.rawValue, '٠١٠٠١١١١١١١');
  // الحالة والتاريخ
  const mp = (await c.repos.persons.getById(merge.personId))!;
  assert.equal(mp.status, 'merged');
  assert.equal(mp.mergedIntoPersonId, keep.personId);
  assert.equal((await c.repos.persons.getById(keep.personId))!.email, 'keep@example.org');
  assert.equal(rec.copiedContactIds.length, 3); // الرقم الجديد + البريد (جهة اتصال) + حقل بريد الشخص المغاير
  assert.equal((await c.repos.merges.list({ personId: keep.personId })).length, 1);
  assert.equal((rec.mergedPersonSnapshot as { person: { id: string } }).person.id, merge.personId);
});

test('الدمج ينقل العضوية والتكليف والتكليف التشغيلي والحساب بسجلات تاريخية، ويعمل حساب المدموج بملف الأساسي', async () => {
  const { c, gm, keep, merge } = await world();
  const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
  const rec = await c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'نفس الشخص', fingerprint: cmp.fingerprint });
  const ms = await c.repos.memberships.listByPerson(merge.personId);
  assert.ok(ms.every((m) => m.status === 'ended' && m.endDate)); // مُنهاة لا محذوفة
  const ks = await c.repos.memberships.listByPerson(keep.personId);
  assert.equal(ks.length, 1);
  assert.equal(ks[0]!.unitId, 'class-A');
  assert.equal(ks[0]!.mergedFromMembershipId, ms[0]!.id);
  const ra = await c.repos.roleAssignments.listByPerson(keep.personId);
  assert.equal(ra[0]!.status, 'active');
  assert.equal((await c.repos.roleAssignments.listByPerson(merge.personId))[0]!.status, 'ended');
  assert.equal((await c.repos.operationalAssignments.listByPerson(keep.personId))[0]!.targetEntityId, 'class-A');
  assert.equal((await c.repos.operationalAssignments.listByPerson(merge.personId))[0]!.status, 'ended');
  assert.deepEqual(rec.movedAccountIds, [merge.accountId]);
  assert.equal((await c.repos.accounts.getById(merge.accountId))!.personId, keep.personId);
  // جلسة حساب المدموج تعمل الآن بتكليفات الأساسي (النطاق يتبع الفصل المنسوخ)
  const other = await c.seedPerson('مخدوم فصل أ', { serviceCode: SS, unitId: 'class-A' });
  const seen = await c.persons.searchPersons(merge.session);
  assert.deepEqual(seen.map((p) => p.id), [other.personId]);
  // تدقيق كامل
  const types = new Set((await c.audit.list()).map((e) => `${e.entityType}:${e.action}`));
  for (const t of ['personContact:create', 'serviceMembership:create', 'serviceRoleAssignment:assignment_change', 'operationalAssignment:assignment_change', 'userAccount:update', 'person:update', 'personMerge:update']) {
    assert.ok(types.has(t), t);
  }
});

test('محجوب: حسابان، دمج في النفس، دمج ملفك الشخصي، ملف مدموج مسبقًا، أساسي غير نشط', async () => {
  const { c, gm, keep, merge } = await world();
  const other = await c.seedAccount({ username: 'servant-k' });
  const withAccount = other.personId;
  const cmp = await c.merges.preview(gm, withAccount, merge.personId);
  assert.ok(cmp.blockers.some((b) => b.includes('حساب')));
  await assert.rejects(c.merges.execute(gm, { keepPersonId: withAccount, mergePersonId: merge.personId, reason: 'سبب', fingerprint: cmp.fingerprint }), ConflictError);
  assert.ok((await c.merges.preview(gm, keep.personId, keep.personId)).blockers.length > 0);
  const gmPerson = (await c.repos.accounts.getByUsername('gm-one'))!.personId;
  assert.ok((await c.merges.preview(gm, keep.personId, gmPerson)).blockers.some((b) => b.includes('ملفك')));
  await c.repos.persons.update({ ...(await c.repos.persons.getById(keep.personId))!, status: 'inactive' });
  assert.ok((await c.merges.preview(gm, keep.personId, merge.personId)).blockers.some((b) => b.includes('غير نشط')));
  await assert.rejects(c.merges.preview(gm, 'nope', merge.personId), NotFoundError);
});

test('لا دمج إلا بصلاحية المدير العام وبسبب وببصمة المقارنة الحالية', async () => {
  const { c, gm, keep, merge } = await world();
  const sec = await c.seedAccount({ username: 'sec1', roleCode: R.SUNDAY_SCHOOL_SECRETARY, serviceCode: SS });
  await assert.rejects(c.merges.preview(sec.session, keep.personId, merge.personId), PermissionError);
  const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
  await assert.rejects(c.merges.execute(sec.session, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'سبب', fingerprint: cmp.fingerprint }), PermissionError);
  await assert.rejects(c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: ' ', fingerprint: cmp.fingerprint }), ValidationError);
  // تغيّر الطرفين بعد المقارنة ← رفض ويلزم إعادة العرض
  c.advance(1000);
  await c.persons.updatePerson(gm, keep.personId, { fullName: 'مينا جرجس عازر (معدَّل)' });
  await assert.rejects(c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'سبب', fingerprint: cmp.fingerprint }), ConflictError);
  assert.equal((await c.repos.persons.getById(merge.personId))!.status, 'active');
});

test('كشف التكرار تحذير فقط: لا دمج ولا تغيير حالة تلقائيًا', async () => {
  const { c, gm, keep, merge } = await world();
  const m = await c.persons.reviewDuplicates(gm, keep.personId);
  assert.ok(Array.isArray(m));
  assert.equal((await c.repos.persons.getById(merge.personId))!.status, 'active');
  assert.equal((await c.repos.merges.list()).length, 0);
});

test('فشل أثناء المعاملة يتراجع بالكامل (جهات الاتصال والعضويات والتكليفات والحساب والتدقيق)', async () => {
  for (const failing of ['personMerges', 'serviceRoleAssignments', 'userAccounts', 'personContacts']) {
    const { c, gm, keep, merge } = await world();
    const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
    const auditBefore = await c.audit.count();
    const keepContactsBefore = (await c.repos.contacts.listByPerson(keep.personId)).length;
    c.db.onWrite = (store) => { if (store === failing) throw new DOMException('full', 'QuotaExceededError'); };
    await assert.rejects(c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'نفس الشخص', fingerprint: cmp.fingerprint }), StorageQuotaError, failing);
    c.db.onWrite = null;
    assert.equal((await c.repos.persons.getById(merge.personId))!.status, 'active', failing);
    assert.equal((await c.repos.contacts.listByPerson(keep.personId)).length, keepContactsBefore, failing);
    assert.equal((await c.repos.memberships.listByPerson(keep.personId)).length, 0, failing);
    assert.equal((await c.repos.roleAssignments.listByPerson(keep.personId)).length, 0, failing);
    assert.equal((await c.repos.accounts.getById(merge.accountId))!.personId, merge.personId, failing);
    assert.equal((await c.repos.merges.list()).length, 0, failing);
    assert.equal(await c.audit.count(), auditBefore, failing);
    // وبعد زوال العطل ينجح الدمج نفسه
    await c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'نفس الشخص', fingerprint: cmp.fingerprint });
    assert.equal((await c.repos.persons.getById(merge.personId))!.status, 'merged', failing);
  }
});

test('بريد الملف المدموج يُعبَّأ في الأساسي إن كان فارغًا، والمدموج لا يُدمج ولا يُعدَّل بعده', async () => {
  const c = createIdentityContainer();
  const gm = await c.bootstrapGm();
  const keep = await c.seedPerson('شخص أساسي');
  const merge = await c.seedPerson('شخص مدموج', { email: 'only-merged@example.org' });
  const cmp = await c.merges.preview(gm, keep.personId, merge.personId);
  assert.equal(cmp.emailAction, 'set');
  await c.merges.execute(gm, { keepPersonId: keep.personId, mergePersonId: merge.personId, reason: 'نفس الشخص', fingerprint: cmp.fingerprint });
  assert.equal((await c.repos.persons.getById(keep.personId))!.email, 'only-merged@example.org');
  await assert.rejects(c.persons.updatePerson(gm, merge.personId, { fullName: 'تعديل' }), ValidationError);
  assert.ok((await c.merges.preview(gm, keep.personId, merge.personId)).blockers.some((b) => b.includes('مدموج')));
});
