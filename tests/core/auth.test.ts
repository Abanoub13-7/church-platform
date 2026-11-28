import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError, SessionExpiredError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { LOGIN_FAILURE_MESSAGE } from '../../src/modules/identity/application/authService.ts';
import { createIdentityContainer } from '../support/identityContainer.ts';

const MIN = 60_000;
const PW = 'correct-horse-1';

async function setup() {
  const c = createIdentityContainer();
  await c.bootstrap.bootstrap({ fullName: 'مدير تجريبي', username: 'gm-one', password: PW });
  return c;
}
const fails = async (c: Awaited<ReturnType<typeof setup>>, n: number) => {
  for (let i = 0; i < n; i++) await assert.rejects(c.auth.login('gm-one', 'wrong-password-x'), AuthenticationError);
};

test('دخول ناجح: جلسة وملف تعريف بالدور', async () => {
  const c = await setup();
  const s = await c.auth.login('GM-ONE', PW);
  assert.equal(s.username, 'gm-one');
  const p = await c.auth.getProfile(s);
  assert.equal(p.fullName, 'مدير تجريبي');
  assert.deepEqual(p.roles.map((r) => r.label), ['مدير الكنيسة العام']);
});

test('كلمة مرور خاطئة: رسالة عامة، عدّاد، وتدقيق بلا كلمة المرور', async () => {
  const c = await setup();
  await assert.rejects(c.auth.login('gm-one', 'wrong-password-x'), (e: Error) => e instanceof AuthenticationError && e.message === LOGIN_FAILURE_MESSAGE);
  const acc = (await c.repos.accounts.getByUsername('gm-one'))!;
  assert.equal(acc.failedAttempts, 1);
  const events = await c.audit.list({ action: 'login_failed' });
  assert.equal(events.length, 1);
  assert.ok(!JSON.stringify(events).includes('wrong-password-x'));
});

test('مستخدم مجهول: نفس الرسالة العامة وحدث تدقيق بمعرّف unknown', async () => {
  const c = await setup();
  await assert.rejects(c.auth.login('nobody', 'whatever-123'), (e: Error) => e.message === LOGIN_FAILURE_MESSAGE);
  const [ev] = await c.audit.list({ action: 'login_failed' });
  assert.equal(ev!.entityId, 'unknown');
});

test('5 محاولات فاشلة تقفل الحساب 15 دقيقة وتُسجَّل كلها', async () => {
  const c = await setup();
  await fails(c, 4);
  await assert.rejects(c.auth.login('gm-one', 'wrong-password-x'), AuthenticationError);
  assert.equal((await c.audit.list({ action: 'login_failed' })).length, 5);
  const acc = (await c.repos.accounts.getByUsername('gm-one'))!;
  assert.equal(acc.lockedUntil, new Date(Date.UTC(2030, 0, 1, 0, 15)).toISOString());
});

test('أثناء القفل تُرفض كلمة المرور الصحيحة ولا يزداد العدّاد', async () => {
  const c = await setup();
  await fails(c, 5);
  c.advance(14 * MIN);
  await assert.rejects(c.auth.login('gm-one', PW), (e: Error) => e.message === LOGIN_FAILURE_MESSAGE);
  assert.equal((await c.repos.accounts.getByUsername('gm-one'))!.failedAttempts, 0);
  const locked = (await c.audit.list({ action: 'login_failed' })).filter((e) => (e.after as { reason: string }).reason === 'locked');
  assert.equal(locked.length, 1);
});

test('بعد 15 دقيقة يدخل بالصحيحة ويُفك القفل', async () => {
  const c = await setup();
  await fails(c, 5);
  c.advance(15 * MIN + 1000);
  await c.auth.login('gm-one', PW);
  const acc = (await c.repos.accounts.getByUsername('gm-one'))!;
  assert.equal(acc.lockedUntil, null);
  assert.equal(acc.failedAttempts, 0);
});

test('محاولة فاشلة واحدة بعد انتهاء القفل لا تعيد القفل', async () => {
  const c = await setup();
  await fails(c, 5);
  c.advance(16 * MIN);
  await assert.rejects(c.auth.login('gm-one', 'wrong-password-x'), AuthenticationError);
  const acc = (await c.repos.accounts.getByUsername('gm-one'))!;
  assert.equal(acc.failedAttempts, 1);
  assert.equal(acc.lockedUntil, null);
});

