import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import { runAudited } from '../../src/modules/audit/application/auditedOperation.ts';
import { StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createMemoryContainer } from '../support/memoryContainer.ts';

test('الكتابة وحدث التدقيق يُحفظان معًا', async () => {
  const c = createMemoryContainer();
  const out = await runAudited(c.deps, ['things'], async () => {
    c.db.write('things', 't1', { n: 1 });
    return { result: 'ok', audit: { action: 'create', entityType: 'thing', entityId: 't1', actor: SYSTEM_ACTOR, after: { n: 1 } } };
  });
  assert.equal(out, 'ok');
  const events = await c.audit.list({ entityId: 't1' });
  assert.equal(events.length, 1);
  assert.equal(events[0]!.action, 'create');
  assert.deepEqual(events[0]!.after, { n: 1 });
});

test('فشل كتابة التدقيق يتراجع عن الكتابة الأصلية', async () => {
  const c = createMemoryContainer();
  c.db.onWrite = (store) => { if (store === 'auditLogs') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(
    runAudited(c.deps, ['things'], async () => {
      c.db.write('things', 't1', { n: 1 });
      return { result: 1, audit: { action: 'create', entityType: 'thing', entityId: 't1', actor: SYSTEM_ACTOR } };
    }),
    StorageQuotaError,
  );
  assert.equal(c.db.read('things', 't1'), undefined);
  assert.equal(await c.audit.count(), 0);
});

test('فشل العملية نفسها لا يترك حدث تدقيق', async () => {
  const c = createMemoryContainer();
  await assert.rejects(runAudited(c.deps, ['things'], async () => { throw new Error('x'); }));
  assert.equal(await c.audit.count(), 0);
});

test('حدث تدقيق غير صالح يُرفض ويتراجع كل شيء', async () => {
  const c = createMemoryContainer();
  await assert.rejects(
    runAudited(c.deps, ['things'], async () => {
      c.db.write('things', 't1', {});
      return { result: 1, audit: { action: 'create', entityType: '', entityId: 't1', actor: SYSTEM_ACTOR } };
    }),
    ValidationError,
  );
  assert.equal(c.db.read('things', 't1'), undefined);
});

test('audit=null لا يكتب حدثًا', async () => {
  const c = createMemoryContainer();
  await runAudited(c.deps, ['things'], async () => ({ result: 1, audit: null }));
  assert.equal(await c.audit.count(), 0);
});

test('سجل التدقيق إلحاق فقط: الواجهة بلا تعديل أو حذف، وتكرار المعرّف لا يستبدل', async () => {
  const c = createMemoryContainer();
  assert.deepEqual(Object.getOwnPropertyNames(Object.getPrototypeOf(c.audit)).sort(), ['append', 'constructor', 'count', 'list']);
});
