import { ConflictError } from '../../shared/errors/appErrors.ts';
import type { AccountCredential, UserAccount } from '../../modules/identity/domain/account.ts';
import type { AccountRequest, AccountRequestStatus } from '../../modules/identity/domain/accountRequest.ts';
import type { CorrectionRequest, CorrectionStatus } from '../../modules/identity/domain/correction.ts';
import { assertContactUpdateAllowed, type ContactKind, type Person, type PersonContact, type PersonStatus } from '../../modules/identity/domain/person.ts';
import type { PersonMergeRecord } from '../../modules/identity/domain/personMerge.ts';
import {
  IDENTITY_STORES, type AccountCredentialRepository, type IdentityRepositories, type OperationalAssignmentRepository, type PersonContactRepository, type PersonRepository,
  type RoleAssignmentRepository, type ServiceMembershipRepository, type ServiceRepository, type UserAccountRepository,
} from '../../modules/identity/domain/repositories.ts';
import type { OperationalAssignment, Service, ServiceMembership, ServiceRoleAssignment } from '../../modules/identity/domain/service.ts';
import type { InMemoryDatabase } from './inMemoryDatabase.ts';

/** مستودعات الهوية على محاكي الذاكرة (للاختبار فقط). تحاكي قيود الفهارس الفريدة في IndexedDB. */
class Table<T extends { id: string }> {
  protected readonly db: InMemoryDatabase;
  protected readonly store: string;
  constructor(db: InMemoryDatabase, store: string) {
    this.db = db;
    this.store = store;
  }
  protected all(): T[] { return this.db.all(this.store) as T[]; }
  async getById(id: string): Promise<T | null> { return (this.db.read(this.store, id) as T | undefined) ?? null; }
  async add(row: T): Promise<void> {
    if (this.db.table(this.store).has(row.id)) throw new ConflictError('المعرّف مكرر.');
    this.db.write(this.store, row.id, row);
  }
  async update(row: T): Promise<void> {
    if (!this.db.table(this.store).has(row.id)) throw new Error(`NotFoundError: ${this.store}/${row.id}`);
    this.db.write(this.store, row.id, row);
  }
}

class MemPersons extends Table<Person> implements PersonRepository {
  async list(criteria: { status?: PersonStatus } = {}): Promise<Person[]> {
    return this.all().filter((p) => criteria.status === undefined || p.status === criteria.status);
  }
}
class MemContacts extends Table<PersonContact> implements PersonContactRepository {
  async listAll(): Promise<PersonContact[]> { return this.all(); }
  /** D13 على مستوى المستودع: لا تعديل للقيمة الأصلية ولا لهوية السجل. */
  override async update(row: PersonContact): Promise<void> {
    const previous = await this.getById(row.id);
    if (previous) assertContactUpdateAllowed(previous, row);
    await super.update(row);
  }
  async listByPerson(personId: string): Promise<PersonContact[]> { return this.all().filter((c) => c.personId === personId); }
  async findByNormalizedValue(kind: ContactKind, normalizedValue: string): Promise<PersonContact[]> {
    return this.all().filter((c) => c.kind === kind && c.normalizedValue === normalizedValue);
  }
}
class MemAccounts extends Table<UserAccount> implements UserAccountRepository {
  async getByUsername(username: string): Promise<UserAccount | null> { return this.all().find((a) => a.username === username) ?? null; }
  async getByPersonId(personId: string): Promise<UserAccount[]> { return this.all().filter((a) => a.personId === personId); }
  async count(): Promise<number> { return this.db.table(this.store).size; }
  async list(): Promise<UserAccount[]> { return this.all(); }
  override async add(account: UserAccount): Promise<void> {
    if (this.all().some((a) => a.username === account.username)) throw new ConflictError('اسم المستخدم مستخدم بالفعل.');
    await super.add(account);
  }
}
class MemCredentials implements AccountCredentialRepository {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async get(accountId: string): Promise<AccountCredential | null> { return (this.db.read(IDENTITY_STORES.credentials, accountId) as AccountCredential | undefined) ?? null; }
  async put(c: AccountCredential): Promise<void> { this.db.write(IDENTITY_STORES.credentials, c.accountId, c); }
}
class MemServices extends Table<Service> implements ServiceRepository {
  async getByCode(code: string): Promise<Service | null> { return this.all().find((s) => s.code === code) ?? null; }
  async list(): Promise<Service[]> { return this.all(); }
  override async add(s: Service): Promise<void> {
    if (this.all().some((x) => x.code === s.code)) throw new ConflictError('كود الخدمة مستخدم بالفعل.');
    await super.add(s);
  }
}
class MemMemberships extends Table<ServiceMembership> implements ServiceMembershipRepository {
  async listByPerson(personId: string): Promise<ServiceMembership[]> { return this.all().filter((m) => m.personId === personId); }
  async listByService(serviceId: string): Promise<ServiceMembership[]> { return this.all().filter((m) => m.serviceId === serviceId); }
}
class MemRoleAssignments extends Table<ServiceRoleAssignment> implements RoleAssignmentRepository {
  async listByPerson(personId: string): Promise<ServiceRoleAssignment[]> { return this.all().filter((a) => a.personId === personId); }
}

