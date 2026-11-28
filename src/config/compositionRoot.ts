import { systemClock, uuidGenerator } from '../shared/date-time/clock.ts';
import { Pbkdf2PasswordHasher } from '../shared/security/passwordHasher.ts';
import { AppSettingsService } from '../modules/platform-admin/application/appSettingsService.ts';
import { SystemInitializer } from '../modules/platform-admin/application/systemInitializer.ts';
import { SystemStatusService } from '../modules/platform-admin/application/systemStatusService.ts';
import { FileAttachmentService } from '../modules/attachments/application/fileAttachmentService.ts';
import { AccountService } from '../modules/identity/application/accountService.ts';
import { Authorizer } from '../modules/identity/application/authorizer.ts';
import { CallingCodeService } from '../modules/identity/application/callingCodeService.ts';
import { CorrectionService } from '../modules/identity/application/correctionService.ts';
import { PersonMergeService } from '../modules/identity/application/personMergeService.ts';
import { SessionRegistry } from '../modules/identity/application/sessionRegistry.ts';
import { AuthService } from '../modules/identity/application/authService.ts';
import { BootstrapService } from '../modules/identity/application/bootstrapService.ts';
import { PersonService } from '../modules/identity/application/personService.ts';
import { RoleAssignmentService } from '../modules/identity/application/roleAssignmentService.ts';
import { ChurchDatabase } from '../infrastructure/database/indexeddb/database.ts';
import { DATABASE_NAME, LATEST_SCHEMA_VERSION } from '../infrastructure/database/indexeddb/schema.ts';
import { DexieUnitOfWork } from '../infrastructure/database/indexeddb/dexieUnitOfWork.ts';
import { DexieAuditRepository } from '../infrastructure/database/indexeddb/repositories/dexieAuditRepository.ts';
import { DexieAppSettingsRepository } from '../infrastructure/database/indexeddb/repositories/dexieAppSettingsRepository.ts';
import { DexieFileBlobRepository, DexieFileMetadataRepository } from '../infrastructure/database/indexeddb/repositories/dexieFileRepositories.ts';
import { createDexieIdentityRepositories } from '../infrastructure/database/indexeddb/repositories/dexieIdentityRepositories.ts';
import { BackupService } from '../modules/backup/application/backupService.ts';
import { SundaySchoolStructureService } from '../modules/sunday-school/application/structureService.ts';
import { SundaySchoolYearService } from '../modules/sunday-school/application/academicYearService.ts';
import { SundaySchoolEnrollmentService } from '../modules/sunday-school/application/enrollmentService.ts';
import { OnboardingService } from '../modules/onboarding/application/onboardingService.ts';
import { SundaySchoolMeetingService } from '../modules/sunday-school/application/meetingService.ts';
import { SundaySchoolAttendanceService } from '../modules/sunday-school/application/attendanceService.ts';
import { SundaySchoolReopenService } from '../modules/sunday-school/application/reopenService.ts';
import { SundaySchoolReportService } from '../modules/sunday-school/application/reportService.ts';
import { DeaconStructureService } from '../modules/deacons/application/deaconStructureService.ts';
import { DeaconRegistryService } from '../modules/deacons/application/deaconRegistryService.ts';
import { DeaconCodeService } from '../modules/deacons/application/deaconCodeService.ts';
import { createDexieDeaconsRepositories } from '../infrastructure/database/indexeddb/repositories/dexieDeaconsRepositories.ts';
import { SundaySchoolFollowUpService } from '../modules/sunday-school/application/followupService.ts';
import { createDexieSundaySchoolRepositories } from '../infrastructure/database/indexeddb/repositories/dexieSundaySchoolRepositories.ts';
import { DexieBackupStorage, DexieTemporaryStoreFactory } from '../infrastructure/database/indexeddb/repositories/dexieBackupStorage.ts';
import { BrowserStorageInfo } from '../infrastructure/browser/browserStorageInfo.ts';

/** يطابق package.json (يُكتب في ترويسة النسخ الاحتياطية للتشخيص). */
const APP_VERSION = '0.3.0';

