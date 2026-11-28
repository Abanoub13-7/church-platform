import type { AppSetting, AppSettingsRepository } from '../../../../modules/platform-admin/domain/appSetting.ts';
import { mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { ChurchDatabase } from '../database.ts';

export class DexieAppSettingsRepository implements AppSettingsRepository {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }

  async get(key: string): Promise<AppSetting | null> {
    try { return (await this.db.appSettings.get(key)) ?? null; } catch (e) { throw mapStorageError(e); }
  }
  async put(setting: AppSetting): Promise<void> {
    try { await this.db.appSettings.put(setting); } catch (e) { throw mapStorageError(e); }
  }
  async list(): Promise<AppSetting[]> {
    try { return await this.db.appSettings.toArray(); } catch (e) { throw mapStorageError(e); }
  }
}
