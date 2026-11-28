import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import { StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createMemoryContainer } from '../support/memoryContainer.ts';
import * as S from '../support/fileSamples.ts';

const input = (over: Record<string, unknown> = {}) => ({
  fileName: 'a.pdf', bytes: S.PDF(), ownerEntityType: 'lesson', ownerEntityId: 'L1', ...over,
});

test('رفع ملف صالح يحفظ المحتوى والبيانات الوصفية وحدث التدقيق معًا', async () => {
  const c = createMemoryContainer();
  const m = await c.files.attach(input(), SYSTEM_ACTOR);
  assert.equal(m.status, 'active');
  assert.deepEqual(await c.files.getContent(m.id), S.PDF());
  assert.equal((await c.files.listByOwner('lesson', 'L1')).length, 1);
  const [ev] = await c.audit.list({ entityType: 'file' });
  assert.equal(ev!.action, 'create');
  assert.equal(ev!.entityId, m.id);
});

test('الملف غير الصالح لا يكتب شيئًا', async () => {
  const c = createMemoryContainer();
  await assert.rejects(c.files.attach(input({ fileName: 'a.exe' }), SYSTEM_ACTOR), ValidationError);
  await assert.rejects(c.files.attach(input({ bytes: S.PNG() }), SYSTEM_ACTOR), ValidationError);
  assert.equal(c.db.table('fileBlobs').size, 0);
  assert.equal(c.db.table('fileMetadata').size, 0);
  assert.equal(await c.audit.count(), 0);
});

test('يشترط سجلًا مالكًا', async () => {
  const c = createMemoryContainer();
  await assert.rejects(c.files.attach(input({ ownerEntityId: ' ' }), SYSTEM_ACTOR), ValidationError);
});

test('فشل كتابة البيانات الوصفية (كوتا) يتراجع عن المحتوى والتدقيق', async () => {
  const c = createMemoryContainer();
  c.db.onWrite = (store) => { if (store === 'fileMetadata') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(c.files.attach(input(), SYSTEM_ACTOR), StorageQuotaError);
  assert.equal(c.db.table('fileBlobs').size, 0);
  assert.equal(await c.audit.count(), 0);
});

test('تحذير المساحة: يرفض قبل الكتابة إن تجاوز الحجم المتبقي', async () => {
  const c = createMemoryContainer({ estimate: async () => ({ usageBytes: 990, quotaBytes: 1000 }) });
  await assert.rejects(c.files.attach(input(), SYSTEM_ACTOR), StorageQuotaError);
  assert.equal(c.db.table('fileBlobs').size, 0);
});

test('التقدير المجهول لا يمنع الرفع', async () => {
  const c = createMemoryContainer({ estimate: async () => null });
  await c.files.attach(input(), SYSTEM_ACTOR);
  assert.equal(c.db.table('fileMetadata').size, 1);
});

test('precheck يرفض الكبير قبل قراءته', () => {
  const c = createMemoryContainer();
  assert.throws(() => c.files.precheck({ fileName: 'a.pdf', size: 30 * 1024 * 1024 }), ValidationError);
});
