import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SYSTEM_ACTOR } from '../../src/shared/application/actor.ts';
import { SETTING_KEYS } from '../../src/modules/platform-admin/domain/appSetting.ts';
import { StorageQuotaError, ValidationError } from '../../src/shared/errors/appErrors.ts';
import { createMemoryContainer } from '../support/memoryContainer.ts';

test('قاعدة جديدة فارغة تمامًا قبل التهيئة (لا بيانات تجريبية)', async () => {
  const c = createMemoryContainer();
  assert.equal((await c.settingsRepo.list()).length, 0);
  assert.equal(await c.audit.count(), 0);
});

test('التهيئة الأولى تنشئ إعداد الطابع وحدث تدقيق واحدًا فقط', async () => {
  const c = createMemoryContainer();
  const r = await c.initializer.ensureInitialized();
  assert.equal(r.firstRun, true);
  assert.equal((await c.settingsRepo.list()).length, 1);
  const events = await c.audit.list();
  assert.equal(events.length, 1);
  assert.equal(events[0]!.entityId, SETTING_KEYS.systemInitializedAt);
});

test('التهيئة آمنة للتكرار ولا تغيّر الطابع الأول ولا تضيف تدقيقًا', async () => {
  const c = createMemoryContainer();
  const first = await c.initializer.ensureInitialized();
  const second = await c.initializer.ensureInitialized();
  assert.equal(second.firstRun, false);
  assert.equal(second.initializedAt, first.initializedAt);
  assert.equal(await c.audit.count(), 1);
});

test('تحديث إعداد يسجل القيمة قبل وبعد', async () => {
  const c = createMemoryContainer();
  await c.settings.set('ui.theme', 'light', SYSTEM_ACTOR);
  await c.settings.set('ui.theme', 'dark', SYSTEM_ACTOR);
  const [latest] = await c.audit.list({ entityId: 'ui.theme', limit: 1 });
  assert.equal(latest!.action, 'update');
  assert.equal(latest!.before, 'light');
  assert.equal(latest!.after, 'dark');
});

test('مفتاح إعداد غير صالح يُرفض', async () => {
  const c = createMemoryContainer();
  await assert.rejects(c.settings.set('Bad Key!', 1, SYSTEM_ACTOR), ValidationError);
});

test('فشل الحفظ (كوتا) في التهيئة لا يترك إعدادًا ولا ينجح كذبًا', async () => {
  const c = createMemoryContainer();
  c.db.onWrite = () => { throw new DOMException('full', 'QuotaExceededError'); };
  await assert.rejects(c.initializer.ensureInitialized(), StorageQuotaError);
  c.db.onWrite = null;
  assert.equal((await c.settingsRepo.list()).length, 0);
  assert.equal(await c.audit.count(), 0);
});
