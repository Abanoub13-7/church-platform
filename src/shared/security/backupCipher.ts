/**
 * أدوات تشفير النسخ الاحتياطي فوق Web Crypto فقط (لا مكتبات ولا تشفير مخترع):
 * PBKDF2-SHA256 ← مفتاح AES-256-GCM غير قابل للتصدير. كل إطار يُشفَّر بـ IV فريد (بادئة عشوائية للملف + عدّاد الإطار)
 * وبياناته المصادَقة (AAD) تربطه بالترويسة وبترتيبه وبكونه الأخير، فيُكشف الحذف والتبديل والتكرار والبتر.
 * ملاحظة: SHA-256 في Web Crypto غير تدفقي (digest يأخذ البيانات كاملة)، لذا تُحسب التجزئة لكل مرفق (حتى 20MB) وكل مخزن نصي على حدة.
 */
const subtle = (): SubtleCrypto => globalThis.crypto.subtle;
const enc = new TextEncoder();

export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(length));
}

export async function sha256(data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle().digest('SHA-256', data as BufferSource));
}

export function toHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  return toHex(await sha256(data));
}

export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function deriveBackupKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const base = await subtle().importKey('raw', enc.encode(password.normalize('NFKC')) as BufferSource, 'PBKDF2', false, ['deriveKey']);
  return subtle().deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

function indexBytes(index: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  view.setUint32(0, Math.floor(index / 2 ** 32));
  view.setUint32(4, index >>> 0);
  return out;
}

/** IV = بادئة عشوائية (4 بايت) + رقم الإطار (8 بايت): لا يتكرر مع المفتاح نفسه ما دام رقم الإطار فريدًا. */
export function frameIv(ivPrefix: Uint8Array, index: number): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(12);
  iv.set(ivPrefix, 0);
  iv.set(indexBytes(index), 4);
  return iv;
}

/** AAD = تجزئة الترويسة (32) + رقم الإطار (8) + علم الإطار الأخير (1). */
export function frameAad(headerHash: Uint8Array, index: number, isFinal: boolean): Uint8Array<ArrayBuffer> {
  const aad = new Uint8Array(41);
  aad.set(headerHash, 0);
  aad.set(indexBytes(index), 32);
  aad[40] = isFinal ? 1 : 0;
  return aad;
}

export async function sealFrame(key: CryptoKey, ivPrefix: Uint8Array, headerHash: Uint8Array, index: number, isFinal: boolean, plain: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const out = await subtle().encrypt(
    { name: 'AES-GCM', iv: frameIv(ivPrefix, index) as BufferSource, additionalData: frameAad(headerHash, index, isFinal) as BufferSource, tagLength: 128 },
    key,
    plain as BufferSource,
  );
  return new Uint8Array(out);
}

/** يرمي عند فشل التوثيق (كلمة مرور خاطئة أو عبث). المتصل يحدّد الرسالة. */
export async function openFrame(key: CryptoKey, ivPrefix: Uint8Array, headerHash: Uint8Array, index: number, isFinal: boolean, cipher: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const out = await subtle().decrypt(
    { name: 'AES-GCM', iv: frameIv(ivPrefix, index) as BufferSource, additionalData: frameAad(headerHash, index, isFinal) as BufferSource, tagLength: 128 },
    key,
    cipher as BufferSource,
  );
  return new Uint8Array(out);
}
