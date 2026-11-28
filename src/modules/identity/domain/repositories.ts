import type { AccountCredential, UserAccount } from './account.ts';
import type { ContactKind, Person, PersonContact, PersonStatus } from './person.ts';
import type { AccountRequestRepository } from './accountRequest.ts';
import type { CorrectionRequestRepository } from './correction.ts';
import type { PersonMergeRepository } from './personMerge.ts';
import type { OperationalAssignment, Service, ServiceMembership, ServiceRoleAssignment } from './service.ts';

/** لا توجد delete في أي مستودع هوية عمدًا (حفظ التاريخ). */
export interface PersonRepository {
  getById(id: string): Promise<Person | null>;
  list(criteria?: { status?: PersonStatus }): Promise<Person[]>;
  add(person: Person): Promise<void>;
  update(person: Person): Promise<void>;
}
export interface PersonContactRepository {
  getById(id: string): Promise<PersonContact | null>;
  listByPerson(personId: string): Promise<PersonContact[]>;
  listAll(): Promise<PersonContact[]>;
  findByNormalizedValue(kind: ContactKind, normalizedValue: string): Promise<PersonContact[]>;
  add(contact: PersonContact): Promise<void>;
  /** يرفض (ConflictError) أي تغيير في rawValue أو هوية السجل — D13 على مستوى المستودع. */
  update(contact: PersonContact): Promise<void>;
}
export interface UserAccountRepository {
  getById(id: string): Promise<UserAccount | null>;
  getByUsername(username: string): Promise<UserAccount | null>;
  getByPersonId(personId: string): Promise<UserAccount[]>;
  count(): Promise<number>;
  list(): Promise<UserAccount[]>;
  /** يفشل بـ ConflictError عند تكرار اسم المستخدم. */
  add(account: UserAccount): Promise<void>;
  update(account: UserAccount): Promise<void>;
}
export interface AccountCredentialRepository {
  get(accountId: string): Promise<AccountCredential | null>;
  put(credential: AccountCredential): Promise<void>;
}
export interface ServiceRepository {
  getById(id: string): Promise<Service | null>;
  getByCode(code: string): Promise<Service | null>;
  list(): Promise<Service[]>;
  add(service: Service): Promise<void>;
  update(service: Service): Promise<void>;
}
export interface ServiceMembershipRepository {
  getById(id: string): Promise<ServiceMembership | null>;
  listByPerson(personId: string): Promise<ServiceMembership[]>;
  listByService(serviceId: string): Promise<ServiceMembership[]>;
  add(m: ServiceMembership): Promise<void>;
  update(m: ServiceMembership): Promise<void>;
}
export interface RoleAssignmentRepository {
  getById(id: string): Promise<ServiceRoleAssignment | null>;
  listByPerson(personId: string): Promise<ServiceRoleAssignment[]>;
  add(a: ServiceRoleAssignment): Promise<void>;
  update(a: ServiceRoleAssignment): Promise<void>;
}

export interface OperationalAssignmentRepository {
  getById(id: string): Promise<OperationalAssignment | null>;
  listByPerson(personId: string): Promise<OperationalAssignment[]>;
  add(a: OperationalAssignment): Promise<void>;
  update(a: OperationalAssignment): Promise<void>;
}

export interface IdentityRepositories {
  persons: PersonRepository;
  contacts: PersonContactRepository;
  accounts: UserAccountRepository;
  credentials: AccountCredentialRepository;
  services: ServiceRepository;
  memberships: ServiceMembershipRepository;
  roleAssignments: RoleAssignmentRepository;
  operationalAssignments: OperationalAssignmentRepository;
  accountRequests: AccountRequestRepository;
  corrections: CorrectionRequestRepository;
  merges: PersonMergeRepository;
}

export const IDENTITY_STORES = {
  persons: 'persons',
  contacts: 'personContacts',
  accounts: 'userAccounts',
  credentials: 'accountCredentials',
  services: 'services',
  memberships: 'serviceMemberships',
  roleAssignments: 'serviceRoleAssignments',
  operationalAssignments: 'operationalAssignments',
  accountRequests: 'accountRequests',
  corrections: 'correctionRequests',
  merges: 'personMerges',
} as const;
