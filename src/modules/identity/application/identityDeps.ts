import type { PasswordHasher } from '../../../shared/security/passwordHasher.ts';
import type { AuditedDeps } from '../../audit/application/auditedOperation.ts';
import type { AppSettingsRepository } from '../../platform-admin/domain/appSetting.ts';
import type { IdentityRepositories } from '../domain/repositories.ts';
import type { SessionRegistry } from './sessionRegistry.ts';

export interface IdentityDeps extends AuditedDeps {
  repos: IdentityRepositories;
  hasher: PasswordHasher;
  settingsRepo: AppSettingsRepository;
  sessions: SessionRegistry;
}
