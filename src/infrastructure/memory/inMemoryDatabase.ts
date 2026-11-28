import { mapStorageError } from '../../shared/errors/appErrors.ts';
import type { UnitOfWork } from '../../shared/persistence/unitOfWork.ts';
import type { AuditEvent } from '../../modules/audit/domain/auditEvent.ts';
import type { AuditRepository, AuditSearchCriteria } from '../../modules/audit/domain/auditRepository.ts';
import type { AppSetting, AppSettingsRepository } from '../../modules/platform-admin/domain/appSetting.ts';
import type { FileBlobRepository, FileMetadata, FileMetadataRepository } from '../../modules/attachments/domain/fileAttachment.ts';

/**
 * قاعدة بيانات في الذاكرة لأغراض الاختبار فقط، تحاكي سلوك IndexedDB:
 * معاملة ذرّية (تراجع كامل عند الفشل) وحصر الكتابة بمخازن نطاق المعاملة.
 * ليست مخزن تشغيل ولا تُستخدم في compositionRoot.
 */
export class InMemoryDatabase {
  private readonly stores = new Map<string, Map<string, unknown>>();
  private scope: readonly string[] | null = null;
  private depth = 0;
  private writeCount = 0;
  /** خطّاف حقن أعطال للاختبار: يُستدعى قبل كل كتابة. */
  onWrite: ((store: string, nth: number) => void) | null = null;

  table(name: string): Map<string, unknown> {
    let t = this.stores.get(name);
    if (!t) {
      t = new Map();
      this.stores.set(name, t);
    }
    return t;
  }

  write(store: string, key: string, value: unknown): void {
    if (this.scope && !this.scope.includes(store)) {
      throw new Error(`NotFoundError: المخزن ${store} خارج نطاق المعاملة`);
    }
    this.writeCount += 1;
    this.onWrite?.(store, this.writeCount);
    this.table(store).set(key, structuredClone(value));
  }

  read(store: string, key: string): unknown {
    const v = this.table(store).get(key);
    return v === undefined ? undefined : structuredClone(v);
  }

  all(store: string): unknown[] {
    return [...this.table(store).values()].map((v) => structuredClone(v));
  }

  async transaction<T>(stores: readonly string[], work: () => Promise<T>): Promise<T> {
    if (this.depth > 0) {
      this.depth += 1;
      try { return await work(); } finally { this.depth -= 1; }
    }
    const snapshot = new Map<string, Map<string, unknown>>();
    for (const s of stores) snapshot.set(s, structuredClone(this.table(s)));
    this.scope = stores;
    this.depth = 1;
    try {
      return await work();
    } catch (error) {
      for (const [s, content] of snapshot) this.stores.set(s, content);
      throw error;
    } finally {
      this.scope = null;
      this.depth = 0;
    }
  }
}

export class InMemoryUnitOfWork implements UnitOfWork {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async run<T>(stores: readonly string[], work: () => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction(stores, work);
    } catch (error) {
      throw mapStorageError(error);
    }
  }
}

export class InMemoryAuditRepository implements AuditRepository {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async append(event: AuditEvent): Promise<void> { this.db.write('auditLogs', event.id, event); }
  async list(criteria: AuditSearchCriteria = {}): Promise<AuditEvent[]> {
    let rows = (this.db.all('auditLogs') as AuditEvent[]).filter(
      (e) =>
        (criteria.entityType === undefined || e.entityType === criteria.entityType) &&
        (criteria.entityId === undefined || e.entityId === criteria.entityId) &&
        (criteria.action === undefined || e.action === criteria.action),
    );
    rows = rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return criteria.limit ? rows.slice(0, criteria.limit) : rows;
  }
  async count(): Promise<number> { return this.db.table('auditLogs').size; }
}

export class InMemoryAppSettingsRepository implements AppSettingsRepository {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async get(key: string): Promise<AppSetting | null> { return (this.db.read('appSettings', key) as AppSetting | undefined) ?? null; }
  async put(setting: AppSetting): Promise<void> { this.db.write('appSettings', setting.key, setting); }
  async list(): Promise<AppSetting[]> { return this.db.all('appSettings') as AppSetting[]; }
}

export class InMemoryFileMetadataRepository implements FileMetadataRepository {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async add(metadata: FileMetadata): Promise<void> {
    if (this.db.table('fileMetadata').has(metadata.id)) throw new Error('ConstraintError: المعرّف مكرر');
    this.db.write('fileMetadata', metadata.id, metadata);
  }
  async getById(id: string): Promise<FileMetadata | null> { return (this.db.read('fileMetadata', id) as FileMetadata | undefined) ?? null; }
  async listByOwner(t: string, id: string): Promise<FileMetadata[]> {
    return (this.db.all('fileMetadata') as FileMetadata[]).filter((m) => m.ownerEntityType === t && m.ownerEntityId === id);
  }
}

export class InMemoryFileBlobRepository implements FileBlobRepository {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async add(id: string, data: Uint8Array): Promise<void> { this.db.write('fileBlobs', id, { id, data }); }
  async get(id: string): Promise<Uint8Array | null> {
    return ((this.db.read('fileBlobs', id) as { data: Uint8Array } | undefined)?.data) ?? null;
  }
}
