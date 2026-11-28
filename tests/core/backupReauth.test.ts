import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationError } from '../../src/shared/errors/appErrors.ts';
import { createBackupContainer, GM_PW } from '../support/backupContainer.ts';

test('إعادة التحقق من كلمة مرور المدير: الصحيحة تمر، والخاطئة تُحتسب محاولة فاشلة وتُسجَّل دون كلمة المرور', async () => {
  const bc = await createBackupContainer();
  await bc.c.auth.verifyCurrentPassword(bc.gm, GM_PW);
  await assert.rejects(bc.c.auth.verifyCurrentPassword(bc.gm, 'wrong-password-zzz'), AuthenticationError);
  const acc = bc.c.db.all('userAccounts').find((a) => (a as { username: string }).username === 'gm-one') as { failedAttempts: number };
  assert.equal(acc.failedAttempts, 1);
  const evs = await bc.c.audit.list({ action: 'login_failed' });
  assert.equal((evs[0]!.after as { reason: string }).reason, 'wrong_password_reauth');
  assert.ok(!JSON.stringify(evs).includes('wrong-password-zzz'));
});

test('خمس محاولات خاطئة تقفل الحساب (القاعدة المحلية نفسها)', async () => {
  const bc = await createBackupContainer();
  for (let i = 0; i < 5; i++) await assert.rejects(bc.c.auth.verifyCurrentPassword(bc.gm, 'wrong-password-zzz'), AuthenticationError);
  await assert.rejects(bc.c.auth.verifyCurrentPassword(bc.gm, GM_PW), AuthenticationError);
});

test('SessionRegistry.endAll ينهي كل الجلسات', async () => {
  const bc = await createBackupContainer();
  const other = await bc.c.seedAccount({ username: 'x1' });
  assert.equal(bc.c.sessions.endAll(), 2);
  assert.equal(bc.c.sessions.peek(bc.gm.sessionId, bc.gm.accountId), 'unknown');
  assert.equal(bc.c.sessions.peek(other.session.sessionId, other.session.accountId), 'unknown');
});
