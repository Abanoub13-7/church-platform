/** ترميز محتوى الإطار قبل التشفير: [نوع:1][طول الميتا:4][ميتا JSON][جسم ثنائي]. */
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export function encodeFrame(type: number, meta: unknown, body: Uint8Array): Uint8Array<ArrayBuffer> {
  const metaBytes = enc.encode(JSON.stringify(meta));
  const out = new Uint8Array(5 + metaBytes.length + body.length);
  out[0] = type;
  new DataView(out.buffer).setUint32(1, metaBytes.length);
  out.set(metaBytes, 5);
  out.set(body, 5 + metaBytes.length);
  return out;
}

export function decodeFrame(plain: Uint8Array): { type: number; meta: unknown; body: Uint8Array } {
  if (plain.length < 5) throw new Error('إطار قصير');
  const type = plain[0]!;
  const metaLen = new DataView(plain.buffer, plain.byteOffset, plain.byteLength).getUint32(1);
  if (5 + metaLen > plain.length) throw new Error('ميتا الإطار تتجاوز حجمه');
  const meta: unknown = JSON.parse(dec.decode(plain.subarray(5, 5 + metaLen)));
  return { type, meta, body: plain.subarray(5 + metaLen) };
}

export function encodeJsonBody(value: unknown): Uint8Array<ArrayBuffer> {
  return enc.encode(JSON.stringify(value));
}
export function decodeJsonBody(body: Uint8Array): unknown {
  return JSON.parse(dec.decode(body));
}

export function u32(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n);
  return out;
}
export function u16(n: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(2);
  new DataView(out.buffer).setUint16(0, n);
  return out;
}
export function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
