import type { Clock, IdGenerator } from '../../src/shared/date-time/clock.ts';
import { InMemoryAppSettingsRepository, InMemoryAuditRepository, InMemoryDatabase, InMemoryFileBlobRepository, InMemoryFileMetadataRepository, InMemoryUnitOfWork } from '../../src/infrastructure/memory/inMemoryDatabase.ts';
import { AppSettingsService } from '../../src/modules/platform-admin/application/appSettingsService.ts';
import { FileAttachmentService } from '../../src/modules/attachments/application/fileAttachmentService.ts';
import type { StorageInfoProvider } from '../../src/modules/platform-admin/application/systemStatusService.ts';
import { SystemInitializer } from '../../src/modules/platform-admin/application/systemInitializer.ts';

export function createMemoryContainer(storage: StorageInfoProvider | null = null) {
  const db = new InMemoryDatabase();
  let tick = 0;
  let seq = 0;
  const clock: Clock = { nowIso: () => new Date(Date.UTC(2030, 0, 1, 0, 0, tick++)).toISOString() };
  const ids: IdGenerator = { next: () => `id-${++seq}` };
  const uow = new InMemoryUnitOfWork(db);
  const audit = new InMemoryAuditRepository(db);
  const settingsRepo = new InMemoryAppSettingsRepository(db);
  const deps = { uow, audit, clock, ids };
  const settings = new AppSettingsService(deps, settingsRepo);
  const initializer = new SystemInitializer(settings, clock);
  const fileMeta = new InMemoryFileMetadataRepository(db);
  const fileBlobs = new InMemoryFileBlobRepository(db);
  const files = new FileAttachmentService(deps, fileMeta, fileBlobs, storage);
  return { files, fileMeta, fileBlobs, db, uow, audit, settingsRepo, settings, initializer, deps, clock, ids };
}
