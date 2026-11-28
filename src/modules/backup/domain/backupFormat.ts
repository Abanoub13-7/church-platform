import { BackupFormatError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { isIsoTimestamp } from '../../../shared/date-time/clock.ts';
import type { TextStoreName } from './backupStores.ts';

/** تنسيق cpbackup — الإصدار 1 (التوثيق الكامل في docs/12). */
export const BACKUP_FORMAT_NAME = 'cpbackup';
export const BACKUP_FORMAT_VERSION = 1;
export const SUPPORTED_FORMAT_VERSIONS: readonly number[] = [1];
export const SUPPORTED_SCHEMA_VERSIONS: readonly number[] = [3, 4, 5, 6, 7];
export const BACKUP_FILE_EXTENSION = '.cpbackup';
/** "CPBK" */
export const BACKUP_MAGIC = Uint8Array.of(0x43, 0x50, 0x42, 0x4b);

export const KDF_NAME = 'PBKDF2-SHA256';
export const CIPHER_NAME = 'AES-256-GCM';
export const KDF_MIN_ITERATIONS = 600_000;
export const KDF_MAX_ITERATIONS = 10_000_000;
export const SALT_BYTES = 32;
export const IV_PREFIX_BYTES = 4;
export const GCM_TAG_BYTES = 16;

export const CHUNK_BYTES = 1024 * 1024;
export const ROWS_BATCH_TARGET_BYTES = 1024 * 1024;
export const MAX_HEADER_BYTES = 16 * 1024;
export const MAX_FRAME_PLAIN_BYTES = 8 * 1024 * 1024;
export const MAX_FRAME_CIPHER_BYTES = MAX_FRAME_PLAIN_BYTES + GCM_TAG_BYTES;

export const FRAME_ROWS = 1;
export const FRAME_BLOB = 2;
export const FRAME_END = 3;

/** كلمة مرور النسخة (قرار معتمد): 12 حرفًا على الأقل، عبارات ومسافات مسموحة، بلا اشتراط تركيبة. */
export const BACKUP_PASSWORD_MIN_LENGTH = 12;
export const BACKUP_PASSWORD_MAX_LENGTH = 256;
export const BACKUP_PASSWORD_RULES_TEXT =
  `يجب ألا تقل كلمة مرور النسخة عن ${BACKUP_PASSWORD_MIN_LENGTH} حرفًا ولا تزيد على ${BACKUP_PASSWORD_MAX_LENGTH}. `
  + 'يمكنك استخدام عبارة مرور بمسافات؛ لا يلزم خلط حروف وأرقام ورموز. لا يمكن استرجاع النسخة إن نُسيت كلمة المرور.';

export function validateBackupPassword(password: string): void {
  const length = [...password].length;
  if (password.trim() === '' || length < BACKUP_PASSWORD_MIN_LENGTH) {
    throw new ValidationError(`كلمة مرور النسخة يجب ألا تقل عن ${BACKUP_PASSWORD_MIN_LENGTH} حرفًا.`);
  }
  if (length > BACKUP_PASSWORD_MAX_LENGTH) throw new ValidationError('كلمة مرور النسخة طويلة جدًا.');
}

export interface BackupHeader {
  format: typeof BACKUP_FORMAT_NAME;
  formatVersion: number;
  schemaVersion: number;
  createdAt: string;
  appVersion: string;
  backupId: string;
  kdf: { name: typeof KDF_NAME; iterations: number; salt: string };
  cipher: { name: typeof CIPHER_NAME; ivPrefix: string; tagBits: 128 };
  chunkBytes: number;
}

export interface ManifestBlob { id: string; size: number; sha256: string }
export interface BackupManifest {
  storeCounts: Record<TextStoreName, number>;
  storeHashes: Record<TextStoreName, string>;
  blobs: ManifestBlob[];
}

export interface BackupSummary {
  backupId: string;
  createdAt: string;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  fileSize: number;
  storeCounts: Record<TextStoreName, number>;
  blobCount: number;
  blobBytes: number;
}

export interface KdfBounds { min: number; max: number }
export const DEFAULT_KDF_BOUNDS: KdfBounds = { min: KDF_MIN_ITERATIONS, max: KDF_MAX_ITERATIONS };

const bad = (msg: string): never => { throw new BackupFormatError(msg); };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** يتحقق من الترويسة بعد فك JSON. أي نقص أو قيمة خارج الحدود الآمنة = رفض قبل أي اشتقاق مفتاح. */
export function parseHeader(raw: unknown, bounds: KdfBounds = DEFAULT_KDF_BOUNDS): BackupHeader {
  if (!isObj(raw) || raw['format'] !== BACKUP_FORMAT_NAME) return bad('الملف ليس نسخة احتياطية من هذا النظام.');
  const formatVersion = raw['formatVersion'];
  if (!isInt(formatVersion) || !SUPPORTED_FORMAT_VERSIONS.includes(formatVersion)) {
    return bad('إصدار تنسيق النسخة الاحتياطية غير مدعوم في هذا الإصدار من النظام.');
  }
  const schemaVersion = raw['schemaVersion'];
  if (!isInt(schemaVersion) || !SUPPORTED_SCHEMA_VERSIONS.includes(schemaVersion)) {
    return bad('إصدار قاعدة البيانات داخل النسخة غير متوافق مع هذا الإصدار من النظام.');
  }
  const createdAt = raw['createdAt'];
  if (typeof createdAt !== 'string' || !isIsoTimestamp(createdAt)) return bad('تاريخ إنشاء النسخة غير صالح.');
  if (!isStr(raw['appVersion']) || !isStr(raw['backupId'])) return bad('ترويسة النسخة ناقصة.');
  const kdf = raw['kdf'];
  if (!isObj(kdf) || kdf['name'] !== KDF_NAME) return bad('خوارزمية اشتقاق المفتاح غير مدعومة.');
  const iterations = kdf['iterations'];
  if (!isInt(iterations) || iterations < bounds.min || iterations > bounds.max) return bad('معاملات اشتقاق المفتاح خارج الحدود الآمنة.');
  if (!isStr(kdf['salt'])) return bad('ترويسة النسخة ناقصة.');
  const cipher = raw['cipher'];
  if (!isObj(cipher) || cipher['name'] !== CIPHER_NAME || cipher['tagBits'] !== 128 || !isStr(cipher['ivPrefix'])) return bad('خوارزمية التشفير غير مدعومة.');
  if (raw['chunkBytes'] !== CHUNK_BYTES) return bad('حجم القطعة غير مدعوم.');
  return raw as unknown as BackupHeader;
}

/** يتحقق من المانيفست (آخر إطار). */
export function parseManifest(raw: unknown, expectedStores: readonly string[]): BackupManifest {
  if (!isObj(raw)) return bad('مانيفست النسخة غير صالح.');
  const counts = raw['storeCounts'];
  const hashes = raw['storeHashes'];
  if (!isObj(counts) || !isObj(hashes)) return bad('مانيفست النسخة غير صالح.');
  for (const s of expectedStores) {
    if (!isInt(counts[s]) || typeof hashes[s] !== 'string' || !/^[0-9a-f]{64}$/.test(hashes[s] as string)) return bad(`مانيفست النسخة ناقص عند المخزن ${s}.`);
  }
  const blobs = raw['blobs'];
  if (!Array.isArray(blobs)) return bad('مانيفست النسخة غير صالح.');
  const seen = new Set<string>();
  for (const b of blobs) {
    if (!isObj(b) || !isStr(b['id']) || !isInt(b['size']) || typeof b['sha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(b['sha256'])) return bad('مانيفست المرفقات غير صالح.');
    if (seen.has(b['id'] as string)) return bad('معرّف مرفق مكرر في المانيفست.');
    seen.add(b['id'] as string);
  }
  return raw as unknown as BackupManifest;
}