export interface AppServices {
  initializer: SystemInitializer;
  status: SystemStatusService;
  settings: AppSettingsService;
  files: FileAttachmentService;
  bootstrap: BootstrapService;
  auth: AuthService;
  authorizer: Authorizer;
  persons: PersonService;
  roleAssignments: RoleAssignmentService;
  accounts: AccountService;
  corrections: CorrectionService;
  merges: PersonMergeService;
  callingCode: CallingCodeService;
  backup: BackupService;
  sundaySchoolStructure: SundaySchoolStructureService;
  sundaySchoolMeetings: SundaySchoolMeetingService;
  sundaySchoolAttendance: SundaySchoolAttendanceService;
  sundaySchoolReopen: SundaySchoolReopenService;
  sundaySchoolReports: SundaySchoolReportService;
  sundaySchoolFollowUps: SundaySchoolFollowUpService;
  deaconStructure: DeaconStructureService;
  deaconRegistry: DeaconRegistryService;
  deaconCodes: DeaconCodeService;
  sundaySchoolYears: SundaySchoolYearService;
  sundaySchoolEnrollment: SundaySchoolEnrollmentService;
  onboarding: OnboardingService;
  close(): void;
}

/** نقطة التجميع الوحيدة التي تعرف محوّلات IndexedDB. استبدالها بمحوّلات Supabase لاحقًا لا يمس الواجهة. */
export function createAppServices(databaseName: string = DATABASE_NAME): AppServices {
  const db = new ChurchDatabase(databaseName);
  const uow = new DexieUnitOfWork(db);
  const audit = new DexieAuditRepository(db);
  const settingsRepo = new DexieAppSettingsRepository(db);
  const auditedDeps = { uow, audit, clock: systemClock, ids: uuidGenerator };
  const settings = new AppSettingsService(auditedDeps, settingsRepo);
  const storageInfo = new BrowserStorageInfo();
  const repos = createDexieIdentityRepositories(db);
  const sessions = new SessionRegistry(systemClock, uuidGenerator);
  const identityDeps = { ...auditedDeps, repos, hasher: new Pbkdf2PasswordHasher(), settingsRepo, sessions };
  const authorizer = new Authorizer(auditedDeps, repos, sessions);
  const sundaySchoolRepos = createDexieSundaySchoolRepositories(db);
  const deaconRepos = createDexieDeaconsRepositories(db);
  const auth = new AuthService(identityDeps);
  const persons = new PersonService(identityDeps, authorizer);
  const roleAssignments = new RoleAssignmentService(identityDeps, authorizer);
  const accounts = new AccountService(identityDeps, authorizer);
  const sundaySchoolEnrollment = new SundaySchoolEnrollmentService(identityDeps, sundaySchoolRepos, authorizer);
  const deaconRegistry = new DeaconRegistryService(identityDeps, deaconRepos, authorizer);
  return {
    settings,
    files: new FileAttachmentService(auditedDeps, new DexieFileMetadataRepository(db), new DexieFileBlobRepository(db), storageInfo),
    initializer: new SystemInitializer(settings, systemClock),
    status: new SystemStatusService(audit, storageInfo, { databaseName, schemaVersion: LATEST_SCHEMA_VERSION }),
    bootstrap: new BootstrapService(identityDeps),
    auth,
    authorizer,
    persons,
    roleAssignments,
    accounts,
    corrections: new CorrectionService(identityDeps, authorizer),
    merges: new PersonMergeService(identityDeps, authorizer),
    callingCode: new CallingCodeService(identityDeps, authorizer),
    sundaySchoolStructure: new SundaySchoolStructureService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolMeetings: new SundaySchoolMeetingService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolAttendance: new SundaySchoolAttendanceService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolReopen: new SundaySchoolReopenService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolReports: new SundaySchoolReportService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolFollowUps: new SundaySchoolFollowUpService(identityDeps, sundaySchoolRepos, authorizer),
    deaconStructure: new DeaconStructureService(identityDeps, deaconRepos, authorizer),
    deaconRegistry,
    deaconCodes: new DeaconCodeService(identityDeps, deaconRepos, authorizer),
    sundaySchoolYears: new SundaySchoolYearService(identityDeps, sundaySchoolRepos, authorizer),
    sundaySchoolEnrollment,
    onboarding: new OnboardingService({ persons, accounts, roles: roleAssignments, enrollment: sundaySchoolEnrollment, deacons: deaconRegistry }),
    backup: new BackupService({
      audited: auditedDeps, authorizer, reverifier: auth, sessions, storage: new DexieBackupStorage(db), temp: new DexieTemporaryStoreFactory(),
      storageInfo, appVersion: APP_VERSION, schemaVersion: LATEST_SCHEMA_VERSION,
    }),
    close: () => db.close(),
  };
}
