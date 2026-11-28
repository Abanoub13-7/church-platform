import Dexie, { type Table } from 'dexie';
import type { AuditEvent } from '../../../modules/audit/domain/auditEvent.ts';
import type { AppSetting } from '../../../modules/platform-admin/domain/appSetting.ts';
import type { FileMetadata } from '../../../modules/attachments/domain/fileAttachment.ts';
import type { AccountCredential, UserAccount } from '../../../modules/identity/domain/account.ts';
import type { AccountRequest } from '../../../modules/identity/domain/accountRequest.ts';
import type { CorrectionRequest } from '../../../modules/identity/domain/correction.ts';
import type { Person, PersonContact } from '../../../modules/identity/domain/person.ts';
import type { PersonMergeRecord } from '../../../modules/identity/domain/personMerge.ts';
import type { OperationalAssignment, Service, ServiceMembership, ServiceRoleAssignment } from '../../../modules/identity/domain/service.ts';
import type { SundaySchoolClass, SundaySchoolStage, SundaySchoolYear } from '../../../modules/sunday-school/domain/structure.ts';
import type { SundaySchoolAttendance, SundaySchoolMeeting, SundaySchoolMeetingReopenRequest } from '../../../modules/sunday-school/domain/meetings.ts';
import type { SundaySchoolFollowUp } from '../../../modules/sunday-school/domain/followups.ts';
import type { DeaconAttendance, DeaconClass, DeaconCode, DeaconEnrollment, DeaconLevel, DeaconLookupGuard, DeaconYear } from '../../../modules/deacons/domain/deacons.ts';
import { DATABASE_NAME, SCHEMA_VERSIONS, assertSafeDatabaseName, type MigrationTransaction } from './schema.ts';

export interface FileBlobRow {
  id: string;
  data: Uint8Array;
}

export class ChurchDatabase extends Dexie {
  auditLogs!: Table<AuditEvent, string>;
  appSettings!: Table<AppSetting, string>;
  fileMetadata!: Table<FileMetadata, string>;
  fileBlobs!: Table<FileBlobRow, string>;
  persons!: Table<Person, string>;
  personContacts!: Table<PersonContact, string>;
  userAccounts!: Table<UserAccount, string>;
  accountCredentials!: Table<AccountCredential, string>;
  services!: Table<Service, string>;
  serviceMemberships!: Table<ServiceMembership, string>;
  serviceRoleAssignments!: Table<ServiceRoleAssignment, string>;
  operationalAssignments!: Table<OperationalAssignment, string>;
  accountRequests!: Table<AccountRequest, string>;
  correctionRequests!: Table<CorrectionRequest, string>;
  personMerges!: Table<PersonMergeRecord, string>;
  sundaySchoolStages!: Table<SundaySchoolStage, string>;
  sundaySchoolClasses!: Table<SundaySchoolClass, string>;
  sundaySchoolYears!: Table<SundaySchoolYear, string>;
  sundaySchoolMeetings!: Table<SundaySchoolMeeting, string>;
  sundaySchoolAttendance!: Table<SundaySchoolAttendance, string>;
  sundaySchoolMeetingReopenRequests!: Table<SundaySchoolMeetingReopenRequest, string>;
  sundaySchoolFollowUps!: Table<SundaySchoolFollowUp, string>;
  deaconLevels!: Table<DeaconLevel, string>;
  deaconClasses!: Table<DeaconClass, string>;
  deaconYears!: Table<DeaconYear, string>;
  deaconEnrollments!: Table<DeaconEnrollment, string>;
  deaconAttendance!: Table<DeaconAttendance, string>;
  deaconCodes!: Table<DeaconCode, string>;
  deaconLookupGuard!: Table<DeaconLookupGuard, string>;

  constructor(name: string = DATABASE_NAME) {
    assertSafeDatabaseName(name);
    super(name);
    for (const v of SCHEMA_VERSIONS) {
      const version = this.version(v.version).stores(v.stores);
      const upgrade = v.upgrade;
      if (upgrade) version.upgrade((tx) => upgrade(tx as unknown as MigrationTransaction));
    }
  }
}
