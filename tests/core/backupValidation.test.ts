import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findBackupIssues } from '../../src/modules/backup/domain/backupValidation.ts';
import { BACKUP_STORE_KEYS, BACKUP_STORE_NAMES, TEXT_STORES, type TextStores } from '../../src/modules/backup/domain/backupStores.ts';
import { SCHEMA_VERSIONS } from '../../src/infrastructure/database/indexeddb/schema.ts';
import { createBackupContainer } from '../support/backupContainer.ts';

async function world() {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const snap = await bc.storage.readSnapshot();
  const blobs = snap.blobIds.map((id) => ({ id, size: (bc.c.db.read('fileBlobs', id) as { data: Uint8Array }).data.length }));
  const now = '2030-06-01T00:00:00.000Z';
  const clone = () => structuredClone(snap.stores) as TextStores;
  return { snap, blobs, now, clone };
}
type Row = Record<string, unknown>;

test('كتالوج المخازن (29) يطابق schema.ts والمفاتيح الأساسية', () => {
  const merged: Record<string, string> = {};
  for (const v of SCHEMA_VERSIONS) Object.assign(merged, v.stores);
  assert.deepEqual(Object.keys(merged).sort(), [...BACKUP_STORE_NAMES].sort());
  assert.equal(BACKUP_STORE_NAMES.length, 29);
  assert.equal(TEXT_STORES.length, 28);
  for (const [name, def] of Object.entries(merged)) assert.equal(def.split(',')[0]!.trim().replace('&', ''), BACKUP_STORE_KEYS[name as keyof typeof BACKUP_STORE_KEYS], name);
});

test('بيانات سليمة بلا مشاكل', async () => {
  const w = await world();
  assert.deepEqual(findBackupIssues(w.snap.stores, w.blobs, w.now), []);
});

test('مخزن مفقود، علاقة مكسورة، تكرار اسم مستخدم، حقل ممنوع، قيمة غير صالحة', async () => {
  const w = await world();
  const missing = w.clone() as Partial<TextStores>; delete missing.persons;
  assert.ok(findBackupIssues(missing as TextStores, w.blobs, w.now).some((m) => m.includes('persons')));

  const fk = w.clone(); (fk.userAccounts[0] as Row)['personId'] = 'ghost';
  assert.ok(findBackupIssues(fk, w.blobs, w.now).some((m) => m.includes('personId')));

  const dup = w.clone(); (dup.userAccounts[1] as Row)['username'] = (dup.userAccounts[0] as Row)['username'];
  assert.ok(findBackupIssues(dup, w.blobs, w.now).some((m) => m.includes('username')));

  const pw = w.clone(); (pw.accountCredentials[0] as Row)['password'] = 'x';
  assert.ok(findBackupIssues(pw, w.blobs, w.now).some((m) => m.includes('password')));

  const enumBad = w.clone(); (enumBad.persons[0] as Row)['status'] = 'weird';
  assert.ok(findBackupIssues(enumBad, w.blobs, w.now).length > 0);
  const notIso = w.clone(); (notIso.persons[0] as Row)['createdAt'] = 'yesterday';
  assert.ok(findBackupIssues(notIso, w.blobs, w.now).length > 0);
});

test('المرفقات: سجل بلا محتوى، محتوى بلا سجل، حجم غير مطابق، أكبر من 20MB', async () => {
  const w = await world();
  assert.ok(findBackupIssues(w.snap.stores, w.blobs.slice(1), w.now).some((m) => m.includes('بلا محتوى')));
  assert.ok(findBackupIssues(w.snap.stores, [...w.blobs, { id: 'extra', size: 3 }], w.now).some((m) => m.includes('بلا سجل')));
  assert.ok(findBackupIssues(w.snap.stores, w.blobs.map((b, i) => (i === 0 ? { ...b, size: b.size + 1 } : b)), w.now).some((m) => m.includes('حجم')));
  const huge = w.clone(); (huge.fileMetadata[0] as Row)['size'] = 21 * 1024 * 1024;
  assert.ok(findBackupIssues(huge, w.blobs.map((b, i) => (i === 0 ? { ...b, size: 21 * 1024 * 1024 } : b)), w.now).some((m) => m.includes('20MB')));
});

test('قرار 2: يُرفض ما لا يحوي مدير عامًا نشطًا بتكليف مركزي ساري وبيانات اعتماد', async () => {
  const w = await world();
  const gmAcc = (s: TextStores) => (s.userAccounts as Row[]).find((a) => a['username'] === 'gm-one')!;
  const suspended = w.clone(); gmAcc(suspended)['status'] = 'suspended';
  assert.ok(findBackupIssues(suspended, w.blobs, w.now).some((m) => m.includes('مدير عام')));

  const ended = w.clone();
  for (const a of ended.serviceRoleAssignments as Row[]) if (a['roleCode'] === 'CHURCH_GENERAL_MANAGER') { a['status'] = 'ended'; a['endAt'] = '2030-01-02T00:00:00.000Z'; }
  assert.ok(findBackupIssues(ended, w.blobs, w.now).some((m) => m.includes('مدير عام')));

  const expired = w.clone();
  for (const a of expired.serviceRoleAssignments as Row[]) if (a['roleCode'] === 'CHURCH_GENERAL_MANAGER') a['endAt'] = '2030-01-02T00:00:00.000Z';
  assert.ok(findBackupIssues(expired, w.blobs, w.now).some((m) => m.includes('مدير عام')));

  const noCred = w.clone(); const id = gmAcc(noCred)['id'];
  noCred.accountCredentials = (noCred.accountCredentials as Row[]).filter((c) => c['accountId'] !== id);
  assert.ok(findBackupIssues(noCred, w.blobs, w.now).some((m) => m.includes('مدير عام')));

  const serviceScoped = w.clone();
  for (const a of serviceScoped.serviceRoleAssignments as Row[]) if (a['roleCode'] === 'CHURCH_GENERAL_MANAGER') { a['scope'] = 'service'; }
  assert.ok(findBackupIssues(serviceScoped, w.blobs, w.now).some((m) => m.includes('مدير عام')));
});

test('رسائل المشاكل لا تتضمن قيم الصفوف', async () => {
  const w = await world();
  const bad = w.clone(); (bad.userAccounts[0] as Row)['status'] = 'SECRET-VALUE-123';
  assert.ok(!findBackupIssues(bad, w.blobs, w.now).join(' ').includes('SECRET-VALUE-123'));
});
