import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameSimilarity, normalizeContactValue, normalizeEmail, normalizeName, normalizePhone, validateFullName } from '../../src/modules/identity/domain/person.ts';
import { ValidationError } from '../../src/shared/errors/appErrors.ts';

test('تطبيع الأرقام: الهندية والعربية واللاتينية تتطابق', () => {
  assert.equal(normalizePhone('٥٥٥٠١٠٠'), '5550100');
  assert.equal(normalizePhone('555-0100'), '5550100');
  assert.equal(normalizePhone('۵۵۵۰۱۰۰'), '5550100');
});
test('الصيغة الدولية: + و00 متكافئتان', () => {
  assert.equal(normalizePhone('+1 (555) 010-0123'), '+15550100123');
  assert.equal(normalizePhone('00 1 555 010 0123'), '+15550100123');
});
test('لا افتراض لرمز البلد إلا إن مُرّر صراحةً (N15)', () => {
  assert.equal(normalizePhone('0555010012'), '0555010012');
  assert.equal(normalizePhone('0555010012', '1'), '+1555010012');
});
test('أرقام غير صالحة تُرجع null', () => {
  assert.equal(normalizePhone('12345'), null);
  assert.equal(normalizePhone('1'.repeat(16)), null);
  assert.equal(normalizePhone('abc'), null);
});
test('تطبيع البريد', () => {
  assert.equal(normalizeEmail('  A@Example.ORG '), 'a@example.org');
  assert.equal(normalizeEmail('bad@'), null);
});
test('normalizeContactValue يرفض غير الصالح برسالة عربية', () => {
  assert.throws(() => normalizeContactValue('phone', '12'), ValidationError);
  assert.throws(() => normalizeContactValue('email', 'x'), ValidationError);
});
test('تطبيع الأسماء العربية: الألف والياء والتاء والتشكيل والمسافات', () => {
  assert.equal(normalizeName('إِبراهيم   عطيّة'), normalizeName('ابراهيم عطيه'));
  assert.equal(normalizeName('مُوسَى'), normalizeName('موسي'));
});
test('تشابه الأسماء', () => {
  assert.equal(nameSimilarity('مينا جرجس عطية', 'مينا جرجس عطيه'), 1);
  assert.equal(nameSimilarity('مينا جرجس', 'مارك جرجس'), 0.5);
  assert.equal(nameSimilarity('مينا', 'مارك'), 0);
  assert.equal(nameSimilarity('', 'مارك'), 0);
});
test('validateFullName يقلّم ويرفض القصير', () => {
  assert.equal(validateFullName('  مينا   جرجس '), 'مينا جرجس');
  assert.throws(() => validateFullName(' ا '), ValidationError);
});
