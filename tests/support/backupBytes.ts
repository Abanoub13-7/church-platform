import { decodeFrame, encodeFrame } from '../../src/modules/backup/application/backupFrames.ts';
import { writeBackup } from '../../src/modules/backup/application/backupWriter.ts';
import type { BackupByteSource, BackupConsumer } from '../../src/modules/backup/domain/backupPorts.ts';
import type { TextStoreName } from '../../src/modules/backup/domain/backupStores.ts';
import { blobByteSource, BlobBackupSink } from '../../src/shared/files/backupFiles.ts';
import { deriveBackupKey, fromBase64, openFrame, sealFrame, sha256 } from '../../src/shared/security/backupCipher.ts';
import { BACKUP_PW, TEST_KDF, type BackupContainer } from './backupContainer.ts';

export async function makeBackup(bc: BackupContainer, password = BACKUP_PW): Promise<Uint8Array> {
  const sink = new BlobBackupSink();
  await writeBackup(bc.storage, sink, { password, backupId: 'bk-1', createdAt: '2030-01-01T00:00:00.000Z', appVersion: 'test', schemaVersion: 7, iterations: TEST_KDF.iterations });
  return new Uint8Array(await sink.toBlob().arrayBuffer());
}
export const srcOf = (bytes: Uint8Array): BackupByteSource => blobByteSource(new Blob([bytes as BlobPart]));

export class CaptureConsumer implements BackupConsumer {
  rows: Partial<Record<TextStoreName, unknown[]>> = {};
  blobs = new Map<string, Uint8Array>();
  async putRows(s: TextStoreName, r: unknown[]) { (this.rows[s] ??= []).push(...r); }
  async putBlob(id: string, d: Uint8Array) { this.blobs.set(id, d); }
}

export interface RawFrame { offset: number; end: number; cipherLen: number; final: boolean }
export function parseLayout(bytes: Uint8Array): { headerEnd: number; headerLen: number; frames: RawFrame[] } {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = v.getUint32(6);
  const headerEnd = 10 + headerLen;
  const frames: RawFrame[] = [];
  let o = headerEnd;
  while (o < bytes.length) {
    const cipherLen = v.getUint32(o);
    const final = bytes[o + 4] === 1;
    frames.push({ offset: o, end: o + 5 + cipherLen, cipherLen, final });
    o += 5 + cipherLen;
  }
  return { headerEnd, headerLen, frames };
}
export const cat = (...p: Uint8Array[]) => { const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of p) { out.set(x, o); o += x.length; } return out; };

export interface PlainFrame { type: number; meta: Record<string, unknown>; body: Uint8Array }

/** يفك كل إطارات نسخة صالحة، يطبّق تحويلًا، ثم يعيد التشفير بالمفتاح والترويسة نفسيهما (لاختبار حالات منطقية لا تشفيرية). */
export async function reseal(bytes: Uint8Array, password: string, transform: (frames: PlainFrame[]) => PlainFrame[]): Promise<Uint8Array> {
  const { headerEnd, headerLen, frames } = parseLayout(bytes);
  const headerBytes = bytes.subarray(10, headerEnd);
  const header = JSON.parse(new TextDecoder().decode(headerBytes));
  const headerHash = await sha256(headerBytes);
  const key = await deriveBackupKey(password, fromBase64(header.kdf.salt), header.kdf.iterations);
  const ivPrefix = fromBase64(header.cipher.ivPrefix);
  const plain: PlainFrame[] = [];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i]!;
    const p = await openFrame(key, ivPrefix, headerHash, i, f.final, bytes.subarray(f.offset + 5, f.end));
    const d = decodeFrame(p);
    plain.push({ type: d.type, meta: d.meta as Record<string, unknown>, body: new Uint8Array(d.body) });
  }
  const next = transform(plain);
  const parts: Uint8Array[] = [bytes.subarray(0, headerEnd)];
  for (let i = 0; i < next.length; i++) {
    const final = i === next.length - 1;
    const c = await sealFrame(key, ivPrefix, headerHash, i, final, encodeFrame(next[i]!.type, next[i]!.meta, next[i]!.body));
    const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, c.length);
    parts.push(len, Uint8Array.of(final ? 1 : 0), c);
  }
  void headerLen;
  return cat(...parts);
}
