import type { ActorContext } from '../../../shared/application/actor.ts';
import { AppError, ConflictError, StorageFailureError, StorageQuotaError, ValidationError, mapStorageError } from '../../../shared/errors/appErrors.ts';
import { sha256Hex } from '../../../shared/security/backupCipher.ts';
import { BlobBackupSink, blobByteSource } from '../../../shared/files/backupFiles.ts';
import { runAudited, type AuditedDeps } from '../../audit/application/auditedOperation.ts';
import type { AuditAction } from '../../audit/domain/auditEvent.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { Session } from '../../identity/application/session.ts';
import type { SessionRegistry } from '../../identity/application/sessionRegistry.ts';
import type { StorageInfoProvider } from '../../platform-admin/application/systemStatusService.ts';
import { hashAllStores } from '../domain/backupIntegrity.ts';
import {
  BACKUP_FILE_EXTENSION, DEFAULT_KDF_BOUNDS, validateBackupPassword, type BackupManifest, type BackupSummary, type KdfBounds,
} from '../domain/backupFormat.ts';
import type { BackupByteSource, BackupConsumer, LiveBackupStorage, TemporaryBackupStore, TemporaryStoreFactory } from '../domain/backupPorts.ts';
import { TEXT_STORES, type TextStoreName, type TextStores } from '../domain/backupStores.ts';
import { assertBackupContent } from '../domain/backupValidation.ts';
import { readBackup } from './backupReader.ts';
import { writeBackup } from './backupWriter.ts';

/** يعيد التحقق من كلمة مرور الحساب الحالي (AuthService.verifyCurrentPassword). */
export interface PasswordReverifier {
  verifyCurrentPassword(session: Session, password: string): Promise<void>;
}

export interface BackupServiceDeps {
  audited: AuditedDeps;
  authorizer: Authorizer;
  reverifier: PasswordReverifier;
  sessions: SessionRegistry;
  storage: LiveBackupStorage;
  temp: TemporaryStoreFactory;
  storageInfo?: StorageInfoProvider | null;
  appVersion: string;
  schemaVersion: number;
  /** تُحقن قيم أقل في الاختبارات فقط. */
  kdfIterations?: number;
  kdfBounds?: KdfBounds;
}

export interface CreatedBackup {
  blob: Blob;
  fileName: string;
  info: { backupId: string; createdAt: string; schemaVersion: number; formatVersion: number; size: number; storeCounts: Record<TextStoreName, number>; blobCount: number };
}

export interface RestorePreview {
  restoreId: string;
  summary: BackupSummary;
}

export interface RestoreOutcome {
  /** هل بيانات النظام الأصلية سليمة (تم التحقق) بعد الفشل؟ */
  intact: boolean;
  /** هل تمت إعادة البيانات تلقائيًا بعد أن اكتملت الاستبدال ثم فشل التحقق؟ */
  recovered: boolean;
  committed: boolean;
}

export interface RestoreResult {
  restoreId: string;
  summary: BackupSummary;
  /** مرفقات قديمة حُذفت بعد التحقق، وعدد ما تبقى منها (يُنظَّف لاحقًا). */
  deletedBlobs: number;
  leftoverBlobs: number;
  /** false = نجحت الاستعادة لكن تعذّر تسجيل حدث النجاح في التدقيق. */
  auditRecorded: boolean;
  endedSessions: number;
}

export class RestoreFailedError extends StorageFailureError {
  readonly outcome: RestoreOutcome;
  constructor(base: string, outcome: RestoreOutcome, cause?: unknown) {
    const tail = outcome.committed
      ? (outcome.recovered
        ? 'اكتمل الاستبدال لكن فشل التحقق اللاحق، فأُعيدت بياناتك الأصلية تلقائيًا وتم التحقق من سلامتها.'
        : 'اكتمل الاستبدال لكن فشل التحقق اللاحق وتعذّرت الإعادة التلقائية. توقف عن استخدام النظام واستعد من نسخة الأمان التي حمّلتها.')
      : (outcome.intact
        ? 'لم تُمس بياناتك الأصلية وتم التحقق من سلامتها.'
        : 'تعذّر التأكد من سلامة البيانات الأصلية؛ استعد من نسخة الأمان التي حمّلتها إن لاحظت أي خلل.');
    super(`${base} ${tail}`, { details: outcome, ...(cause !== undefined ? { cause } : {}) });
    this.outcome = outcome;
  }
}

interface Pending {
  restoreId: string;
  accountId: string;
  staging: TemporaryBackupStore;
  summary: BackupSummary;
  manifest: BackupManifest;
  safetyBackupId: string | null;
}

