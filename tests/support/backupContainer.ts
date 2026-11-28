import { InMemoryFileBlobRepository, InMemoryFileMetadataRepository } from '../../src/infrastructure/memory/inMemoryDatabase.ts';
import { FileAttachmentService } from '../../src/modules/attachments/application/fileAttachmentService.ts';
import { BackupService } from '../../src/modules/backup/application/backupService.ts';
import { ROLE_CODES, SERVICE_CODES } from '../../src/modules/identity/domain/roles.ts';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import type { StorageInfoProvider } from '../../src/modules/platform-admin/application/systemStatusService.ts';
import { createIdentityContainer } from './identityContainer.ts';
import { MemoryLiveBackupStorage, MemoryTemporaryFactory } from './memoryBackupStorage.ts';
import * as S from './fileSamples.ts';

export const TEST_KDF = { iterations: 1000, bounds: { min: 1000, max: 10_000_000 } } as const;
export const BACKUP_PW = 'عبارة مرور النسخة 2030';
export const GM_PW = 'correct-horse-1';

export function largePdf(size: number): Uint8Array {
  const b = S.bytes(S.ascii('%PDF-1.7\n'), size);
  for (let i = 9; i < b.length; i++) b[i] = i % 251;
  return b;
}

export async function createBackupContainer(opts: { storageInfo?: StorageInfoProvider | null; idOffset?: number } = {}) {
  const c = createIdentityContainer();
  for (let i = 0; i < (opts.idOffset ?? 0); i++) c.ids.next();
  const storage = new MemoryLiveBackupStorage(c.db);
  const temp = new MemoryTemporaryFactory();
  const audited = { uow: c.deps.uow, audit: c.deps.audit, clock: c.clock, ids: c.ids };
  const backup = new BackupService({
    audited, authorizer: c.authorizer, reverifier: c.auth, sessions: c.sessions, storage, temp,
    storageInfo: opts.storageInfo ?? null, appVersion: 'test', schemaVersion: 7, kdfIterations: TEST_KDF.iterations, kdfBounds: TEST_KDF.bounds,
  });
  const files = new FileAttachmentService(audited, new InMemoryFileMetadataRepository(c.db), new InMemoryFileBlobRepository(c.db), null);
  const gm = await c.bootstrapGm();

  /** بيانات مترابطة تغطي كل المخازن الخمسة عشر تقريبًا (مرفقان، حسابات، طلبات، تصحيح، دمج). */
  async function seedWorld(opts: { largeBlob?: number } = {}) {
    const sec = await c.seedAccount({ username: 'secretary1', roleCode: ROLE_CODES.SUNDAY_SCHOOL_SECRETARY, serviceCode: SERVICE_CODES.SUNDAY_SCHOOL });
    const p1 = await c.seedPerson('مخدوم أول', { serviceCode: SERVICE_CODES.SUNDAY_SCHOOL, unitId: 'class-1', contacts: [{ kind: 'phone', rawValue: '01012345678', ownerType: 'self', isPrimary: true }] });
    const p2 = await c.seedPerson('مخدوم ثانٍ', { serviceCode: SERVICE_CODES.SUNDAY_SCHOOL, unitId: 'class-1' });
    await c.seedClassAssignment(p1.personId, SERVICE_CODES.SUNDAY_SCHOOL, 'class-1');
    const f1 = await files.attach({ fileName: 'a.pdf', bytes: S.PDF(), ownerEntityType: 'person', ownerEntityId: p1.personId }, SYSTEM_ACTOR);
    const f2 = await files.attach({ fileName: 'b.png', bytes: S.PNG(), ownerEntityType: 'person', ownerEntityId: p2.personId }, SYSTEM_ACTOR);
    const ids = [f1.id, f2.id];
    if (opts.largeBlob) ids.push((await files.attach({ fileName: 'big.pdf', bytes: largePdf(opts.largeBlob), ownerEntityType: 'person', ownerEntityId: p1.personId }, SYSTEM_ACTOR)).id);
    return { sec, p1, p2, fileIds: ids };
  }

  /** يحوّل الجلسة إلى مدير عام جديد الجلسة (بعد انتهاء الجلسات). */
  const relogin = () => c.auth.login('gm-one', GM_PW);
  return { c, storage, temp, backup, files, gm, seedWorld, relogin };
}
export type BackupContainer = Awaited<ReturnType<typeof createBackupContainer>>;
