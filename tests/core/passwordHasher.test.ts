import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_PBKDF2_ITERATIONS, Pbkdf2PasswordHasher } from '../../src/shared/security/passwordHasher.ts';

const T = '2030-01-01T00:00:00.000Z';

test('التجزئة والتحقق (PBKDF2-SHA256)', async () => {
  const h = new Pbkdf2PasswordHasher(1000);
  const c = await h.hash('كلمة-مرور-قوية-1', T, 'acc');
  assert.equal(c.algorithm, 'PBKDF2-SHA256');
  assert.equal(c.iterations, 1000);
  assert.equal(await h.verify('كلمة-مرور-قوية-1', c), true);
  assert.equal(await h.verify('كلمة-مرور-قوية-2', c), false);
});
test('ملح فريد: نفس كلمة المرور تعطي تجزئتين مختلفتين', async () => {
  const h = new Pbkdf2PasswordHasher(1000);
  const a = await h.hash('same-password-1', T, 'a');
  const b = await h.hash('same-password-1', T, 'b');
  assert.notEqual(a.salt, b.salt);
  assert.notEqual(a.hash, b.hash);
});
test('لا نص صريح في بيانات الاعتماد', async () => {
  const c = await new Pbkdf2PasswordHasher(1000).hash('visible-secret-99', T, 'a');
  assert.ok(!JSON.stringify(c).includes('visible-secret-99'));
});
test('العدد الافتراضي للتكرارات 600000', () => {
  assert.equal(DEFAULT_PBKDF2_ITERATIONS, 600_000);
});
test('التحقق يحترم عدد التكرارات المخزَّن في بيانات الاعتماد', async () => {
  const c = await new Pbkdf2PasswordHasher(1000).hash('another-pass-12', T, 'a');
  assert.equal(await new Pbkdf2PasswordHasher(5000).verify('another-pass-12', c), true);
});
