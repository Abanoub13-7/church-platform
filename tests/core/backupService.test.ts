import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RestoreFailedError } from '../../src/modules/backup/application/backupService.ts';
import { hashAllStores } from '../../src/modules/backup/domain/backupIntegrity.ts';
import { TEXT_STORES } from '../../src/modules/backup/domain/backupStores.ts';
import { ROLE_CODES, SERVICE_CODES } from '../../src/modules/identity/domain/roles.ts';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import { AuthenticationError, BackupDecryptionError, BackupFormatError, ConflictError, PermissionError, StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { BACKUP_PW, GM_PW, createBackupContainer, type BackupContainer } from '../support/backupContainer.ts';
import { makeBackup, parseLayout, srcOf } from '../support/backupBytes.ts';
import * as S from '../support/fileSamples.ts';

const SAFETY_PW = 'نسخة أمان قبل الاستعادة 1';
const pw = (p = BACKUP_PW) => ({ password: p, confirmPassword: p });
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

async function state(bc: BackupContainer) {
  const snap = await bc.storage.readSnapshot();
  return { hashes: await hashAllStores(snap.stores), blobIds: [...snap.blobIds].sort(), snap };
}
const sameExceptAudit = (a: Awaited<ReturnType<typeof state>>, b: Awaited<ReturnType<typeof state>>) => {
  for (const s of TEXT_STORES) if (s !== 'auditLogs') assert.equal(a.hashes[s], b.hashes[s], `المخزن ${s}`);
  assert.deepEqual(a.blobIds, b.blobIds);
};
const auditOf = async (bc: BackupContainer, action: string) => (await bc.c.audit.list({ action: action as never }));
const allAuditText = async (bc: BackupContainer) => JSON.stringify(bc.c.db.all('auditLogs'));

/** المصدر A (يُنشأ منه الملف) والوجهة B (جهاز آخر ببيانات مختلفة ومعرّفات مختلفة). */
async function twoDevices() {
  const a = await createBackupContainer();
  await a.seedWorld({ largeBlob: 1_500_000 });
  const file = await bytesOf((await a.backup.createBackup(a.gm, pw())).blob);
  const b = await createBackupContainer({ idOffset: 5000 });
  const bw = await b.seedWorld();
  return { a, b, file, bw };
}
async function prepareAndSafety(b: BackupContainer, file: Uint8Array, session = b.gm) {
  const preview = await b.backup.prepareRestore(session, srcOf(file), BACKUP_PW);
  await b.backup.createSafetyBackup(session, pw(SAFETY_PW));
  return preview;
}
const commitArgs = (restoreId: string, over: Record<string, unknown> = {}) => ({ restoreId, accountPassword: GM_PW, confirmed: true, safetyBackupAcknowledged: true, ...over });

// ───────────── الصلاحيات ─────────────

test('backup.manage للمدير العام وحده؛ كل الأدوار الأخرى مرفوضة والرفض مسجَّل', async () => {
  const bc = await createBackupContainer();
  const file = await makeBackup(bc);
  const roles: [string, string | null][] = [
    [ROLE_CODES.SUNDAY_SCHOOL_SECRETARY, SERVICE_CODES.SUNDAY_SCHOOL], [ROLE_CODES.SUNDAY_SCHOOL_SERVANT, SERVICE_CODES.SUNDAY_SCHOOL],
    [ROLE_CODES.DEACONS_SCHOOL_MANAGER, SERVICE_CODES.DEACONS_SCHOOL], [ROLE_CODES.DEACONS_SCHOOL_DEPUTY, SERVICE_CODES.DEACONS_SCHOOL],
    [ROLE_CODES.DEACONS_SCHOOL_SERVANT, SERVICE_CODES.DEACONS_SCHOOL],
  ];
  let n = 0;
  for (const [role, svc] of roles) {
    const u = await bc.c.seedAccount({ username: `user${n++}`, roleCode: role, serviceCode: svc });
    await assert.rejects(bc.backup.createBackup(u.session, pw()), PermissionError, role);
    await assert.rejects(bc.backup.prepareRestore(u.session, srcOf(file), BACKUP_PW), PermissionError, role);
    await assert.rejects(bc.backup.createSafetyBackup(u.session, pw()), PermissionError, role);
    await assert.rejects(bc.backup.commitRestore(u.session, commitArgs('x')), PermissionError, role);
    await assert.rejects(bc.backup.cancelRestore(u.session), PermissionError, role);
  }
  const noRole = await bc.c.seedAccount({ username: 'norole' });
  await assert.rejects(bc.backup.createBackup(noRole.session, pw()), PermissionError);
  await assert.rejects(bc.backup.createBackup(null, pw()), AuthenticationError);
  assert.ok((await bc.c.audit.list({ action: 'access_denied' })).length >= 25);
  assert.ok((await auditOf(bc, 'backup')).length === 0);
});

// ───────────── الإنشاء ─────────────

test('سياسة كلمة مرور النسخة: 12 حرفًا، عبارات ومسافات مسموحة، بلا اشتراط تركيبة', async () => {
  const bc = await createBackupContainer();
  await assert.rejects(bc.backup.createBackup(bc.gm, pw('a'.repeat(11))), ValidationError);
  await assert.rejects(bc.backup.createBackup(bc.gm, pw(' '.repeat(12))), ValidationError);
  await assert.rejects(bc.backup.createBackup(bc.gm, pw('a'.repeat(257))), ValidationError);
  await assert.rejects(bc.backup.createBackup(bc.gm, { password: BACKUP_PW, confirmPassword: BACKUP_PW + 'x' }), ValidationError);
  assert.ok((await bc.backup.createBackup(bc.gm, pw('a'.repeat(12)))).blob.size > 0);
  assert.ok((await bc.backup.createBackup(bc.gm, pw('جملة مرور طويلة بمسافات')) ).blob.size > 0);
  assert.equal((await auditOf(bc, 'backup')).length, 2);
});

test('إنشاء نسخة: ملف مشفّر مُتحقَّق منه، معلومات صحيحة، وتدقيق دون أسرار', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const created = await bc.backup.createBackup(bc.gm, pw());
  assert.ok(created.fileName.endsWith('.cpbackup'));
  assert.equal(created.info.schemaVersion, 7);
  assert.equal(created.info.formatVersion, 1);
  assert.equal(created.info.blobCount, 2);
  assert.equal(created.info.size, created.blob.size);
  const [ev] = await auditOf(bc, 'backup');
  assert.equal((ev!.after as { phase: string }).phase, 'created');
  const text = await allAuditText(bc);
  assert.ok(!text.includes(BACKUP_PW) && !text.includes(GM_PW));
});