class MemOperational extends Table<OperationalAssignment> implements OperationalAssignmentRepository {
  async listByPerson(personId: string): Promise<OperationalAssignment[]> { return this.all().filter((a) => a.personId === personId); }
}
class MemAccountRequests extends Table<AccountRequest> {
  async list(criteria: { serviceId?: string; status?: AccountRequestStatus; personId?: string } = {}): Promise<AccountRequest[]> {
    return this.all().filter((r) => (criteria.serviceId === undefined || r.serviceId === criteria.serviceId)
      && (criteria.status === undefined || r.status === criteria.status) && (criteria.personId === undefined || r.personId === criteria.personId));
  }
}
class MemCorrections extends Table<CorrectionRequest> {
  async list(criteria: { status?: CorrectionStatus; serviceId?: string; entityId?: string } = {}): Promise<CorrectionRequest[]> {
    return this.all().filter((r) => (criteria.status === undefined || r.status === criteria.status)
      && (criteria.serviceId === undefined || r.serviceId === criteria.serviceId) && (criteria.entityId === undefined || r.entityId === criteria.entityId));
  }
}
class MemMerges {
  private readonly db: InMemoryDatabase;
  constructor(db: InMemoryDatabase) { this.db = db; }
  async getById(id: string): Promise<PersonMergeRecord | null> { return (this.db.read(IDENTITY_STORES.merges, id) as PersonMergeRecord | undefined) ?? null; }
  async list(criteria: { personId?: string } = {}): Promise<PersonMergeRecord[]> {
    return (this.db.all(IDENTITY_STORES.merges) as PersonMergeRecord[]).filter((m) => criteria.personId === undefined || m.keptPersonId === criteria.personId || m.mergedPersonId === criteria.personId);
  }
  async add(r: PersonMergeRecord): Promise<void> {
    if (this.db.table(IDENTITY_STORES.merges).has(r.id)) throw new ConflictError('المعرّف مكرر.');
    this.db.write(IDENTITY_STORES.merges, r.id, r);
  }
}

export function createInMemoryIdentityRepositories(db: InMemoryDatabase): IdentityRepositories {
  return {
    persons: new MemPersons(db, IDENTITY_STORES.persons),
    contacts: new MemContacts(db, IDENTITY_STORES.contacts),
    accounts: new MemAccounts(db, IDENTITY_STORES.accounts),
    credentials: new MemCredentials(db),
    services: new MemServices(db, IDENTITY_STORES.services),
    memberships: new MemMemberships(db, IDENTITY_STORES.memberships),
    roleAssignments: new MemRoleAssignments(db, IDENTITY_STORES.roleAssignments),
    operationalAssignments: new MemOperational(db, IDENTITY_STORES.operationalAssignments),
    accountRequests: new MemAccountRequests(db, IDENTITY_STORES.accountRequests),
    corrections: new MemCorrections(db, IDENTITY_STORES.corrections),
    merges: new MemMerges(db),
  };
}
