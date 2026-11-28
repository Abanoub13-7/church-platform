import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCKOUT_MINUTES, MAX_FAILED_ATTEMPTS, MIN_PASSWORD_LENGTH, clearFailures, isLocked, normalizeUsername, registerFailedAttempt, remainingLockMinutes, validatePassword, type UserAccount,
} from '../../src/modules/identity/domain/account.ts';
import { ValidationError } from '../../src/shared/errors/appErrors.ts';

const base: UserAccount = { id: 'a', personId: 'p', username: 'u', status: 'active', failedAttempts: 0, lockedUntil: null, createdAt: '', createdBy: null, updatedAt: '', updatedBy: null };
const T0 = '2030-01-01T00:00:00.000Z';

test('الثوابت المعتمدة: 10 أحرف، 5 محاولات، 15 دقيقة', () => {
  assert.equal(MIN_PASSWORD_LENGTH, 10);
  assert.equal(MAX_FAILED_ATTEMPTS, 5);
  assert.equal(LOCKOUT_MINUTES, 15);
});
test('كلمة المرور: 9 مرفوضة، 10 مقبولة، العربية تُعدّ بالأحرف', () => {
  assert.throws(() => validatePassword('123456789'), ValidationError);
  assert.doesNotThrow(() => validatePassword('1234567890'));
  assert.doesNotThrow(() => validatePassword('كلمةمرور١٢'));
  assert.throws(() => validatePassword('x'.repeat(257)), ValidationError);
});
test('اسم المستخدم يُطبَّع ويُتحقق منه', () => {
  assert.equal(normalizeUsername('  Admin.One '), 'admin.one');
  assert.throws(() => normalizeUsername('ab'), ValidationError);
  assert.throws(() => normalizeUsername('a b c'), ValidationError);
});
test('أربع محاولات لا تقفل، والخامسة تقفل 15 دقيقة بالضبط', () => {
  let a = base;
  for (let i = 0; i < 4; i++) a = registerFailedAttempt(a, T0);
  assert.equal(a.failedAttempts, 4);
  assert.equal(isLocked(a, T0), false);
  a = registerFailedAttempt(a, T0);
  assert.equal(isLocked(a, T0), true);
  assert.equal(a.lockedUntil, '2030-01-01T00:15:00.000Z');
  assert.equal(remainingLockMinutes(a, T0), 15);
  assert.equal(isLocked(a, '2030-01-01T00:14:59.000Z'), true);
  assert.equal(isLocked(a, '2030-01-01T00:15:00.000Z'), false);
});
test('بعد انتهاء القفل يبدأ العدّاد من جديد', () => {
  let a = base;
  for (let i = 0; i < 5; i++) a = registerFailedAttempt(a, T0);
  const later = '2030-01-01T00:16:00.000Z';
  const b = registerFailedAttempt(a, later);
  assert.equal(b.failedAttempts, 1);
  assert.equal(b.lockedUntil, null);
});
test('clearFailures يصفّر', () => {
  const a = clearFailures({ ...base, failedAttempts: 3, lockedUntil: T0 }, T0);
  assert.equal(a.failedAttempts, 0);
  assert.equal(a.lockedUntil, null);
});
