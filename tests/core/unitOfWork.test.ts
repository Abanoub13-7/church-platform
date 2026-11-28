import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StorageFailureError, StorageQuotaError } from '../../src/shared/errors/appErrors.ts';
import { createMemoryContainer } from '../support/memoryContainer.ts';

test('نجاح المعاملة يثبّت كل الكتابات', async () => {
  const { db, uow } = createMemoryContainer();
  await uow.run(['a', 'b'], async () => { db.write('a', '1', { v: 1 }); db.write('b', '1', { v: 2 }); });
  assert.deepEqual(db.read('a', '1'), { v: 1 });
  assert.deepEqual(db.read('b', '1'), { v: 2 });
});

test('فشل في منتصف المعاملة يتراجع عن كل شيء ويُرفع الخطأ', async () => {
  const { db, uow } = createMemoryContainer();
  db.write('a', 'old', { v: 0 });
  await assert.rejects(
    uow.run(['a', 'b'], async () => { db.write('a', '1', { v: 1 }); db.write('b', '1', { v: 2 }); throw new Error('fail'); }),
    StorageFailureError,
  );
  assert.equal(db.read('a', '1'), undefined);
  assert.equal(db.read('b', '1'), undefined);
  assert.deepEqual(db.read('a', 'old'), { v: 0 });
});

test('الكتابة خارج نطاق المعاملة مرفوضة (كما في IndexedDB)', async () => {
  const { db, uow } = createMemoryContainer();
  await assert.rejects(uow.run(['a'], async () => { db.write('zzz', '1', {}); }));
  assert.equal(db.read('zzz', '1'), undefined);
});

test('خطأ كوتا أثناء الكتابة → StorageQuotaError وبلا بيانات جزئية (لا نجاح كاذب)', async () => {
  const { db, uow } = createMemoryContainer();
  db.onWrite = (_s, nth) => { if (nth === 2) throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(
    uow.run(['a'], async () => { db.write('a', '1', {}); db.write('a', '2', {}); }),
    StorageQuotaError,
  );
  assert.equal(db.table('a').size, 0);
});

test('المعاملات المتداخلة تنضم للخارجية وتتراجع معها', async () => {
  const { db, uow } = createMemoryContainer();
  await assert.rejects(
    uow.run(['a'], async () => {
      await uow.run(['a'], async () => { db.write('a', 'inner', {}); });
      throw new Error('outer fails');
    }),
  );
  assert.equal(db.table('a').size, 0);
});
