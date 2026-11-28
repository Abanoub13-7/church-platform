import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectDuplicates, type DuplicateCandidate, type ExistingPersonView } from '../../src/modules/identity/domain/duplicateDetection.ts';
import type { ContactOwnerType, Person, PersonContact } from '../../src/modules/identity/domain/person.ts';

const T = '2030-01-01T00:00:00.000Z';
const person = (id: string, fullName: string, extra: Partial<Person> = {}): Person => ({ id, fullName, status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null, ...extra });
const contact = (personId: string, normalizedValue: string, ownerType: ContactOwnerType, extra: Partial<PersonContact> = {}): PersonContact => ({
  id: `c-${personId}-${normalizedValue}`, personId, kind: 'phone', rawValue: normalizedValue, normalizedValue, ownerType, isPrimary: false, needsReview: false, status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null, ...extra,
});
const view = (p: Person, ...cs: PersonContact[]): ExistingPersonView => ({ person: p, contacts: cs });
const cand = (fullName: string, ...cs: { v: string; o: ContactOwnerType }[]): DuplicateCandidate => ({ fullName, contacts: cs.map((c) => ({ kind: 'phone', normalizedValue: c.v, ownerType: c.o })) });

test('D13: إخوة بنفس رقم ولي الأمر وأسماء مختلفة لا يُبلَّغون إطلاقًا', () => {
  const existing = [view(person('a', 'مينا جرجس عطية'), contact('a', '5550100', 'guardian'))];
  assert.deepEqual(detectDuplicates(cand('مارك جرجس عطية', { v: '5550100', o: 'father' }), existing), []);
});
test('رقم ولي أمر مشترك مع اسم شبه مطابق: تنبيه ضعيف فقط', () => {
  const existing = [view(person('a', 'مينا جرجس عطية'), contact('a', '5550100', 'guardian'))];
  const r = detectDuplicates(cand('مينا جرجس عطيه', { v: '5550100', o: 'guardian' }), existing);
  assert.equal(r.length, 1);
  assert.equal(r[0]!.level, 'weak');
  assert.deepEqual(r[0]!.reasons, ['SHARED_CONTACT_SAME_NAME']);
});
test('رقم self مشترك مع تشابه اسم: قوي', () => {
  const existing = [view(person('a', 'مينا جرجس'), contact('a', '5550100', 'self'))];
  const r = detectDuplicates(cand('مينا جرجس عطية', { v: '5550100', o: 'self' }), existing);
  assert.equal(r[0]!.level, 'strong');
  assert.ok(r[0]!.reasons.includes('SELF_PHONE_MATCH_SIMILAR_NAME'));
});
test('رقم self مشترك بلا تشابه اسم: ضعيف', () => {
  const existing = [view(person('a', 'مينا جرجس'), contact('a', '5550100', 'self'))];
  const r = detectDuplicates(cand('سارة يوسف', { v: '5550100', o: 'self' }), existing);
  assert.equal(r[0]!.level, 'weak');
  assert.deepEqual(r[0]!.reasons, ['SELF_PHONE_MATCH']);
});
test('تطابق البريد: قوي', () => {
  const existing = [view(person('a', 'مينا جرجس', { email: 'Same@Example.org' }))];
  const r = detectDuplicates({ fullName: 'اسم آخر تمامًا', email: 'same@example.org', contacts: [] }, existing);
  assert.equal(r[0]!.level, 'strong');
  assert.deepEqual(r[0]!.reasons, ['EMAIL_MATCH']);
});
test('الاسم شبه المطابق وحده: ضعيف', () => {
  const r = detectDuplicates(cand('مينا جرجس عطية'), [view(person('a', 'مينا جرجس عطيه'))]);
  assert.deepEqual(r.map((m) => [m.level, m.reasons[0]]), [['weak', 'NAME_ONLY_NEAR_IDENTICAL']]);
});
test('الأرقام المعطَّلة لا تُحتسب', () => {
  const existing = [view(person('a', 'مينا جرجس'), contact('a', '5550100', 'self', { status: 'inactive' }))];
  assert.deepEqual(detectDuplicates(cand('مينا جرجس عطية', { v: '5550100', o: 'self' }), existing), []);
});
test('المدموج والشخص نفسه مستثنيان', () => {
  const merged = view(person('m', 'مينا جرجس', { status: 'merged' }), contact('m', '5550100', 'self'));
  const self = view(person('s', 'مينا جرجس'), contact('s', '5550100', 'self'));
  assert.deepEqual(detectDuplicates({ ...cand('مينا جرجس', { v: '5550100', o: 'self' }), personId: 's' }, [merged, self]), []);
});
test('الترتيب: القوي قبل الضعيف', () => {
  const existing = [
    view(person('w', 'مينا جرجس عطية')),
    view(person('s', 'اسم مختلف', { email: 'x@y.org' })),
  ];
  const r = detectDuplicates({ fullName: 'مينا جرجس عطية', email: 'x@y.org', contacts: [] }, existing);
  assert.deepEqual(r.map((m) => m.personId), ['s', 'w']);
});