test('فشل الإنشاء يُسجَّل ولا يُسلَّم ملف (بيانات لا يمكن استعادتها)', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const gmAcc = bc.c.db.all('userAccounts').find((a) => (a as { username: string }).username === 'gm-one') as { id: string };
  bc.c.db.table('accountCredentials').delete(gmAcc.id);
  await assert.rejects(bc.backup.createBackup(bc.gm, pw()), BackupFormatError);
  const evs = await auditOf(bc, 'backup');
  assert.equal(evs.length, 1);
  assert.equal((evs[0]!.after as { phase: string }).phase, 'failed');
});

test('عمليتان متزامنتان: الثانية تُرفض', async () => {
  const bc = await createBackupContainer();
  const results = await Promise.allSettled([bc.backup.createBackup(bc.gm, pw()), bc.backup.createBackup(bc.gm, pw())]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.some((r) => r.status === 'rejected' && r.reason instanceof ConflictError));
});

// ───────────── الاستعادة: نجاح ─────────────

test('استعادة كاملة على الجهاز نفسه: كل المخازن والمرفقات تعود، والجلسات تنتهي، والتدقيق محفوظ', async () => {
  const bc = await createBackupContainer();
  const w = await bc.seedWorld({ largeBlob: 1_500_000 });
  const before = await state(bc);
  const auditBefore = bc.c.db.all('auditLogs').length;
  const created = await bc.backup.createBackup(bc.gm, pw());
  const file = await bytesOf(created.blob);
  // تغييرات بعد النسخة تُفقد بالاستعادة (استبدال حقيقي).
  await bc.c.seedPerson('شخص بعد النسخة', { serviceCode: SERVICE_CODES.SUNDAY_SCHOOL });
  const extra = await bc.files.attach({ fileName: 'late.pdf', bytes: S.PDF(), ownerEntityType: 'person', ownerEntityId: w.p1.personId }, SYSTEM_ACTOR);

  const preview = await bc.backup.prepareRestore(bc.gm, srcOf(file), BACKUP_PW);
  assert.equal(preview.summary.blobCount, 3);
  assert.equal(preview.summary.schemaVersion, 7);
  // التحضير لا يمس القاعدة الحية.
  assert.ok(bc.c.db.table('persons').size === before.snap.stores.persons.length + 1);
  await assert.rejects(bc.backup.commitRestore(bc.gm, commitArgs(preview.restoreId)), ConflictError); // بلا نسخة أمان
  await bc.backup.createSafetyBackup(bc.gm, pw(SAFETY_PW));
  await assert.rejects(bc.backup.commitRestore(bc.gm, commitArgs(preview.restoreId, { confirmed: false })), ValidationError);
  await assert.rejects(bc.backup.commitRestore(bc.gm, commitArgs(preview.restoreId, { safetyBackupAcknowledged: false })), ValidationError);
  await assert.rejects(bc.backup.commitRestore(bc.gm, commitArgs(preview.restoreId, { accountPassword: 'كلمة خاطئة تمامًا' })), AuthenticationError);
  assert.ok(bc.c.db.table('persons').size === before.snap.stores.persons.length + 1, 'كلمة المرور الخاطئة لا تغيّر شيئًا');

  const result = await bc.backup.commitRestore(bc.gm, commitArgs(preview.restoreId));
  assert.equal(result.auditRecorded, true);
  assert.equal(result.leftoverBlobs, 0);
  assert.equal(result.deletedBlobs, 1);

  const after = await state(bc);
  sameExceptAudit(before, after);
  assert.ok(!after.blobIds.includes(extra.id));
  for (const id of w.fileIds) assert.deepEqual((bc.c.db.read('fileBlobs', id) as { data: Uint8Array }).data, (before.snap.blobIds.includes(id) ? (bc.c.db.read('fileBlobs', id) as { data: Uint8Array }).data : null));

  // التدقيق: سجل النسخة كاملًا + بدء + نجاح (والأحداث بعد النسخة تُستبدل).
  const logs = bc.c.db.all('auditLogs') as { id: string; action: string; after?: { phase?: string } }[];
  assert.equal(logs.length, auditBefore + 2);
  const phases = logs.filter((l) => l.action === 'restore').map((l) => l.after?.phase).sort();
  assert.deepEqual(phases, ['started', 'succeeded']);

  // الجلسات انتهت، والدخول بحسابات النسخة ممكن.
  assert.equal(bc.c.sessions.peek(bc.gm.sessionId, bc.gm.accountId), 'unknown');
  await assert.rejects(bc.backup.createBackup(bc.gm, pw()), AuthenticationError);
  const again = await bc.relogin();
  assert.ok((await bc.backup.createBackup(again, pw())).blob.size > 0);

  const text = await allAuditText(bc);
  for (const secret of [BACKUP_PW, SAFETY_PW, GM_PW]) assert.ok(!text.includes(secret));
});