class CountingConsumer implements BackupConsumer {
  readonly rows: Partial<Record<TextStoreName, number>> = {};
  blobs = 0;
  async putRows(store: TextStoreName, rows: unknown[]): Promise<void> { this.rows[store] = (this.rows[store] ?? 0) + rows.length; }
  async putBlob(): Promise<void> { this.blobs += 1; }
}

const BLOB_DELETE_BATCH = 25;

/**
 * النسخ الاحتياطي المشفّر والاستعادة الآمنة (المرحلة 3). كل عملية تُفوَّض بـ backup.manage (المدير العام وحده).
 * الاستعادة على مرحلتين: تحضير كامل معزول (فك التشفير والتجزئات والعلاقات في قاعدة مرحلية) ثم اعتماد بعد نسخة أمان مُتحقَّق منها
 * وإعادة إدخال كلمة مرور المدير. راجع docs/11 لتفاصيل الذرية والتراجع وحدودهما الصادقة.
 */
export class BackupService {
  private readonly deps: BackupServiceDeps;
  private pending: Pending | null = null;
  private busy = false;

  constructor(deps: BackupServiceDeps) {
    this.deps = deps;
  }

  // ───────────────────────── إنشاء نسخة ─────────────────────────

  async createBackup(session: Session | null, input: { password: string; confirmPassword: string }): Promise<CreatedBackup> {
    const actor = await this.deps.authorizer.authorize(session, 'backup.manage');
    return this.guarded(() => this.deps.storage.exclusive(() => this.produce(actor, input, 'manual')));
  }

  /** نسخة أمان من الوضع الحالي قبل الاستعادة: مشفّرة ومُتحقَّق من قراءتها بالكامل. تتطلب استعادة مُحضَّرة. */
  async createSafetyBackup(session: Session | null, input: { password: string; confirmPassword: string }): Promise<CreatedBackup> {
    const actor = await this.deps.authorizer.authorize(session, 'backup.manage');
    return this.guarded(async () => {
      const p = this.requirePending(session);
      const created = await this.deps.storage.exclusive(() => this.produce(actor, input, 'safety'));
      p.safetyBackupId = created.info.backupId;
      return created;
    });
  }

  private async produce(actor: ActorContext, input: { password: string; confirmPassword: string }, purpose: 'manual' | 'safety'): Promise<CreatedBackup> {
    validateBackupPassword(input.password);
    if (input.password !== input.confirmPassword) throw new ValidationError('كلمة مرور النسخة وتأكيدها غير متطابقتين.');
    const { clock, ids } = this.deps.audited;
    const backupId = ids.next();
    const createdAt = clock.nowIso();
    try {
      const sink = new BlobBackupSink();
      const written = await writeBackup(this.deps.storage, sink, {
        password: input.password, backupId, createdAt, appVersion: this.deps.appVersion, schemaVersion: this.deps.schemaVersion,
        ...(this.deps.kdfIterations !== undefined ? { iterations: this.deps.kdfIterations } : {}),
      });
      const blob = sink.toBlob();
      // التحقق من القراءة الكاملة (توثيق كل إطار + التجزئات + المانيفست) قبل تسليم الملف.
      const counter = new CountingConsumer();
      const verified = await readBackup(blobByteSource(blob), input.password, counter, { kdfBounds: this.deps.kdfBounds ?? DEFAULT_KDF_BOUNDS });
      for (const s of TEXT_STORES) {
        if (verified.manifest.storeCounts[s] !== written.manifest.storeCounts[s] || (counter.rows[s] ?? 0) !== written.manifest.storeCounts[s]) {
          throw new StorageFailureError('فشل التحقق من النسخة بعد إنشائها (عدد صفوف غير مطابق)؛ لم تُسلَّم.');
        }
      }
      if (counter.blobs !== written.manifest.blobs.length) throw new StorageFailureError('فشل التحقق من النسخة بعد إنشائها (مرفقات غير مطابقة)؛ لم تُسلَّم.');
      const info = {
        backupId, createdAt, schemaVersion: written.header.schemaVersion, formatVersion: written.header.formatVersion, size: blob.size,
        storeCounts: written.manifest.storeCounts, blobCount: written.manifest.blobs.length,
      };
      await this.record(actor, 'backup', backupId, {
        phase: 'created', purpose, verified: true, size: info.size, schemaVersion: info.schemaVersion, formatVersion: info.formatVersion,
        storeCounts: info.storeCounts, blobCount: info.blobCount,
      });
      return { blob, fileName: `church-backup-${createdAt.slice(0, 19).replace(/[-:T]/g, '')}${BACKUP_FILE_EXTENSION}`, info };
    } catch (error) {
      const err = toAppError(error);
      await this.recordQuietly(actor, 'backup', backupId, { phase: 'failed', purpose, code: err.code, message: err.userMessage });
      throw err;
    }
  }

