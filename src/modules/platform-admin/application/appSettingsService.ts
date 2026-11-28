import { runAudited, type AuditedDeps } from '../../audit/application/auditedOperation.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';
import { assertValidSettingKey, type AppSetting, type AppSettingsRepository } from '../domain/appSetting.ts';

export const SETTINGS_STORE = 'appSettings';

export class AppSettingsService {
  private readonly deps: AuditedDeps;
  private readonly repo: AppSettingsRepository;

  constructor(deps: AuditedDeps, repo: AppSettingsRepository) {
    this.deps = deps;
    this.repo = repo;
  }

  async get(key: string): Promise<AppSetting | null> {
    assertValidSettingKey(key);
    return this.repo.get(key);
  }

  /** كتابة إعداد مع حدث تدقيق (قبل/بعد) في معاملة واحدة. */
  async set(key: string, value: unknown, actor: ActorContext): Promise<AppSetting> {
    assertValidSettingKey(key);
    return runAudited(this.deps, [SETTINGS_STORE], async () => {
      const previous = await this.repo.get(key);
      const next: AppSetting = { key, value, updatedAt: this.deps.clock.nowIso(), updatedBy: actor.actorId };
      await this.repo.put(next);
      return {
        result: next,
        audit: { action: previous ? 'update' : 'create', entityType: 'appSetting', entityId: key, actor, before: previous?.value, after: value },
      };
    });
  }

  /** ينشئ الإعداد فقط إن لم يوجد؛ القراءة والكتابة في المعاملة نفسها. */
  async setIfAbsent(key: string, value: unknown, actor: ActorContext): Promise<{ created: boolean; setting: AppSetting }> {
    assertValidSettingKey(key);
    return runAudited<{ created: boolean; setting: AppSetting }>(this.deps, [SETTINGS_STORE], async () => {
      const existing = await this.repo.get(key);
      if (existing) return { result: { created: false, setting: existing }, audit: null };
      const next: AppSetting = { key, value, updatedAt: this.deps.clock.nowIso(), updatedBy: actor.actorId };
      await this.repo.put(next);
      return {
        result: { created: true, setting: next },
        audit: { action: 'create', entityType: 'appSetting', entityId: key, actor, after: value },
      };
    });
  }
}
