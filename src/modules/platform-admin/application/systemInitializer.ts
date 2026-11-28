import type { Clock } from '../../../shared/date-time/clock.ts';
import { SYSTEM_ACTOR } from '../../../shared/application/actor.ts';
import { SETTING_KEYS } from '../domain/appSetting.ts';
import type { AppSettingsService } from './appSettingsService.ts';

/** تهيئة أول تشغيل: تسجّل طابع التهيئة فقط. لا بيانات تجريبية ولا بذر. آمنة للتكرار. */
export class SystemInitializer {
  private readonly settings: AppSettingsService;
  private readonly clock: Clock;

  constructor(settings: AppSettingsService, clock: Clock) {
    this.settings = settings;
    this.clock = clock;
  }

  async ensureInitialized(): Promise<{ firstRun: boolean; initializedAt: string }> {
    const { created, setting } = await this.settings.setIfAbsent(SETTING_KEYS.systemInitializedAt, this.clock.nowIso(), SYSTEM_ACTOR);
    return { firstRun: created, initializedAt: String(setting.value) };
  }
}
