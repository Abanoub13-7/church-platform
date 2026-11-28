import { ValidationError } from '../../../shared/errors/appErrors.ts';

export interface AppSetting {
  key: string;
  value: unknown;
  updatedAt: string;
  updatedBy: string | null;
}

export interface AppSettingsRepository {
  get(key: string): Promise<AppSetting | null>;
  put(setting: AppSetting): Promise<void>;
  list(): Promise<AppSetting[]>;
}

const KEY_PATTERN = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)*$/;

export function assertValidSettingKey(key: string): void {
  if (!KEY_PATTERN.test(key)) throw new ValidationError('مفتاح الإعداد غير صالح.', { details: { key } });
}

export const SETTING_KEYS = {
  systemInitializedAt: 'system.initializedAt',
  bootstrapCompletedAt: 'bootstrap.completedAt',
  /** N15: رمز البلد الافتراضي لتطبيع الأرقام المحلية (يُخزَّن بصيغة +20). */
  defaultCallingCode: 'identity.defaultCallingCode',
} as const;
