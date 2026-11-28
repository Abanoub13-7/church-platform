import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBackup } from '../../src/modules/backup/application/backupReader.ts';
import { FRAME_BLOB, FRAME_END, FRAME_ROWS, CHUNK_BYTES } from '../../src/modules/backup/domain/backupFormat.ts';
import { TEXT_STORES } from '../../src/modules/backup/domain/backupStores.ts';
import { AppError, BackupDecryptionError, BackupFormatError } from '../../src/shared/errors/appErrors.ts';
import { BACKUP_PW, TEST_KDF, createBackupContainer, largePdf } from '../support/backupContainer.ts';
import { CaptureConsumer, cat, makeBackup, parseLayout, reseal, srcOf } from '../support/backupBytes.ts';

const opts = { kdfBounds: TEST_KDF.bounds };
const read = (bytes: Uint8Array, pw = BACKUP_PW, o = opts) => readBackup(srcOf(bytes), pw, new CaptureConsumer(), o);

test('نسخة كاملة: ذهاب وإياب لكل المخازن النصية والمرفقات', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const bytes = await makeBackup(bc);
  const cap = new CaptureConsumer();
  const r = await readBackup(srcOf(bytes), BACKUP_PW, cap, opts);
  assert.equal(TEXT_STORES.length, 28);
  for (const s of TEXT_STORES) assert.equal((cap.rows[s] ?? []).length, bc.c.db.table(s).size, s);
  assert.equal(cap.blobs.size, 2);
  for (const [id, data] of cap.blobs) assert.deepEqual(data, (bc.c.db.read('fileBlobs', id) as { data: Uint8Array }).data);
  assert.equal(r.summary.formatVersion, 1);
  assert.equal(r.summary.schemaVersion, 7);
  assert.equal(r.header.kdf.name, 'PBKDF2-SHA256');
  assert.equal(r.header.cipher.name, 'AES-256-GCM');
  assert.deepEqual([...bytes.subarray(0, 4)], [0x43, 0x50, 0x42, 0x4b]);
});

test('الملف مشفّر: لا يظهر اسم مستخدم ولا كلمة مرور ولا اسم شخص بنص صريح', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const text = Buffer.from(await makeBackup(bc)).toString('latin1');
  for (const needle of ['gm-one', 'secretary1', BACKUP_PW, 'correct-horse-1']) assert.ok(!text.includes(needle), needle);
  const utf8 = Buffer.from(await makeBackup(bc)).toString('utf8');
  assert.ok(!utf8.includes('مخدوم أول'));
});

test('كلمة مرور خاطئة تُرفض بخطأ فك تشفير', async () => {
  const bc = await createBackupContainer();
  const bytes = await makeBackup(bc);
  await assert.rejects(read(bytes, 'كلمة مرور خاطئة تمامًا'), BackupDecryptionError);
});

test('كل نسخة بملح وIV مختلفين (نفس البيانات تعطي ملفين مختلفين)', async () => {
  const bc = await createBackupContainer();
  const a = await makeBackup(bc);
  const b = await makeBackup(bc);
  assert.notDeepEqual(a, b);
});

test('العبث بإطار، بالترويسة، بترتيب الإطارات، أو بعلم الأخير يُرفض', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const bytes = await makeBackup(bc);
  const { frames, headerEnd } = parseLayout(bytes);
  const flip = (i: number) => { const c = bytes.slice(); c[i] = c[i]! ^ 0xff; return c; };
  await assert.rejects(read(flip(frames[3]!.offset + 20)), BackupFormatError);
  await assert.rejects(read(flip(headerEnd - 5)), AppError);
  const swapped = cat(bytes.subarray(0, frames[1]!.offset), bytes.subarray(frames[2]!.offset, frames[2]!.end), bytes.subarray(frames[1]!.offset, frames[1]!.end), bytes.subarray(frames[2]!.end));
  await assert.rejects(read(swapped), BackupFormatError);
  const dup = cat(bytes.subarray(0, frames[2]!.end), bytes.subarray(frames[2]!.offset));
  await assert.rejects(read(dup), BackupFormatError);
  const last = frames[frames.length - 1]!;
  await assert.rejects(read(flip(last.offset + 4)), BackupFormatError);
});

test('البتر وبيانات زائدة وحذف الإطار الأخير', async () => {
  const bc = await createBackupContainer();
  const bytes = await makeBackup(bc);
  const { frames } = parseLayout(bytes);
  await assert.rejects(read(bytes.subarray(0, bytes.length - 10)), BackupFormatError);
  await assert.rejects(read(bytes.subarray(0, frames[frames.length - 1]!.offset)), BackupFormatError);
  await assert.rejects(read(cat(bytes, new Uint8Array([1, 2, 3]))), BackupFormatError);
  await assert.rejects(read(new Uint8Array(0)), BackupFormatError);
  await assert.rejects(read(bytes.subarray(0, 6)), BackupFormatError);
});

test('ملف غير معروف أو إصدار تنسيق غير مدعوم يُرفض برسالة واضحة', async () => {
  const bc = await createBackupContainer();
  const bytes = await makeBackup(bc);
  const notBackup = bytes.slice(); notBackup[0] = 0x00;
  await assert.rejects(read(notBackup), BackupFormatError);
  const future = bytes.slice(); future[4] = 0; future[5] = 9;
  await assert.rejects(read(future), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('غير مدعوم'));
  await assert.rejects(read(new TextEncoder().encode('هذا ملف نصي عادي وليس نسخة احتياطية')), BackupFormatError);
});