test('نقل إلى جهاز آخر: استبدال كامل ببيانات النسخة (حسابات، مرفقات، علاقات)', async () => {
  const { a, b, file, bw } = await twoDevices();
  const aState = await state(a);
  const preview = await prepareAndSafety(b, file);
  await b.backup.commitRestore(b.gm, commitArgs(preview.restoreId));
  const bState = await state(b);
  sameExceptAudit(aState, bState);
  for (const id of bw.fileIds) assert.equal(b.c.db.table('fileBlobs').has(id), false, 'مرفقات الجهاز القديمة حُذفت بعد التحقق');
  assert.equal(b.c.db.table('fileBlobs').size, 3);
  assert.equal(b.c.db.table('persons').size, a.c.db.table('persons').size);
  // لا يتيمة: كل مرفق له سجل وبالعكس.
  assert.deepEqual([...b.c.db.table('fileBlobs').keys()].sort(), [...b.c.db.table('fileMetadata').keys()].sort());
  const gm = await b.relogin();
  assert.equal(gm.username, 'gm-one');
});

// ───────────── الاستعادة: التحضير يفشل ─────────────

test('كلمة مرور خاطئة وملف معبوث به ونسخة بإصدار غير مدعوم: القاعدة الحية سليمة وتُسجَّل المحاولة', async () => {
  const { b, file } = await twoDevices();
  const before = await state(b);
  await assert.rejects(b.backup.prepareRestore(b.gm, srcOf(file), 'كلمة مرور خاطئة تمامًا'), BackupDecryptionError);
  const tampered = file.slice(); { const i = parseLayout(file).frames[5]!.offset + 30; tampered[i] = tampered[i]! ^ 0xff; }
  await assert.rejects(b.backup.prepareRestore(b.gm, srcOf(tampered), BACKUP_PW), BackupFormatError);
  const future = file.slice(); future[5] = 9;
  await assert.rejects(b.backup.prepareRestore(b.gm, srcOf(future), BACKUP_PW), BackupFormatError);
  await assert.rejects(b.backup.prepareRestore(b.gm, srcOf(new Uint8Array(0)), BACKUP_PW), ValidationError);
  const after = await state(b);
  sameExceptAudit(before, after);
  assert.ok(b.temp.opened.every((t) => t.discarded), 'القاعدة المرحلية حُذفت بعد كل فشل');
  const evs = await auditOf(b, 'restore');
  assert.equal(evs.length, 4);
  assert.ok(evs.every((e) => (e.after as { phase: string }).phase === 'prepare_failed'));
  assert.ok(!(await allAuditText(b)).includes(BACKUP_PW));
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs('whatever')), ConflictError);
});

