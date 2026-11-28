import { InMemoryDatabase } from '../../src/infrastructure/memory/inMemoryDatabase.ts';
import { ConflictError } from '../../src/shared/errors/appErrors.ts';
import type { LiveBackupStorage, TemporaryBackupStore, TemporaryStoreFactory } from '../../src/modules/backup/domain/backupPorts.ts';
import { BACKUP_STORE_KEYS, TEXT_STORES, emptyTextStores, type TextSnapshot, type TextStoreName, type TextStores } from '../../src/modules/backup/domain/backupStores.ts';

/** محاكي المخزن الحي للاختبار، على InMemoryDatabase (معاملات بتراجع كامل). يسمح بحقن الأعطال. */
export class MemoryLiveBackupStorage implements LiveBackupStorage {
  readonly db: InMemoryDatabase;
  replaceCalls = 0;
  /** يُستدعى بعد اكتمال الاستبدال الذري مباشرة (لمحاكاة تلف يظهر عند التحقق اللاحق). */
  afterReplace: ((n: number) => void) | null = null;
  /** يرمي عند الاستدعاء رقم n فأعلى (محاكاة فشل الاستبدال/الإعادة). */
  failReplaceFrom: number | null = null;
  constructor(db: InMemoryDatabase) { this.db = db; }

  async readSnapshot(): Promise<TextSnapshot> {
    const stores = emptyTextStores();
    for (const s of TEXT_STORES) stores[s] = this.db.all(s);
    return { stores, blobIds: [...this.db.table('fileBlobs').keys()] };
  }
  async readBlob(id: string): Promise<Uint8Array | null> {
    return (this.db.read('fileBlobs', id) as { data: Uint8Array } | undefined)?.data ?? null;
  }
  async putBlobIfAbsent(id: string, data: Uint8Array): Promise<boolean> {
    if (this.db.table('fileBlobs').has(id)) return false;
    this.db.write('fileBlobs', id, { id, data });
    return true;
  }
  async deleteBlobs(ids: readonly string[]): Promise<void> { for (const id of ids) this.db.table('fileBlobs').delete(id); }
  async sweepOrphanBlobs(): Promise<number> {
    let n = 0;
    for (const id of [...this.db.table('fileBlobs').keys()]) {
      if (!this.db.table('fileMetadata').has(id)) { this.db.table('fileBlobs').delete(id); n += 1; }
    }
    return n;
  }
  async replaceTextStores(rows: TextStores, requiredBlobIds: readonly string[]): Promise<void> {
    this.replaceCalls += 1;
    if (this.failReplaceFrom !== null && this.replaceCalls >= this.failReplaceFrom) throw new Error('StorageFailure: حقن فشل الإعادة');
    await this.db.transaction([...TEXT_STORES, 'fileBlobs'], async () => {
      for (const id of requiredBlobIds) if (!this.db.table('fileBlobs').has(id)) throw new ConflictError('مرفق مطلوب غير موجود');
      for (const s of TEXT_STORES) {
        this.db.table(s).clear();
        for (const r of rows[s]) this.db.write(s, (r as Record<string, string>)[BACKUP_STORE_KEYS[s]]!, r);
      }
    });
    this.afterReplace?.(this.replaceCalls);
  }
  async exclusive<T>(work: () => Promise<T>): Promise<T> { return work(); }
}

export class MemoryTemporaryStore implements TemporaryBackupStore {
  db = new InMemoryDatabase();
  discarded = false;
  async reset(): Promise<void> { this.db = new InMemoryDatabase(); }
  async putRows(store: TextStoreName, rows: unknown[]): Promise<void> {
    for (const r of rows) this.db.write(store, (r as Record<string, string>)[BACKUP_STORE_KEYS[store]]!, r);
  }
  async putBlob(id: string, data: Uint8Array): Promise<void> { this.db.write('fileBlobs', id, { id, data }); }
  async readStores(): Promise<TextSnapshot> {
    const stores = emptyTextStores();
    for (const s of TEXT_STORES) stores[s] = this.db.all(s);
    return { stores, blobIds: [...this.db.table('fileBlobs').keys()] };
  }
  async getBlob(id: string): Promise<Uint8Array | null> {
    return (this.db.read('fileBlobs', id) as { data: Uint8Array } | undefined)?.data ?? null;
  }
  async discard(): Promise<void> { this.discarded = true; this.db = new InMemoryDatabase(); }
}

export class MemoryTemporaryFactory implements TemporaryStoreFactory {
  readonly opened: MemoryTemporaryStore[] = [];
  openStaging(): TemporaryBackupStore { const s = new MemoryTemporaryStore(); this.opened.push(s); return s; }
  openRollback(): TemporaryBackupStore { const s = new MemoryTemporaryStore(); this.opened.push(s); return s; }
}