test('معاملات الاشتقاق خارج الحدود الآمنة تُرفض قبل أي اشتقاق', async () => {
  const bc = await createBackupContainer();
  const bytes = await makeBackup(bc);
  // الحد الأدنى الافتراضي (600000) يرفض نسخة الاختبار ذات 1000 تكرار.
  await assert.rejects(read(bytes, BACKUP_PW, {} as typeof opts & { kdfBounds: never }), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('الحدود الآمنة'));
  const { headerEnd } = parseLayout(bytes);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(10, headerEnd)));
  header.kdf.iterations = 999_999_999;
  const hb = new TextEncoder().encode(JSON.stringify(header));
  const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, hb.length);
  const forged = cat(bytes.subarray(0, 6), len, hb, bytes.subarray(headerEnd));
  await assert.rejects(read(forged), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('الحدود الآمنة'));
});

test('فقدان مخزن كامل من الملف يُرفض (حتى لو أُعيد توثيق الإطارات)', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const bytes = await makeBackup(bc);
  const noPersons = await reseal(bytes, BACKUP_PW, (fr) => fr.filter((f) => !(f.type === FRAME_ROWS && f.meta['store'] === 'persons')));
  await assert.rejects(read(noPersons), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('persons'));
  const noLast = await reseal(bytes, BACKUP_PW, (fr) => fr.filter((f) => !(f.type === FRAME_ROWS && f.meta['store'] === 'personMerges')));
  await assert.rejects(read(noLast), BackupFormatError);
});

test('المانيفست: عدد أو تجزئة غير مطابقة، وصف مكرر المعرّف', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const bytes = await makeBackup(bc);
  const badCount = await reseal(bytes, BACKUP_PW, (fr) => fr.map((f) => (f.type === FRAME_END ? { ...f, meta: { ...f.meta, storeCounts: { ...(f.meta['storeCounts'] as object), persons: 99 } } } : f)));
  await assert.rejects(read(badCount), BackupFormatError);
  const badHash = await reseal(bytes, BACKUP_PW, (fr) => fr.map((f) => (f.type === FRAME_END ? { ...f, meta: { ...f.meta, storeHashes: { ...(f.meta['storeHashes'] as object), services: 'a'.repeat(64) } } } : f)));
  await assert.rejects(read(badHash), BackupFormatError);
  const dupRow = await reseal(bytes, BACKUP_PW, (fr) => {
    const out = fr.slice();
    const i = out.findIndex((f) => f.type === FRAME_ROWS && f.meta['store'] === 'services');
    const rows = JSON.parse(new TextDecoder().decode(out[i]!.body));
    out[i] = { ...out[i]!, body: new TextEncoder().encode(JSON.stringify([...rows, rows[0]])) };
    return out;
  });
  await assert.rejects(read(dupRow), BackupFormatError);
});

test('مرفق كبير: قطع ≤1MB، حجم الإطار محدود، ذهاب وإياب مطابق بايتًا ببايت', async () => {
  const bc = await createBackupContainer();
  const { fileIds } = await bc.seedWorld({ largeBlob: 3_500_000 });
  const bytes = await makeBackup(bc);
  const { frames } = parseLayout(bytes);
  assert.ok(frames.every((f) => f.cipherLen <= CHUNK_BYTES + 4096), 'لا إطار يتجاوز قطعة واحدة');
  const cap = new CaptureConsumer();
  await readBackup(srcOf(bytes), BACKUP_PW, cap, opts);
  assert.deepEqual(cap.blobs.get(fileIds[2]!), largePdf(3_500_000));
  assert.ok(frames.length >= 4 + 14);
});

test('تلف بيانات مرفق: بايت في قطعة، قطعة محذوفة، تجزئة أو حجم خاطئ', async () => {
  const bc = await createBackupContainer();
  const { fileIds } = await bc.seedWorld({ largeBlob: 3_500_000 });
  const bytes = await makeBackup(bc);
  const blobFrames = (await reseal(bytes, BACKUP_PW, (f) => f)) && parseLayout(bytes).frames.slice(14);
  const mid = blobFrames[blobFrames.length - 3]!;
  const c = bytes.slice(); c[mid.offset + 5 + 100] = c[mid.offset + 5 + 100]! ^ 1;
  await assert.rejects(read(c), BackupFormatError);

  const dropChunk = await reseal(bytes, BACKUP_PW, (fr) => { const idx = fr.findIndex((f) => f.type === FRAME_BLOB && f.meta['id'] === fileIds[2] && f.meta['seq'] === 1); return fr.filter((_, i) => i !== idx); });
  await assert.rejects(read(dropChunk), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('تسلسل'));

  const badSha = await reseal(bytes, BACKUP_PW, (fr) => fr.map((f) => (f.type === FRAME_BLOB && f.meta['last'] === true && f.meta['id'] === fileIds[0] ? { ...f, meta: { ...f.meta, sha256: 'b'.repeat(64) } } : f)));
  await assert.rejects(read(badSha), (e: unknown) => e instanceof BackupFormatError && e.userMessage.includes('تجزئة'));

  const badBody = await reseal(bytes, BACKUP_PW, (fr) => fr.map((f) => (f.type === FRAME_BLOB && f.meta['id'] === fileIds[0] ? { ...f, body: new Uint8Array([1, 2, 3]) } : f)));
  await assert.rejects(read(badBody), BackupFormatError);
});