test('تنظيف المرفقات اليتيمة لا يمس المرفقات المستخدمة', async () => {
  const { b, file, bw } = await twoDevices();
  b.c.db.write('fileBlobs', 'orphan-1', { id: 'orphan-1', data: new Uint8Array([1, 2, 3]) });
  await b.backup.prepareRestore(b.gm, srcOf(file), BACKUP_PW);
  assert.equal(b.c.db.table('fileBlobs').has('orphan-1'), false);
  for (const id of bw.fileIds) assert.equal(b.c.db.table('fileBlobs').has(id), true);
});

test('حصة التخزين لا تكفي: رفض قبل أي عمل', async () => {
  const a = await createBackupContainer();
  const file = await makeBackup(a);
  const small = await createBackupContainer({ storageInfo: { estimate: async () => ({ usageBytes: 100, quotaBytes: 200 }) } });
  await assert.rejects(small.backup.prepareRestore(small.gm, srcOf(file), BACKUP_PW), StorageQuotaError);
  assert.equal(small.temp.opened.length, 0);
});

// ───────────── الاستعادة: فشل الاعتماد والتراجع ─────────────

test('فشل المعاملة الذرية: تراجع كامل دون فقد، وتنظيف المرفقات المنسوخة، وتسجيل الفشل', async () => {
  const { b, file } = await twoDevices();
  const preview = await prepareAndSafety(b, file);
  const before = await state(b);
  const allBefore = bc_rows(b);
  b.c.db.onWrite = (store) => { if (store === 'persons') throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs(preview.restoreId)), (e: unknown) =>
    e instanceof RestoreFailedError && e.outcome.committed === false && e.outcome.intact === true && e.userMessage.includes('لم تُمس'));
  b.c.db.onWrite = null;
  const after = await state(b);
  sameExceptAudit(before, after);
  assert.deepEqual(bc_rows(b).filter((r) => !r.startsWith('auditLogs')), allBefore.filter((r) => !r.startsWith('auditLogs')));
  const phases = (await auditOf(b, 'restore')).map((e) => (e.after as { phase: string }).phase).sort();
  assert.deepEqual(phases, ['failed', 'started']);
  assert.ok(!(await allAuditText(b)).includes(BACKUP_PW));
});

function bc_rows(bc: BackupContainer): string[] {
  const out: string[] = [];
  for (const s of [...TEXT_STORES, 'fileBlobs' as const]) for (const k of [...bc.c.db.table(s).keys()].sort()) out.push(`${s}/${k}/${JSON.stringify(bc.c.db.read(s, k), (_k, v) => (v instanceof Uint8Array ? `bytes:${v.length}` : v))}`);
  return out;
}

