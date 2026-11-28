import { ConflictError } from '../../../shared/errors/appErrors.ts';
import { deriveBackupKey, randomBytes, sealFrame, sha256, sha256Hex, toBase64 } from '../../../shared/security/backupCipher.ts';
import { hashStoreRows } from '../domain/backupIntegrity.ts';
import {
  BACKUP_FORMAT_NAME, BACKUP_FORMAT_VERSION, BACKUP_MAGIC, CHUNK_BYTES, CIPHER_NAME, FRAME_BLOB, FRAME_END, FRAME_ROWS, IV_PREFIX_BYTES, KDF_MIN_ITERATIONS,
  KDF_NAME, ROWS_BATCH_TARGET_BYTES, SALT_BYTES, type BackupHeader, type BackupManifest, type ManifestBlob,
} from '../domain/backupFormat.ts';
import type { BackupSink, LiveBackupStorage } from '../domain/backupPorts.ts';
import { TEXT_STORES, type TextStoreName } from '../domain/backupStores.ts';
import { assertBackupContent } from '../domain/backupValidation.ts';
import { concat, encodeFrame, encodeJsonBody, u16, u32 } from './backupFrames.ts';

export interface WriteBackupOptions {
  password: string;
  backupId: string;
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  /** افتراضيًا الحد الأدنى الآمن؛ تُحقن قيمة أقل في الاختبارات فقط. */
  iterations?: number;
}

export interface WrittenBackup {
  header: BackupHeader;
  manifest: BackupManifest;
  bytesWritten: number;
}

/**
 * يكتب النسخة تدفقيًا: ترويسة ← إطارات صفوف المخازن النصية ← إطارات المرفقات (قطع 1MB، مرفق واحد في الذاكرة في كل مرة) ← إطار النهاية بالمانيفست.
 * لا يكتب نسخة لا يمكن استعادتها: محتوى اللقطة يُتحقق منه بالقواعد نفسها المستخدمة عند الاستعادة قبل أي كتابة.
 */
export async function writeBackup(source: LiveBackupStorage, sink: BackupSink, opts: WriteBackupOptions): Promise<WrittenBackup> {
  const snapshot = await source.readSnapshot();

  // قياس أحجام المرفقات أولًا (مرفق واحد في كل مرة) للتحقق الكامل من الاتساق قبل كتابة أي بايت.
  const blobEntries: ManifestBlob[] = [];
  for (const id of snapshot.blobIds) {
    const data = await source.readBlob(id);
    if (!data) throw new ConflictError('مرفق مسجَّل غير موجود أثناء إنشاء النسخة؛ أُلغيت العملية.');
    blobEntries.push({ id, size: data.length, sha256: await sha256Hex(data) });
  }
  assertBackupContent(snapshot.stores, blobEntries.map((b) => ({ id: b.id, size: b.size })), opts.createdAt);

  const storeCounts = {} as Record<TextStoreName, number>;
  const storeHashes = {} as Record<TextStoreName, string>;
  for (const s of TEXT_STORES) {
    storeCounts[s] = snapshot.stores[s].length;
    storeHashes[s] = await hashStoreRows(s, snapshot.stores[s]);
  }

  const iterations = opts.iterations ?? KDF_MIN_ITERATIONS;
  const salt = randomBytes(SALT_BYTES);
  const ivPrefix = randomBytes(IV_PREFIX_BYTES);
  const header: BackupHeader = {
    format: BACKUP_FORMAT_NAME,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: opts.schemaVersion,
    createdAt: opts.createdAt,
    appVersion: opts.appVersion,
    backupId: opts.backupId,
    kdf: { name: KDF_NAME, iterations, salt: toBase64(salt) },
    cipher: { name: CIPHER_NAME, ivPrefix: toBase64(ivPrefix), tagBits: 128 },
    chunkBytes: CHUNK_BYTES,
  };
  const headerJson = new TextEncoder().encode(JSON.stringify(header));
  const headerHash = await sha256(headerJson);
  const key = await deriveBackupKey(opts.password, salt, iterations);

  let written = 0;
  const out = async (chunk: Uint8Array) => { await sink.write(chunk); written += chunk.length; };
  await out(concat([BACKUP_MAGIC, u16(BACKUP_FORMAT_VERSION), u32(headerJson.length), headerJson]));

  let index = 0;
  const emit = async (type: number, meta: unknown, body: Uint8Array, isFinal: boolean) => {
    const cipher = await sealFrame(key, ivPrefix, headerHash, index, isFinal, encodeFrame(type, meta, body));
    index += 1;
    await out(concat([u32(cipher.length), Uint8Array.of(isFinal ? 1 : 0), cipher]));
  };

  for (const store of TEXT_STORES) {
    const rows = snapshot.stores[store];
    let batch: unknown[] = [];
    let size = 0;
    let seq = 0;
    for (const row of rows) {
      const len = JSON.stringify(row).length;
      if (batch.length > 0 && size + len > ROWS_BATCH_TARGET_BYTES) {
        await emit(FRAME_ROWS, { store, seq: seq++ }, encodeJsonBody(batch), false);
        batch = [];
        size = 0;
      }
      batch.push(row);
      size += len;
    }
    // كل مخزن له إطار واحد على الأقل (حتى الفارغ) فيظهر غياب أي مخزن صراحةً.
    await emit(FRAME_ROWS, { store, seq }, encodeJsonBody(batch), false);
  }

  for (const entry of blobEntries) {
    const data = await source.readBlob(entry.id);
    if (!data || data.length !== entry.size || (await sha256Hex(data)) !== entry.sha256) {
      throw new ConflictError('تغيّر مرفق أثناء إنشاء النسخة؛ أُلغيت العملية.');
    }
    let seq = 0;
    let offset = 0;
    do {
      const chunk = data.subarray(offset, Math.min(offset + CHUNK_BYTES, data.length));
      offset += chunk.length;
      const last = offset >= data.length;
      await emit(FRAME_BLOB, last ? { id: entry.id, seq, last: true, size: entry.size, sha256: entry.sha256 } : { id: entry.id, seq, last: false }, chunk, false);
      seq += 1;
    } while (offset < data.length);
  }

  const manifest: BackupManifest = { storeCounts, storeHashes, blobs: blobEntries };
  await emit(FRAME_END, manifest, new Uint8Array(0), true);
  return { header, manifest, bytesWritten: written };
}
