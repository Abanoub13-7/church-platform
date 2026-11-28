// يتطلب تثبيت الحزم (dexie, fake-indexeddb). لم يُشغَّل في بيئة الإنشاء بلا شبكة.
import 'fake-indexeddb/auto';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ChurchDatabase } from '../../src/infrastructure/database/indexeddb/database.ts';
import { DexieUnitOfWork } from '../../src/infrastructure/database/indexeddb/dexieUnitOfWork.ts';
import { DexieAuditRepository } from '../../src/infrastructure/database/indexeddb/repositories/dexieAuditRepository.ts';
import { DexieAppSettingsRepository } from '../../src/infrastructure/database/indexeddb/repositories/dexieAppSettingsRepository.ts';
import { LATEST_SCHEMA_VERSION, LEGACY_DATABASE_NAMES, SCHEMA_VERSIONS } from '../../src/infrastructure/database/indexeddb/schema.ts';
import { AppSettingsService } from '../../src/modules/platform-admin/application/appSettingsService.ts';
import { SystemInitializer } from '../../src/modules/platform-admin/application/systemInitializer.ts';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import { systemClock, uuidGenerator } from '../../src/shared/date-time/clock.ts';

let n = 0;
function fresh() {
  const db = new ChurchDatabase(`test-db-${++n}`);
  const uow = new DexieUnitOfWork(db);
  const audit = new DexieAuditRepository(db);
  const repo = new DexieAppSettingsRepository(db);
  const settings = new AppSettingsService({ uow, audit, clock: systemClock, ids: uuidGenerator }, repo);
  return { db, uow, audit, repo, settings };
}

test('المخطط يُنشأ بكل المخازن المعرّفة عبر كل الإصدارات', async () => {
  const { db } = fresh();
  await db.open();
  const expected = [...new Set(SCHEMA_VERSIONS.flatMap((v) => Object.keys(v.stores)))].sort();
  assert.deepEqual(db.tables.map((t) => t.name).sort(), expected);
  db.close();
});

test('رفض فتح قاعدة باسم القديم', () => {
  for (const name of LEGACY_DATABASE_NAMES) assert.throws(() => new ChurchDatabase(name));
});

test('الكتابة والتدقيق ذريّان: فشل التدقيق يتراجع عن الإعداد', async () => {
  const { db, uow, audit, repo } = fresh();
  const failing = { ...audit, append: async () => { throw new DOMException('full', 'QuotaExceededError'); }, list: audit.list.bind(audit), count: audit.count.bind(audit) };
  const svc = new AppSettingsService({ uow, audit: failing, clock: systemClock, ids: uuidGenerator }, repo);
  await assert.rejects(svc.set('ui.theme', 'dark', SYSTEM_ACTOR), (e: Error) => e.name === 'StorageQuotaError');
  assert.equal(await repo.get('ui.theme'), null);
  db.close();
});

test('التهيئة مرتين: إعداد واحد وحدث تدقيق واحد', async () => {
  const { db, audit, settings } = fresh();
  const init = new SystemInitializer(settings, systemClock);
  await init.ensureInitialized();
  await init.ensureInitialized();
  assert.equal(await audit.count(), 1);
  db.close();
});

test('سجل التدقيق يرفض إعادة استخدام المعرّف (لا استبدال للتاريخ)', async () => {
  const { db, audit } = fresh();
  const ev = { id: 'x', timestamp: new Date().toISOString(), actorId: null, actorLabel: 's', actorRole: null, serviceId: null, action: 'system' as const, entityType: 't', entityId: '1' };
  await audit.append(ev);
  await assert.rejects(audit.append(ev));
  db.close();
});

import { DexieFileBlobRepository, DexieFileMetadataRepository } from '../../src/infrastructure/database/indexeddb/repositories/dexieFileRepositories.ts';
import { FileAttachmentService } from '../../src/modules/attachments/application/fileAttachmentService.ts';
import { checkUpgradeAdvice, detectInstalledVersion } from '../../src/infrastructure/database/indexeddb/installedVersion.ts';
import * as S from '../support/fileSamples.ts';

function freshFiles() {
  const f = fresh();
  const files = new FileAttachmentService(
    { uow: f.uow, audit: f.audit, clock: systemClock, ids: uuidGenerator },
    new DexieFileMetadataRepository(f.db), new DexieFileBlobRepository(f.db),
  );
  return { ...f, files };
}

test('رفع ملف: المحتوى والبيانات الوصفية والتدقيق تُحفظ وتُقرأ', async () => {
  const { db, files, audit } = freshFiles();
  const m = await files.attach({ fileName: 'a.pdf', bytes: S.PDF(), ownerEntityType: 'lesson', ownerEntityId: 'L1' }, SYSTEM_ACTOR);
  assert.deepEqual(await files.getContent(m.id), S.PDF());
  assert.equal((await files.listByOwner('lesson', 'L1')).length, 1);
  assert.equal(await audit.count(), 1);
  db.close();
});

test('رفع ملف: فشل التدقيق يتراجع عن المحتوى والبيانات الوصفية', async () => {
  const f = freshFiles();
  const failing = { ...f.audit, append: async () => { throw new DOMException('full', 'QuotaExceededError'); }, list: f.audit.list.bind(f.audit), count: f.audit.count.bind(f.audit) };
  const files = new FileAttachmentService(
    { uow: f.uow, audit: failing, clock: systemClock, ids: uuidGenerator },
    new DexieFileMetadataRepository(f.db), new DexieFileBlobRepository(f.db),
  );
  await assert.rejects(files.attach({ fileName: 'a.pdf', bytes: S.PDF(), ownerEntityType: 'x', ownerEntityId: '1' }, SYSTEM_ACTOR));
  assert.equal(await f.db.fileBlobs.count(), 0);
  assert.equal(await f.db.fileMetadata.count(), 0);
  f.db.close();
});

test('الإصدار المثبّت: null لقاعدة غير موجودة والإصدار الأحدث بعد إنشائها، ولا توصية بنسخة', async () => {
  const name = `probe-db-${++n}`;
  assert.equal(await detectInstalledVersion(name), null);
  const db = new ChurchDatabase(name);
  await db.open();
  db.close();
  assert.equal(await detectInstalledVersion(name), LATEST_SCHEMA_VERSION);
  assert.equal((await checkUpgradeAdvice(name)).backupRecommended, false);
});

test('رفض فحص إصدار قاعدة باسم القديم', async () => {
  await assert.rejects(detectInstalledVersion(LEGACY_DATABASE_NAMES[0]!));
});
