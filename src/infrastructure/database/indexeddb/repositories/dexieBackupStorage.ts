import Dexie from 'dexie';
import { ConflictError, mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { LiveBackupStorage, TemporaryBackupStore, TemporaryStoreFactory } from '../../../../modules/backup/domain/backupPorts.ts';
import { BACKUP_STORE_KEYS, TEXT_STORES, emptyTextStores, type TextSnapshot, type TextStoreName, type TextStores } from '../../../../modules/backup/domain/backupStores.ts';
import { ChurchDatabase } from '../database.ts';

/** أسماء القاعدتين المؤقتتين (مرحلية وتراجع). تختلفان عن القاعدة الحية وعن أسماء التطبيق القديم. */
export const RESTORE_STAGING_DATABASE_NAME = 'church-platform-restore-staging';
export const RESTORE_ROLLBACK_DATABASE_NAME = 'church-platform-restore-rollback';
const LOCK_NAME = 'church-platform-backup';

function wrap<T>(work: () => Promise<T>): Promise<T> {
  return work().catch((e: unknown) => { throw mapStorageError(e); });
}

/** المحوّل الوحيد للقاعدة الحية في المرحلة 3. لا يعرفه إلا compositionRoot. */
export class DexieBackupStorage implements LiveBackupStorage {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }

  readSnapshot(): Promise<TextSnapshot> {
    return wrap(async () => {
      const tables = [...TEXT_STORES, 'fileBlobs'].map((n) => this.db.table(n));
      return this.db.transaction('r', tables, async () => {
        const stores = emptyTextStores();
        for (const s of TEXT_STORES) stores[s] = await this.db.table(s).toArray();
        const blobIds = (await this.db.fileBlobs.toCollection().primaryKeys()) as string[];
        return { stores, blobIds };
      });
    });
  }

  readBlob(id: string): Promise<Uint8Array | null> {
    return wrap(async () => (await this.db.fileBlobs.get(id))?.data ?? null);
  }

  putBlobIfAbsent(id: string, data: Uint8Array): Promise<boolean> {
    return wrap(() => this.db.transaction('rw', this.db.fileBlobs, async () => {
      if ((await this.db.fileBlobs.get(id)) !== undefined) return false;
      await this.db.fileBlobs.add({ id, data });
      return true;
    }));
  }

  deleteBlobs(ids: readonly string[]): Promise<void> {
    return wrap(() => this.db.fileBlobs.bulkDelete([...ids]));
  }

  sweepOrphanBlobs(): Promise<number> {
    return wrap(() => this.db.transaction('rw', [this.db.fileBlobs, this.db.fileMetadata], async () => {
      const blobIds = (await this.db.fileBlobs.toCollection().primaryKeys()) as string[];
      const referenced = new Set((await this.db.fileMetadata.toCollection().primaryKeys()) as string[]);
      const orphans = blobIds.filter((id) => !referenced.has(id));
      if (orphans.length > 0) await this.db.fileBlobs.bulkDelete(orphans);
      return orphans.length;
    }));
  }

  /**
   * معاملة واحدة على كل المخازن: clear ثم bulkAdd، والتأكد من وجود المرفقات المطلوبة وتطابق الأعداد والمفاتيح قبل الإتمام.
   * لا انتظار لأي وعد خارج IndexedDB داخلها (فلا تشفير ولا تجزئة). أي استثناء يُلغي المعاملة كلها.
   */
  replaceTextStores(rows: TextStores, requiredBlobIds: readonly string[]): Promise<void> {
    return wrap(async () => {
      const tables = [...TEXT_STORES.map((n) => this.db.table(n)), this.db.fileBlobs];
      await this.db.transaction('rw', tables, async () => {
        const present = new Set((await this.db.fileBlobs.where(':id').anyOf([...requiredBlobIds]).primaryKeys()) as string[]);
        if (present.size !== new Set(requiredBlobIds).size) throw new ConflictError('مرفق مطلوب غير موجود قبل الاستبدال؛ أُلغيت العملية.');
        for (const s of TEXT_STORES) {
          const table = this.db.table(s);
          await table.clear();
          await table.bulkAdd(rows[s]);
        }
        for (const s of TEXT_STORES) {
          const table = this.db.table(s);
          const keys = (await table.toCollection().primaryKeys()) as string[];
          const expected = rows[s].map((r) => (r as Record<string, unknown>)[BACKUP_STORE_KEYS[s]] as string);
          if (keys.length !== expected.length || new Set(keys).size !== expected.length || expected.some((k) => !keys.includes(k))) {
            throw new ConflictError(`فشل فحص الأعداد والمفاتيح للمخزن ${s}؛ أُلغيت العملية.`);
          }
        }
      });
    });
  }

  async exclusive<T>(work: () => Promise<T>): Promise<T> {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    if (!locks) return work();
    return locks.request(LOCK_NAME, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
      if (!lock) throw new ConflictError('عملية نسخ احتياطي أو استعادة جارية في نافذة أخرى. انتظر حتى تنتهي.');
      return work();
    });
  }
}

/** قاعدة مؤقتة بالمخطط نفسه (فهارسها وقيودها)، تُحذف كاملة عند الانتهاء. حذفها لا يمس القاعدة الحية. */
export class DexieTemporaryStore implements TemporaryBackupStore {
  private readonly name: string;
  private db: ChurchDatabase;
  constructor(name: string) {
    this.name = name;
    this.db = new ChurchDatabase(name);
  }

  async reset(): Promise<void> {
    await wrap(async () => {
      this.db.close();
      await Dexie.delete(this.name);
      this.db = new ChurchDatabase(this.name);
      await this.db.open();
    });
  }

  putRows(store: TextStoreName, rows: unknown[]): Promise<void> {
    return wrap(async () => { await this.db.table(store).bulkAdd(rows); });
  }

  putBlob(id: string, data: Uint8Array): Promise<void> {
    return wrap(async () => { await this.db.fileBlobs.add({ id, data }); });
  }

  readStores(): Promise<TextSnapshot> {
    return wrap(async () => {
      const stores = emptyTextStores();
      for (const s of TEXT_STORES) stores[s] = await this.db.table(s).toArray();
      return { stores, blobIds: (await this.db.fileBlobs.toCollection().primaryKeys()) as string[] };
    });
  }

  getBlob(id: string): Promise<Uint8Array | null> {
    return wrap(async () => (await this.db.fileBlobs.get(id))?.data ?? null);
  }

  async discard(): Promise<void> {
    await wrap(async () => {
      this.db.close();
      await Dexie.delete(this.name);
    });
  }
}

export class DexieTemporaryStoreFactory implements TemporaryStoreFactory {
  openStaging(): TemporaryBackupStore { return new DexieTemporaryStore(RESTORE_STAGING_DATABASE_NAME); }
  openRollback(): TemporaryBackupStore { return new DexieTemporaryStore(RESTORE_ROLLBACK_DATABASE_NAME); }
}