  // ───────────────────────── الاستعادة: التحضير ─────────────────────────

  async prepareRestore(session: Session | null, file: BackupByteSource, password: string): Promise<RestorePreview> {
    const actor = await this.deps.authorizer.authorize(session, 'backup.manage');
    return this.guarded(() => this.deps.storage.exclusive(async () => {
      await this.discardPending();
      const restoreId = this.deps.audited.ids.next();
      let staging: TemporaryBackupStore | null = null;
      try {
        if (file.size === 0) throw new ValidationError('الملف فارغ.');
        if (password === '') throw new ValidationError('أدخل كلمة مرور ملف النسخة.');
        const est = this.deps.storageInfo ? await this.deps.storageInfo.estimate() : null;
        if (est?.quotaBytes != null && est.usageBytes != null && est.usageBytes + 2 * file.size > est.quotaBytes) {
          throw new StorageQuotaError('مساحة التخزين في المتصفح لا تكفي لتحضير الاستعادة (تحتاج مساحة مضاعفة مؤقتًا). أفرغ مساحة ثم أعد المحاولة.');
        }
        // تنظيف مرفقات يتيمة (غير مرجعية) من محاولات سابقة فاشلة. لا يمس أي مرفق مستخدم.
        await this.deps.storage.sweepOrphanBlobs();
        staging = this.deps.temp.openStaging();
        await staging.reset();
        const read = await readBackup(file, password, staging, { kdfBounds: this.deps.kdfBounds ?? DEFAULT_KDF_BOUNDS });
        const staged = await staging.readStores();
        assertBackupContent(staged.stores, read.manifest.blobs.map((b) => ({ id: b.id, size: b.size })), this.deps.audited.clock.nowIso());
        const stagedIds = [...staged.blobIds].sort();
        const manifestIds = read.manifest.blobs.map((b) => b.id).sort();
        if (stagedIds.length !== manifestIds.length || stagedIds.some((id, i) => id !== manifestIds[i])) throw new ConflictError('المرفقات في القاعدة المرحلية لا تطابق النسخة.');
        this.pending = { restoreId, accountId: actor.actorId ?? '', staging, summary: read.summary, manifest: read.manifest, safetyBackupId: null };
        return { restoreId, summary: read.summary };
      } catch (error) {
        const err = toAppError(error);
        if (staging) await staging.discard().catch(() => undefined);
        await this.recordQuietly(actor, 'restore', restoreId, { phase: 'prepare_failed', code: err.code, message: err.userMessage });
        throw err;
      }
    }));
  }

  async cancelRestore(session: Session | null): Promise<void> {
    await this.deps.authorizer.authorize(session, 'backup.manage');
    await this.guarded(() => this.discardPending());
  }

  // ───────────────────────── الاستعادة: الاعتماد ─────────────────────────

  async commitRestore(session: Session | null, input: { restoreId: string; accountPassword: string; confirmed: boolean; safetyBackupAcknowledged: boolean }): Promise<RestoreResult> {
    const actor = await this.deps.authorizer.authorize(session, 'backup.manage');
    return this.guarded(async () => {
      const p = this.requirePending(session);
      if (p.restoreId !== input.restoreId) throw new ConflictError('لا توجد استعادة مُحضَّرة بهذا المعرّف. أعد التحضير.');
      if (input.confirmed !== true) throw new ValidationError('يلزم التأكيد الصريح على استبدال البيانات الحالية.');
      if (p.safetyBackupId === null) throw new ConflictError('أنشئ نسخة الأمان من الوضع الحالي وحمّلها أولًا.');
      if (input.safetyBackupAcknowledged !== true) throw new ValidationError('أكّد أنك حمّلت نسخة الأمان وحفظتها.');
      await this.deps.reverifier.verifyCurrentPassword(session!, input.accountPassword);
      try {
        return await this.deps.storage.exclusive(() => this.runCommit(actor, p));
      } finally {
        await this.discardPending();
      }
    });
  }