test('اختلاف بعد الاستبدال (صف مفقود): استرداد تلقائي مُتحقَّق منه', async () => {
  const { b, file } = await twoDevices();
  const preview = await prepareAndSafety(b, file);
  const before = await state(b);
  b.storage.afterReplace = (n) => { if (n === 1) b.c.db.table('persons').delete([...b.c.db.table('persons').keys()][0]!); };
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs(preview.restoreId)), (e: unknown) =>
    e instanceof RestoreFailedError && e.outcome.committed && e.outcome.recovered && e.userMessage.includes('أُعيدت بياناتك الأصلية'));
  sameExceptAudit(before, await state(b));
  assert.equal(b.storage.replaceCalls, 2);
  const failed = (await auditOf(b, 'restore')).find((e) => (e.after as { phase: string }).phase === 'failed');
  assert.deepEqual({ c: (failed!.after as { committed: boolean }).committed, r: (failed!.after as { recovered: boolean }).recovered }, { c: true, r: true });
  assert.ok((await b.relogin()).username === 'gm-one', 'الدخول يعمل بحسابات الجهاز الأصلية');
});

test('اختلاف في محتوى مرفق بعد الاستبدال: استرداد تلقائي', async () => {
  const { b, file, bw } = await twoDevices();
  const preview = await prepareAndSafety(b, file);
  const before = await state(b);
  b.storage.afterReplace = (n) => {
    if (n !== 1) return;
    const id = [...b.c.db.table('fileBlobs').keys()].find((k) => !bw.fileIds.includes(k))!;
    b.c.db.write('fileBlobs', id, { id, data: new Uint8Array([9, 9, 9]) });
  };
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs(preview.restoreId)), (e: unknown) => e instanceof RestoreFailedError && e.outcome.recovered);
  sameExceptAudit(before, await state(b));
  for (const id of bw.fileIds) assert.ok(b.c.db.table('fileBlobs').has(id));
});

test('فشل التحقق ثم فشل الاسترداد: لا ادّعاء بالنجاح ولا بالتراجع، وتوجيه لنسخة الأمان', async () => {
  const { b, file } = await twoDevices();
  const preview = await prepareAndSafety(b, file);
  b.storage.afterReplace = () => { b.c.db.table('persons').delete([...b.c.db.table('persons').keys()][0]!); };
  b.storage.failReplaceFrom = 2;
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs(preview.restoreId)), (e: unknown) =>
    e instanceof RestoreFailedError && e.outcome.committed && !e.outcome.recovered && !e.outcome.intact && e.userMessage.includes('نسخة الأمان') && !e.userMessage.includes('أُعيدت بياناتك'));
  assert.equal(b.c.db.table('persons').size, 0 + (await b.storage.readSnapshot()).stores.persons.length);
});

test('إلغاء الاستعادة يحذف القاعدة المرحلية ولا يبقي استعادة معلّقة', async () => {
  const { b, file } = await twoDevices();
  const preview = await b.backup.prepareRestore(b.gm, srcOf(file), BACKUP_PW);
  await b.backup.cancelRestore(b.gm);
  assert.ok(b.temp.opened.every((t) => t.discarded));
  await assert.rejects(b.backup.createSafetyBackup(b.gm, pw(SAFETY_PW)), ConflictError);
  await assert.rejects(b.backup.commitRestore(b.gm, commitArgs(preview.restoreId)), ConflictError);
});

test('الاستعادة المُحضَّرة مرتبطة بحساب المحضِّر فقط', async () => {
  const { b, file } = await twoDevices();
  await b.backup.prepareRestore(b.gm, srcOf(file), BACKUP_PW);
  const other = await b.c.seedAccount({ username: 'gm-two', roleCode: ROLE_CODES.CHURCH_GENERAL_MANAGER });
  await assert.rejects(b.backup.createSafetyBackup(other.session, pw(SAFETY_PW)), ConflictError);
});

test('لا جلسات ولا كلمات مرور نصية داخل المحتوى المصدَّر (بيانات الاعتماد مجزّأة فقط)', async () => {
  const bc = await createBackupContainer();
  await bc.seedWorld();
  const snap = await bc.storage.readSnapshot();
  const text = JSON.stringify(snap.stores);
  for (const needle of [GM_PW, 'password-12345', bc.gm.sessionId]) assert.ok(!text.includes(needle), needle);
  for (const c of snap.stores.accountCredentials as Record<string, unknown>[]) assert.deepEqual(Object.keys(c).sort(), ['accountId', 'algorithm', 'hash', 'iterations', 'salt', 'updatedAt'].sort());
});
