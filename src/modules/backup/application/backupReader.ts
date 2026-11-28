import { BackupDecryptionError, BackupFormatError } from '../../../shared/errors/appErrors.ts';
import { MAX_FILE_SIZE_BYTES } from '../../../shared/files/fileValidation.ts';
import { deriveBackupKey, fromBase64, openFrame, sha256, sha256Hex } from '../../../shared/security/backupCipher.ts';
import { hashStoreRows } from '../domain/backupIntegrity.ts';
import {
  BACKUP_MAGIC, DEFAULT_KDF_BOUNDS, FRAME_BLOB, FRAME_END, FRAME_ROWS, MAX_FRAME_CIPHER_BYTES, MAX_HEADER_BYTES, SUPPORTED_FORMAT_VERSIONS,
  parseHeader, parseManifest, type BackupHeader, type BackupManifest, type BackupSummary, type KdfBounds,
} from '../domain/backupFormat.ts';
import type { BackupByteSource, BackupConsumer } from '../domain/backupPorts.ts';
import { BACKUP_STORE_KEYS, textStoresForSchema, type TextStoreName } from '../domain/backupStores.ts';
import { concat, decodeFrame, decodeJsonBody } from './backupFrames.ts';

export interface ReadBackupOptions {
  kdfBounds?: KdfBounds;
}
export interface ReadBackup {
  header: BackupHeader;
  manifest: BackupManifest;
  summary: BackupSummary;
}

const bad = (m: string): never => { throw new BackupFormatError(m); };
const TRUNCATED = 'ملف النسخة ناقص أو مبتور.';
const TAMPERED = 'ملف النسخة تالف أو جرى العبث به (فشل التحقق من سلامة الإطار).';

async function readExact(src: BackupByteSource, offset: number, length: number): Promise<Uint8Array> {
  if (offset + length > src.size) return bad(TRUNCATED);
  const data = await src.read(offset, length);
  if (data.length !== length) return bad(TRUNCATED);
  return data;
}

/**
 * يقرأ النسخة إطارًا إطارًا (دون تحميل الملف كاملًا) ويمرّر المحتوى للمستهلك. لا يلمس القاعدة الحية.
 * كلمة المرور الخاطئة تُميَّز من العبث لأن أول إطار يثبت المفتاح: فشل الإطار 0 ← خطأ فك تشفير، وفشل ما بعده ← تلف.
 * يتحقق من: السحر والإصدار والحدود الآمنة للاشتقاق، توثيق كل إطار (الترتيب والنهاية)، ترتيب المخازن، تسلسل قطع كل مرفق،
 * حجم المرفق وتجزئته، عدم تكرار المعرّفات، ومطابقة المانيفست (أعداد وتجزئات المخازن وقائمة المرفقات).
 */
