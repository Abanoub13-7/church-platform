// يتطلب تثبيت الحزم (dexie, fake-indexeddb). لم يُشغَّل في بيئة الإنشاء بلا شبكة (راجع docs/11).
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChurchDatabase } from '../../src/infrastructure/database/indexeddb/database.ts';
import { DexieBackupStorage, DexieTemporaryStore } from '../../src/infrastructure/database/indexeddb/repositories/dexieBackupStorage.ts';
import { BACKUP_STORE_NAMES, TEXT_STORES } from '../../src/modules/backup/domain/backupStores.ts';
import { readBackup } from '../../src/modules/backup/application/backupReader.ts';
import { writeBackup } from '../../src/modules/backup/application/backupWriter.ts';
import { BlobBackupSink, blobByteSource } from '../../src/shared/files/backupFiles.ts';
import { ConflictError } from '../../src/shared/errors/appErrors.ts';

let n = 0;
const freshDb = () => new ChurchDatabase(`backup-test-${++n}`);
const T = '2030-01-01T00:00:00.000Z';

async function seed(db: ChurchDatabase) {
  await db.services.add({ id: 's1', code: 'SUNDAY_SCHOOL', name: 'مدارس الأحد', status: 'active', createdAt: T, updatedAt: T });
  await db.persons.add({ id: 'p1', fullName: 'مدير', status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null });
  await db.userAccounts.add({ id: 'a1', personId: 'p1', username: 'gm', status: 'active', failedAttempts: 0, lockedUntil: null, createdAt: T, createdBy: null, updatedAt: T, updatedBy: null });
  await db.accountCredentials.add({ accountId: 'a1', algorithm: 'PBKDF2-SHA256', iterations: 600000, salt: 'c2FsdA==', hash: 'aGFzaA==', updatedAt: T });
  await db.serviceRoleAssignments.add({ id: 'r1', personId: 'p1', serviceId: null, roleCode: 'CHURCH_GENERAL_MANAGER', scope: 'platform', startAt: T, endAt: null, status: 'active', createdAt: T, createdBy: null });
  await db.fileMetadata.add({ id: 'f1', fileName: 'a.pdf', mimeType: 'application/pdf', size: 4, ownerEntityType: 'person', ownerEntityId: 'p1', uploadedBy: null, uploadedAt: T, status: 'active' } as never);
  await db.fileBlobs.add({ id: 'f1', data: new Uint8Array([1, 2, 3, 4]) });
}

test('كتالوج المخازن يطابق جداول Dexie الفعلية (15)', async () => {
  const db = freshDb(); await db.open();
  assert.deepEqual(db.tables.map((t) => t.name).sort(), [...BACKUP_STORE_NAMES].sort());
  db.close();
});

test('ذهاب وإياب عبر Dexie: كتابة، قراءة، قاعدة مرحلية، ثم استبدال ذري', async () => {
  const src = freshDb(); await src.open(); await seed(src);
  const storage = new DexieBackupStorage(src);
  const sink = new BlobBackupSink();
  await writeBackup(storage, sink, { password: 'عبارة مرور اختبار طويلة', backupId: 'b1', createdAt: T, appVersion: 't', schemaVersion: 7, iterations: 1000 });
  const blob = sink.toBlob();

  const staging = new DexieTemporaryStore(`staging-${n}`);
  await staging.reset();
  await readBackup(blobByteSource(blob), 'عبارة مرور اختبار طويلة', staging, { kdfBounds: { min: 1000, max: 10_000_000 } });
  const staged = await staging.readStores();
  for (const s of TEXT_STORES) assert.equal(staged.stores[s].length, await src.table(s).count(), s);

  const dst = freshDb(); await dst.open();
  await dst.persons.add({ id: 'old', fullName: 'قديم', status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null });
  const target = new DexieBackupStorage(dst);
  await target.putBlobIfAbsent('f1', new Uint8Array([1, 2, 3, 4]));
  await target.replaceTextStores(staged.stores, staged.blobIds);
  assert.deepEqual((await dst.persons.toArray()).map((p) => p.id), ['p1']);
  await staging.discard();
});

test('فشل الاستبدال (مرفق مطلوب مفقود) يتراجع ولا يفقد بيانات الوجهة', async () => {
  const src = freshDb(); await src.open(); await seed(src);
  const snap = await new DexieBackupStorage(src).readSnapshot();
  const dst = freshDb(); await dst.open();
  await dst.persons.add({ id: 'old', fullName: 'قديم', status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null });
  await assert.rejects(new DexieBackupStorage(dst).replaceTextStores(snap.stores, ['f1']), ConflictError);
  assert.deepEqual((await dst.persons.toArray()).map((p) => p.id), ['old']);
});

test('فشل في منتصف الكتابة (مفتاح مكرر) يلغي المعاملة كلها', async () => {
  const src = freshDb(); await src.open(); await seed(src);
  const snap = await new DexieBackupStorage(src).readSnapshot();
  snap.stores.services.push(snap.stores.services[0]); // معرّف مكرر يفشل bulkAdd بعد أن مُسحت المخازن
  const dst = freshDb(); await dst.open();
  await dst.persons.add({ id: 'old', fullName: 'قديم', status: 'active', createdAt: T, createdBy: null, updatedAt: T, updatedBy: null });
  await dst.fileBlobs.add({ id: 'f1', data: new Uint8Array([1]) });
  await assert.rejects(new DexieBackupStorage(dst).replaceTextStores(snap.stores, ['f1']));
  assert.deepEqual((await dst.persons.toArray()).map((p) => p.id), ['old']);
});

test('تنظيف المرفقات اليتيمة لا يمس المرفق المرجعي', async () => {
  const db = freshDb(); await db.open(); await seed(db);
  await db.fileBlobs.add({ id: 'orphan', data: new Uint8Array([9]) });
  assert.equal(await new DexieBackupStorage(db).sweepOrphanBlobs(), 1);
  assert.deepEqual((await db.fileBlobs.toCollection().primaryKeys()).sort(), ['f1']);
});
