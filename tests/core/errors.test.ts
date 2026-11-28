import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AppError, StorageFailureError, StorageQuotaError, ValidationError, mapStorageError, toUserMessage,
} from '../../src/shared/errors/appErrors.ts';

test('الأخطاء تحمل رمزًا ورسالة عربية واسم الصنف', () => {
  const e = new ValidationError();
  assert.ok(e instanceof AppError);
  assert.equal(e.code, 'VALIDATION');
  assert.equal(e.name, 'ValidationError');
  assert.match(e.userMessage, /[\u0600-\u06FF]/);
});

test('mapStorageError: QuotaExceededError → StorageQuotaError', () => {
  assert.ok(mapStorageError(new DOMException('full', 'QuotaExceededError')) instanceof StorageQuotaError);
});

test('mapStorageError: خطأ Dexie مغلّف بـ inner كوتا → StorageQuotaError', () => {
  const wrapped = Object.assign(new Error('Transaction failed'), { name: 'AbortError', inner: new DOMException('x', 'QuotaExceededError') });
  assert.ok(mapStorageError(wrapped) instanceof StorageQuotaError);
});

test('mapStorageError: أي خطأ مجهول → StorageFailureError ولا يُخفى', () => {
  const m = mapStorageError(new Error('boom'));
  assert.ok(m instanceof StorageFailureError);
  assert.equal((m.cause as Error).message, 'boom');
});

test('mapStorageError لا يغلّف خطأ تطبيق مرتين', () => {
  const v = new ValidationError('x');
  assert.equal(mapStorageError(v), v);
});

test('toUserMessage لا يكشف تفاصيل خطأ مجهول', () => {
  const msg = toUserMessage(new Error('SELECT * secret internals'));
  assert.ok(!msg.includes('secret'));
});