export async function readBackup(src: BackupByteSource, password: string, consumer: BackupConsumer, opts: ReadBackupOptions = {}): Promise<ReadBackup> {
  const fixed = await readExact(src, 0, 10).catch(() => bad('الملف ليس نسخة احتياطية صالحة.'));
  for (let i = 0; i < BACKUP_MAGIC.length; i++) if (fixed[i] !== BACKUP_MAGIC[i]) return bad('الملف ليس نسخة احتياطية من هذا النظام.');
  const view = new DataView(fixed.buffer, fixed.byteOffset, fixed.byteLength);
  const formatVersion = view.getUint16(4);
  if (!SUPPORTED_FORMAT_VERSIONS.includes(formatVersion)) return bad('إصدار تنسيق النسخة الاحتياطية غير مدعوم في هذا الإصدار من النظام.');
  const headerLen = view.getUint32(6);
  if (headerLen === 0 || headerLen > MAX_HEADER_BYTES) return bad('ترويسة النسخة غير صالحة.');
  const headerBytes = await readExact(src, 10, headerLen);
  let headerJson: unknown;
  try { headerJson = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(headerBytes)); } catch { return bad('ترويسة النسخة غير صالحة.'); }
  const header = parseHeader(headerJson, opts.kdfBounds ?? DEFAULT_KDF_BOUNDS);
  if (header.formatVersion !== formatVersion) return bad('ترويسة النسخة لا تطابق إصدار التنسيق.');
  // مخازن النسخة تحددها نسخة المخطط المدوَّنة في الترويسة (بادئة الترتيب الحالي للإصدارات الأقدم).
  const TEXT_STORES = textStoresForSchema(header.schemaVersion);

  const headerHash = await sha256(headerBytes);
  const salt = fromBase64(header.kdf.salt);
  const ivPrefix = fromBase64(header.cipher.ivPrefix);
  const key = await deriveBackupKey(password, salt, header.kdf.iterations);

  let offset = 10 + headerLen;
  let index = 0;
  let storeIdx = 0;
  let storeRows: unknown[] = [];
  let storeSeq = -1;
  let started = false;
  let storesDone = false;
  const counts = {} as Record<TextStoreName, number>;
  const hashes = {} as Record<TextStoreName, string>;
  const seenKeys = new Set<string>();
  const seenBlobs = new Set<string>();
  const blobsRead: { id: string; size: number; sha256: string }[] = [];
  let curBlob: { id: string; nextSeq: number; chunks: Uint8Array[]; total: number } | null = null;
  let manifest: BackupManifest | null = null;

  const finishStore = async () => {
    const s = TEXT_STORES[storeIdx]!;
    counts[s] = storeRows.length;
    hashes[s] = await hashStoreRows(s, storeRows);
    storeRows = [];
    seenKeys.clear();
    storeSeq = -1;
  };

  for (;;) {
    const prefix = await readExact(src, offset, 5);
    const cipherLen = new DataView(prefix.buffer, prefix.byteOffset, 5).getUint32(0);
    const isFinal = prefix[4] === 1;
    if (prefix[4] !== 0 && prefix[4] !== 1) return bad(TAMPERED);
    if (cipherLen < 16 || cipherLen > MAX_FRAME_CIPHER_BYTES) return bad('إطار بحجم غير صالح.');
    const cipher = await readExact(src, offset + 5, cipherLen);
    offset += 5 + cipherLen;

    let plain: Uint8Array;
    try {
      plain = await openFrame(key, ivPrefix, headerHash, index, isFinal, cipher);
    } catch {
      if (index === 0) throw new BackupDecryptionError('تعذّر فك التشفير: كلمة المرور غير صحيحة أو الملف تالف.');
      return bad(TAMPERED);
    }
    index += 1;

    let frame: { type: number; meta: unknown; body: Uint8Array };
    try { frame = decodeFrame(plain); } catch { return bad(TAMPERED); }
    const meta = (typeof frame.meta === 'object' && frame.meta !== null ? frame.meta : {}) as Record<string, unknown>;

    if (frame.type === FRAME_ROWS) {
      if (storesDone || curBlob) return bad('ترتيب الإطارات غير صالح.');
      const store = meta['store'];
      const seq = meta['seq'];
      if (typeof store !== 'string' || typeof seq !== 'number') return bad('إطار صفوف غير صالح.');
      if (!started) {
        if (store !== TEXT_STORES[0]) return bad('ترتيب المخازن غير صالح.');
        started = true;
      } else if (store !== TEXT_STORES[storeIdx]) {
        if (store !== TEXT_STORES[storeIdx + 1]) return bad(`المخزن ${TEXT_STORES[storeIdx + 1] ?? ''} مفقود أو الترتيب غير صالح.`);
        await finishStore();
        storeIdx += 1;
      }
      if (seq !== storeSeq + 1) return bad('تسلسل دفعات الصفوف غير صالح.');
      storeSeq = seq;
      let rows: unknown;
      try { rows = decodeJsonBody(frame.body); } catch { return bad(TAMPERED); }
      if (!Array.isArray(rows)) return bad('إطار صفوف غير صالح.');
      const st = TEXT_STORES[storeIdx]!;
      for (const r of rows) {
        const k = typeof r === 'object' && r !== null ? (r as Record<string, unknown>)[BACKUP_STORE_KEYS[st]] : undefined;
        if (typeof k !== 'string' || k === '') return bad(`صف بلا مفتاح أساسي في ${st}.`);
        if (seenKeys.has(k)) return bad(`معرّف مكرر في ${st}.`);
        seenKeys.add(k);
      }
      await consumer.putRows(st, rows);
      for (const r of rows) storeRows.push(r);
    } else if (frame.type === FRAME_BLOB) {
      if (!storesDone) {
        if (!started || storeIdx !== TEXT_STORES.length - 1) return bad(`المخزن ${TEXT_STORES[started ? storeIdx + 1 : 0] ?? ''} مفقود من النسخة.`);
        await finishStore();
        storesDone = true;
      }
      const id = meta['id'];
      const seq = meta['seq'];
      if (typeof id !== 'string' || id === '' || typeof seq !== 'number' || typeof meta['last'] !== 'boolean') return bad('إطار مرفق غير صالح.');
      if (!curBlob) {
        if (seq !== 0) return bad('تسلسل قطع المرفق غير صالح.');
        if (seenBlobs.has(id)) return bad('مرفق مكرر في النسخة.');
        seenBlobs.add(id);
        curBlob = { id, nextSeq: 0, chunks: [], total: 0 };
      }
      if (curBlob.id !== id || curBlob.nextSeq !== seq) return bad('تسلسل قطع المرفق غير صالح.');
      curBlob.nextSeq += 1;
      curBlob.total += frame.body.length;
      if (curBlob.total > MAX_FILE_SIZE_BYTES) return bad('مرفق يتجاوز الحد الأقصى المسموح.');
      curBlob.chunks.push(frame.body);
      if (meta['last'] === true) {
        const data = concat(curBlob.chunks);
        const size = meta['size'];
        const hash = meta['sha256'];
        if (size !== data.length) return bad('حجم المرفق لا يطابق المسجَّل.');
        const actual = await sha256Hex(data);
        if (typeof hash !== 'string' || hash !== actual) return bad('تجزئة المرفق لا تطابق المسجَّل: المرفق تالف.');
        await consumer.putBlob(id, data);
        blobsRead.push({ id, size: data.length, sha256: actual });
        curBlob = null;
      }
    } else if (frame.type === FRAME_END) {
      if (!isFinal || curBlob) return bad('ترتيب الإطارات غير صالح.');
      if (!storesDone) {
        if (!started || storeIdx !== TEXT_STORES.length - 1) return bad(`المخزن ${TEXT_STORES[started ? storeIdx + 1 : 0] ?? ''} مفقود من النسخة.`);
        await finishStore();
        storesDone = true;
      }
      manifest = parseManifest(frame.meta, TEXT_STORES);
    } else {
      return bad('نوع إطار غير معروف.');
    }

    if (isFinal) {
      if (frame.type !== FRAME_END) return bad(TRUNCATED);
      if (offset !== src.size) return bad('بيانات زائدة بعد نهاية النسخة.');
      break;
    }
    if (frame.type === FRAME_END) return bad('إطار النهاية غير موسوم كأخير.');
  }

  if (!manifest) return bad(TRUNCATED);
  for (const s of TEXT_STORES) {
    if (manifest.storeCounts[s] !== counts[s]) return bad(`عدد الصفوف في ${s} لا يطابق المانيفست.`);
    if (manifest.storeHashes[s] !== hashes[s]) return bad(`تجزئة المخزن ${s} لا تطابق المانيفست.`);
  }
  if (manifest.blobs.length !== blobsRead.length) return bad('قائمة المرفقات لا تطابق المانيفست.');
  const byId = new Map(manifest.blobs.map((b) => [b.id, b]));
  for (const b of blobsRead) {
    const m = byId.get(b.id);
    if (!m || m.size !== b.size || m.sha256 !== b.sha256) return bad('قائمة المرفقات لا تطابق المانيفست.');
  }
  const summary: BackupSummary = {
    backupId: header.backupId,
    createdAt: header.createdAt,
    formatVersion: header.formatVersion,
    schemaVersion: header.schemaVersion,
    appVersion: header.appVersion,
    fileSize: src.size,
    storeCounts: manifest.storeCounts,
    blobCount: blobsRead.length,
    blobBytes: blobsRead.reduce((n, b) => n + b.size, 0),
  };
  return { header, manifest, summary };
}
