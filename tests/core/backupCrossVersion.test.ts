import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBackup } from '../../src/modules/backup/application/backupReader.ts';
import { decodeFrame, encodeFrame, u32, concat } from '../../src/modules/backup/application/backupFrames.ts';
import { FRAME_END, FRAME_ROWS } from '../../src/modules/backup/domain/backupFormat.ts';
import { TEXT_STORES, textStoresForSchema } from '../../src/modules/backup/domain/backupStores.ts';
import { deriveBackupKey, fromBase64, openFrame, sealFrame, sha256 } from '../../src/shared/security/backupCipher.ts';
import { BACKUP_PW, GM_PW, TEST_KDF, createBackupContainer } from '../support/backupContainer.ts';
import { CaptureConsumer, makeBackup, parseLayout, srcOf } from '../support/backupBytes.ts';

const V3_STORES = textStoresForSchema(3);
const NEW_IN_V4 = TEXT_STORES.filter((s) => !V3_STORES.includes(s)); // مخازن v4 وv5 وv6 وv7 معًا

/** يحوّل نسخة v4 إلى ملف v3 حقيقي البنية: ترويسة schemaVersion=3، بلا إطارات مخازن v4، ومانيفست بلاها. */
async function toV3File(bytes: Uint8Array): Promise<Uint8Array> {
  const { headerEnd, frames } = parseLayout(bytes);
  const headerBytes = bytes.subarray(10, headerEnd);
  const header = JSON.parse(new TextDecoder().decode(headerBytes)) as Record<string, unknown> & { kdf: { salt: string; iterations: number }; cipher: { ivPrefix: string } };
  header.schemaVersion = 3;
  const newHeaderBytes = new TextEncoder().encode(JSON.stringify(header));
  const oldHash = await sha256(headerBytes);
  const newHash = await sha256(newHeaderBytes);
  const key = await deriveBackupKey(BACKUP_PW, fromBase64(header.kdf.salt), header.kdf.iterations);
  const ivPrefix = fromBase64(header.cipher.ivPrefix);
  const out: Uint8Array[] = [bytes.subarray(0, 6), u32(newHeaderBytes.length), newHeaderBytes];
  let readIndex = 0;
  let writeIndex = 0;
  for (const f of frames) {
    const plain = await openFrame(key, ivPrefix, oldHash, readIndex, f.final, bytes.subarray(f.offset + 5, f.end));
    readIndex += 1;
    const dec = decodeFrame(plain);
    if (dec.type === FRAME_ROWS && NEW_IN_V4.includes((dec.meta as { store: string }).store as never)) continue;
    if (dec.type === FRAME_END) {
      const meta = dec.meta as { storeCounts: Record<string, number>; storeHashes: Record<string, string> };
      for (const s of NEW_IN_V4) { delete meta.storeCounts[s]; delete meta.storeHashes[s]; }
    }
    const cipher = await sealFrame(key, ivPrefix, newHash, writeIndex, f.final, encodeFrame(dec.type, dec.meta, dec.body));
    writeIndex += 1;
    out.push(u32(cipher.length), Uint8Array.of(f.final ? 1 : 0), cipher);
  }
  return concat(out);
}

test('نسخة v3 قديمة تُقرأ على تطبيق v4: المخازن الأربعة عشر كلها تصل، وبلا مخازن v4', async () => {
  assert.equal(V3_STORES.length, 14);
  assert.equal(NEW_IN_V4.length, 14);
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const v3bytes = await toV3File(await makeBackup(bc));
  const cap = new CaptureConsumer();
  const r = await readBackup(srcOf(v3bytes), BACKUP_PW, cap, { kdfBounds: TEST_KDF.bounds });
  assert.equal(r.summary.schemaVersion, 3);
  for (const s of V3_STORES) assert.equal((cap.rows[s] ?? []).length, bc.c.db.table(s).size, s);
  for (const s of NEW_IN_V4) assert.equal(cap.rows[s], undefined, s);
});

test('استعادة نسخة v3 كاملة على v4: البيانات ترجع ومخازن v4 الجديدة تبقى فارغة صالحة', async () => {
  const bc = await createBackupContainer();
  const w = await bc.seedWorld();
  const v3bytes = await toV3File(await makeBackup(bc));
  const personsAtBackup = bc.c.db.table('persons').size;
  // غيّر شيئًا بعد النسخة ليُستبدل بالاستعادة
  const late = await bc.c.seedPerson('شخص بعد النسخة');
  const preview = await bc.backup.prepareRestore(bc.gm, srcOf(v3bytes), BACKUP_PW);
  assert.equal(preview.summary.schemaVersion, 3);
  await bc.backup.createSafetyBackup(bc.gm, { password: 'نسخة أمان اختبارية 123', confirmPassword: 'نسخة أمان اختبارية 123' });
  const result = await bc.backup.commitRestore(bc.gm, { restoreId: preview.restoreId, accountPassword: GM_PW, confirmed: true, safetyBackupAcknowledged: true });
  assert.equal(result.auditRecorded, true);
  assert.equal(bc.c.db.table('persons').size, personsAtBackup); // أُضيف بعد النسخة أُزيل
  assert.ok(bc.c.db.all('persons').some((p) => (p as { id: string }).id === w.p1.personId));
  assert.ok(!bc.c.db.all('persons').some((p) => (p as { id: string }).id === late.personId));
  for (const s of NEW_IN_V4) assert.equal(bc.c.db.table(s).size, 0, s);
  const again = await bc.relogin();
  assert.ok(again.sessionId);
});