  private async runCommit(actor: ActorContext, p: Pending): Promise<RestoreResult> {
    const { storage, temp } = this.deps;
    // 1) حدث البدء يُكتب في القاعدة الحية أولًا (معاملة مستقلة) فلا يضيع إن فشل الاستبدال.
    await this.record(actor, 'restore', p.restoreId, {
      phase: 'started', backupId: p.summary.backupId, backupCreatedAt: p.summary.createdAt, schemaVersion: p.summary.schemaVersion, formatVersion: p.summary.formatVersion,
    });

    const placed: string[] = [];
    let committed = false;
    let rollback: TemporaryBackupStore | null = null;
    let live: Awaited<ReturnType<LiveBackupStorage['readSnapshot']>> | null = null;
    let liveHashes: Record<TextStoreName, string> | null = null;
    try {
      // 2) لقطة الوضع الحالي ونسخة تراجع مستقلة (قاعدة مؤقتة) تُتحقق قبل أي تغيير.
      live = await storage.readSnapshot();
      liveHashes = await hashAllStores(live.stores);
      rollback = temp.openRollback();
      await rollback.reset();
      for (const s of TEXT_STORES) await rollback.putRows(s, live.stores[s]);
      const back = await rollback.readStores();
      const backHashes = await hashAllStores(back.stores);
      if (TEXT_STORES.some((s) => backHashes[s] !== liveHashes![s])) throw new StorageFailureError('تعذّر التحقق من نسخة التراجع الداخلية؛ لم يُنفَّذ أي تغيير.');

      const staged = await p.staging.readStores();
      const startedEvent = (live.stores.auditLogs as { id: string; action: string; entityId: string; after?: { phase?: string } }[])
        .find((e) => e.action === 'restore' && e.entityId === p.restoreId && e.after?.phase === 'started');
      if (!startedEvent) throw new StorageFailureError('تعذّر إيجاد حدث بدء الاستعادة في سجل التدقيق.');

      // 3) المرفقات (خارج المعاملة): تُنسخ الجديدة واحدًا واحدًا (ذاكرة محدودة)؛ الموجود بالمعرّف نفسه يجب أن يطابق محتواه.
      const liveIds = new Set(live.blobIds);
      for (const id of staged.blobIds) {
        const incoming = await p.staging.getBlob(id);
        if (!incoming) throw new ConflictError('مرفق مفقود في القاعدة المرحلية.');
        if (liveIds.has(id)) {
          const existing = await storage.readBlob(id);
          if (!existing || (await sha256Hex(existing)) !== (await sha256Hex(incoming))) throw new ConflictError('مرفق بمعرّف موجود له محتوى مختلف؛ لا يمكن الاستعادة بأمان.');
        } else if (await storage.putBlobIfAbsent(id, incoming)) {
          placed.push(id);
        }
      }

      // 4) الاستبدال الذري. حدث البدء يُعاد إدراجه ضمن سجل التدقيق المستعاد.
      const newRows: TextStores = { ...staged.stores, auditLogs: [...staged.stores.auditLogs, startedEvent] };
      const expectedHashes = await hashAllStores(newRows);
      await storage.replaceTextStores(newRows, staged.blobIds);
      committed = true;

      // 5) التحقق بعد الاستبدال (خارج المعاملة): أعداد وتجزئات المخازن ومحتوى كل مرفق.
      const problems = await this.verifyLive(expectedHashes, newRows, p.manifest);
      if (problems.length > 0) throw new StorageFailureError(`فشل التحقق بعد الاستعادة: ${problems.slice(0, 2).join(' | ')}`);

      // 6) نجاح فعلي: حدث النجاح بعد اكتمال التحقق، ثم تنظيف المرفقات القديمة (بعد ضمان عدم الحاجة للتراجع).
      let auditRecorded = true;
      try {
        await this.record(actor, 'restore', p.restoreId, {
          phase: 'succeeded', backupId: p.summary.backupId, storeCounts: p.summary.storeCounts, blobCount: p.summary.blobCount, verified: true,
        });
      } catch { auditRecorded = false; }
      const stagedSet = new Set(staged.blobIds);
      const stale = live.blobIds.filter((id) => !stagedSet.has(id));
      let deleted = 0;
      for (let i = 0; i < stale.length; i += BLOB_DELETE_BATCH) {
        const batch = stale.slice(i, i + BLOB_DELETE_BATCH);
        try { await storage.deleteBlobs(batch); deleted += batch.length; } catch { break; }
      }
      await rollback.discard().catch(() => undefined);
      const endedSessions = this.deps.sessions.endAll();
      return { restoreId: p.restoreId, summary: p.summary, deletedBlobs: deleted, leftoverBlobs: stale.length - deleted, auditRecorded, endedSessions };
    } catch (error) {
      const outcome = await this.recover({ committed, placed, live, liveHashes, rollback });
      const err = toAppError(error);
      await this.recordQuietly(actor, 'restore', p.restoreId, { phase: 'failed', code: err.code, message: err.userMessage, ...outcome });
      if (rollback && outcome.intact) await rollback.discard().catch(() => undefined);
      throw new RestoreFailedError(`فشلت الاستعادة: ${err.userMessage}`, outcome, error);
    }
  }