test('الدخول الناجح يصفّر العدّاد', async () => {
  const c = await setup();
  await fails(c, 3);
  await c.auth.login('gm-one', PW);
  assert.equal((await c.repos.accounts.getByUsername('gm-one'))!.failedAttempts, 0);
});

test('الحساب الموقوف لا يدخل ولو بكلمة صحيحة', async () => {
  const c = createIdentityContainer();
  await c.seedAccount({ username: 'suspended-one', password: PW, status: 'suspended' });
  await assert.rejects(c.auth.login('suspended-one', PW), (e: Error) => e.message === LOGIN_FAILURE_MESSAGE);
  const [ev] = await c.audit.list({ action: 'login_failed' });
  assert.equal((ev!.after as { reason: string }).reason, 'account_suspended'); // السبب الحقيقي في التدقيق فقط
});

test('تغيير كلمة المرور: الخاطئة الحالية تُحتسب فشلًا، والجديدة تعمل والقديمة لا', async () => {
  const c = await setup();
  const s = await c.auth.login('gm-one', PW);
  await assert.rejects(c.auth.changeOwnPassword(s, 'not-current-123', 'brand-new-pass-1'), AuthenticationError);
  assert.equal((await c.repos.accounts.getByUsername('gm-one'))!.failedAttempts, 1);
  await assert.rejects(c.auth.changeOwnPassword(s, PW, 'short'), ValidationError);
  await c.auth.changeOwnPassword(s, PW, 'brand-new-pass-1');
  await assert.rejects(c.auth.login('gm-one', PW), AuthenticationError);
  await c.auth.login('gm-one', 'brand-new-pass-1');
  const dump = JSON.stringify(await c.audit.list());
  assert.ok(!dump.includes('brand-new-pass-1') && !dump.includes(PW));
});

test('N6: رسالة الإخفاق موحدة لاسم غير موجود/كلمة خاطئة/حساب مقفل/موقوف — لا كشف لوجود الحساب', async () => {
  const c = await setup();
  const msgs = new Set<string>();
  for (const [u, p] of [['nobody', 'whatever-123'], ['gm-one', 'wrong-password-x'], ['ab', 'x']] as const) {
    await assert.rejects(c.auth.login(u, p), (e: Error) => { msgs.add(e.message); return e instanceof AuthenticationError; });
  }
  await fails(c, 4); // يقفل
  await assert.rejects(c.auth.login('gm-one', PW), (e: Error) => { msgs.add(e.message); return true; });
  assert.equal(msgs.size, 1);
  const reasons = (await c.audit.list({ action: 'login_failed' })).map((e) => (e.after as { reason: string }).reason);
  assert.ok(reasons.includes('unknown_username') && reasons.includes('locked') && reasons.includes('wrong_password'));
});

test('N3: الجلسة تنتهي بالخمول ولا تُحيا؛ touch يمدّد قبل الانتهاء فقط', async () => {
  const c = await setup();
  const s = await c.auth.login('gm-one', PW);
  c.advance(20 * MIN);
  c.auth.touch(s);
  c.advance(20 * MIN);
  assert.equal(c.auth.isSessionActive(s), true); // 20 دقيقة من آخر نشاط
  assert.equal(c.auth.isSessionActive(s), true); // الفحص لا يمدّد
  c.advance(11 * MIN);
  assert.equal(c.auth.isSessionActive(s), false);
  assert.throws(() => c.auth.touch(s), SessionExpiredError);
  await assert.rejects(c.auth.getProfile(s), AuthenticationError);
  assert.throws(() => c.auth.touch(s)); // بعد الانتهاء: لا إحياء
});

test('الجلسة الجديدة بعد الدخول مستقلة، وتسجيل الخروج ينهيها', async () => {
  const c = await setup();
  const a = await c.auth.login('gm-one', PW);
  const b = await c.auth.login('gm-one', PW);
  assert.notEqual(a.sessionId, b.sessionId);
  await c.auth.logout(a);
  assert.equal(c.auth.isSessionActive(a), false);
  assert.equal(c.auth.isSessionActive(b), true);
});