  /** يعيد البيانات الأصلية ويتحقق منها. لا يدّعي نجاحًا إلا بعد القراءة الراجعة. */
  private async recover(ctx: {
    committed: boolean; placed: string[]; live: Awaited<ReturnType<LiveBackupStorage['readSnapshot']>> | null;
    liveHashes: Record<TextStoreName, string> | null; rollback: TemporaryBackupStore | null;
  }): Promise<RestoreOutcome> {
    const { storage } = this.deps;
    const outcome: RestoreOutcome = { committed: ctx.committed, intact: false, recovered: false };
    try {
      if (ctx.committed) {
        if (!ctx.rollback || !ctx.live || !ctx.liveHashes) return outcome;
        const old = await ctx.rollback.readStores();
        // المرفقات القديمة ما زالت موجودة لأنها لا تُحذف إلا بعد نجاح التحقق.
        await storage.replaceTextStores(old.stores, ctx.live.blobIds);
      }
      if (ctx.placed.length > 0) await storage.deleteBlobs(ctx.placed);
      if (ctx.live && ctx.liveHashes) {
        const now = await storage.readSnapshot();
        const hashes = await hashAllStores(now.stores);
        const have = new Set(now.blobIds);
        const same = TEXT_STORES.every((s) => hashes[s] === ctx.liveHashes![s]) && ctx.live.blobIds.every((id) => have.has(id));
        outcome.intact = same;
        outcome.recovered = ctx.committed && same;
      }
    } catch {
      outcome.intact = false;
      outcome.recovered = false;
    }
    return outcome;
  }

  private async verifyLive(expectedHashes: Record<TextStoreName, string>, expected: TextStores, manifest: BackupManifest): Promise<string[]> {
    const problems: string[] = [];
    const snap = await this.deps.storage.readSnapshot();
    const hashes = await hashAllStores(snap.stores);
    for (const s of TEXT_STORES) {
      if (snap.stores[s].length !== expected[s].length) problems.push(`عدد الصفوف في ${s} لا يطابق.`);
      if (hashes[s] !== expectedHashes[s]) problems.push(`محتوى ${s} لا يطابق النسخة.`);
    }
    const have = new Set(snap.blobIds);
    for (const b of manifest.blobs) {
      if (!have.has(b.id)) { problems.push('مرفق مفقود بعد الاستعادة.'); continue; }
      const data = await this.deps.storage.readBlob(b.id);
      if (!data || data.length !== b.size || (await sha256Hex(data)) !== b.sha256) problems.push('محتوى مرفق لا يطابق النسخة.');
    }
    return problems;
  }

  // ───────────────────────── مساعدات ─────────────────────────

  private requirePending(session: Session | null): Pending {
    const p = this.pending;
    if (!p || p.accountId !== (session?.accountId ?? '')) throw new ConflictError('لا توجد استعادة مُحضَّرة. اختر ملف النسخة وأدخل كلمة مرورها أولًا.');
    return p;
  }

  private async discardPending(): Promise<void> {
    const p = this.pending;
    this.pending = null;
    if (p) await p.staging.discard().catch(() => undefined);
  }

  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new ConflictError('عملية نسخ احتياطي أو استعادة قيد التنفيذ. انتظر حتى تنتهي.');
    this.busy = true;
    try { return await work(); } finally { this.busy = false; }
  }

  private async record(actor: ActorContext, action: AuditAction, entityId: string, after: Record<string, unknown>): Promise<void> {
    await runAudited(this.deps.audited, [], async () => ({
      result: undefined,
      audit: { action, entityType: 'backup', entityId, actor, after },
    }));
  }

  private async recordQuietly(actor: ActorContext, action: AuditAction, entityId: string, after: Record<string, unknown>): Promise<void> {
    try { await this.record(actor, action, entityId, after); } catch { /* فشل التسجيل لا يخفي الخطأ الأصلي */ }
  }
}

function toAppError(error: unknown): AppError {
  return error instanceof AppError ? error : mapStorageError(error);
}
