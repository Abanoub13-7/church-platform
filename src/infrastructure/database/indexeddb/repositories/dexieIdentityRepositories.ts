import { ConflictError, mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { AccountCredential, UserAccount } from '../../../../modules/identity/domain/account.ts';
import type { AccountRequest, AccountRequestStatus } from '../../../../modules/identity/domain/accountRequest.ts';
import type { CorrectionRequest, CorrectionStatus } from '../../../../modules/identity/domain/correction.ts';
import { assertContactUpdateAllowed, type ContactKind, type Person, type PersonContact, type PersonStatus } from '../../../../modules/identity/domain/person.ts';
import type { PersonMergeRecord } from '../../../../modules/identity/domain/personMerge.ts';
import type { IdentityRepositories } from '../../../../modules/identity/domain/repositories.ts';
import type { OperationalAssignment, Service, ServiceMembership, ServiceRoleAssignment } from '../../../../modules/identity/domain/service.ts';
import type { ChurchDatabase } from '../database.ts';

async function guard<T>(work: () => Promise<T>, conflictMessage?: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const name = (e as { name?: string; inner?: { name?: string } })?.name;
    const inner = (e as { inner?: { name?: string } })?.inner?.name;
    if (conflictMessage && (name === 'ConstraintError' || inner === 'ConstraintError')) throw new ConflictError(conflictMessage, { cause: e });
    throw mapStorageError(e);
  }
}

export function createDexieIdentityRepositories(db: ChurchDatabase): IdentityRepositories {
  return {
    persons: {
      getById: (id) => guard(async () => (await db.persons.get(id)) ?? null),
      list: (criteria: { status?: PersonStatus } = {}) =>
        guard(() => (criteria.status ? db.persons.where('status').equals(criteria.status).toArray() : db.persons.toArray())),
      add: (p: Person) => guard(async () => { await db.persons.add(p); }, 'المعرّف مكرر.'),
      update: (p: Person) => guard(async () => { await db.persons.put(p); }),
    },
    contacts: {
      getById: (id) => guard(async () => (await db.personContacts.get(id)) ?? null),
      listByPerson: (personId) => guard(() => db.personContacts.where('personId').equals(personId).toArray()),
      findByNormalizedValue: (kind: ContactKind, v: string) => guard(() => db.personContacts.where('[kind+normalizedValue]').equals([kind, v]).toArray()),
      add: (c: PersonContact) => guard(async () => { await db.personContacts.add(c); }, 'المعرّف مكرر.'),
      listAll: () => guard(() => db.personContacts.toArray()),
      /** D13 على مستوى المستودع: قراءة السجل الحالي داخل المعاملة نفسها ورفض تغيير القيمة الأصلية/الهوية. */
      update: (c: PersonContact) => guard(async () => {
        const previous = await db.personContacts.get(c.id);
        if (previous) assertContactUpdateAllowed(previous, c);
        await db.personContacts.put(c);
      }),
    },
    accounts: {
      getById: (id) => guard(async () => (await db.userAccounts.get(id)) ?? null),
      getByUsername: (u) => guard(async () => (await db.userAccounts.where('username').equals(u).first()) ?? null),
      getByPersonId: (personId) => guard(() => db.userAccounts.where('personId').equals(personId).toArray()),
      count: () => guard(() => db.userAccounts.count()),
      list: () => guard(() => db.userAccounts.toArray()),
      add: (a: UserAccount) => guard(async () => { await db.userAccounts.add(a); }, 'اسم المستخدم مستخدم بالفعل.'),
      update: (a: UserAccount) => guard(async () => { await db.userAccounts.put(a); }),
    },
    credentials: {
      get: (accountId) => guard(async () => (await db.accountCredentials.get(accountId)) ?? null),
      put: (c: AccountCredential) => guard(async () => { await db.accountCredentials.put(c); }),
    },
    services: {
      getById: (id) => guard(async () => (await db.services.get(id)) ?? null),
      getByCode: (code) => guard(async () => (await db.services.where('code').equals(code).first()) ?? null),
      list: () => guard(() => db.services.toArray()),
      add: (s: Service) => guard(async () => { await db.services.add(s); }, 'كود الخدمة مستخدم بالفعل.'),
      update: (s: Service) => guard(async () => { await db.services.put(s); }),
    },
    memberships: {
      getById: (id) => guard(async () => (await db.serviceMemberships.get(id)) ?? null),
      listByPerson: (personId) => guard(() => db.serviceMemberships.where('personId').equals(personId).toArray()),
      listByService: (serviceId) => guard(() => db.serviceMemberships.where('serviceId').equals(serviceId).toArray()),
      add: (m: ServiceMembership) => guard(async () => { await db.serviceMemberships.add(m); }, 'المعرّف مكرر.'),
      update: (m: ServiceMembership) => guard(async () => { await db.serviceMemberships.put(m); }),
    },
    roleAssignments: {
      getById: (id) => guard(async () => (await db.serviceRoleAssignments.get(id)) ?? null),
      listByPerson: (personId) => guard(() => db.serviceRoleAssignments.where('personId').equals(personId).toArray()),
      add: (a: ServiceRoleAssignment) => guard(async () => { await db.serviceRoleAssignments.add(a); }, 'المعرّف مكرر.'),
      update: (a: ServiceRoleAssignment) => guard(async () => { await db.serviceRoleAssignments.put(a); }),
    },
    operationalAssignments: {
      getById: (id) => guard(async () => (await db.operationalAssignments.get(id)) ?? null),
      listByPerson: (personId) => guard(() => db.operationalAssignments.where('personId').equals(personId).toArray()),
      add: (a: OperationalAssignment) => guard(async () => { await db.operationalAssignments.add(a); }, 'المعرّف مكرر.'),
      update: (a: OperationalAssignment) => guard(async () => { await db.operationalAssignments.put(a); }),
    },
    accountRequests: {
      getById: (id) => guard(async () => (await db.accountRequests.get(id)) ?? null),
      list: (criteria: { serviceId?: string; status?: AccountRequestStatus; personId?: string } = {}) => guard(async () =>
        (await db.accountRequests.toArray()).filter((r) => (criteria.serviceId === undefined || r.serviceId === criteria.serviceId)
          && (criteria.status === undefined || r.status === criteria.status) && (criteria.personId === undefined || r.personId === criteria.personId))),
      add: (r: AccountRequest) => guard(async () => { await db.accountRequests.add(r); }, 'المعرّف مكرر.'),
      update: (r: AccountRequest) => guard(async () => { await db.accountRequests.put(r); }),
    },
    corrections: {
      getById: (id) => guard(async () => (await db.correctionRequests.get(id)) ?? null),
      list: (criteria: { status?: CorrectionStatus; serviceId?: string; entityId?: string } = {}) => guard(async () =>
        (await db.correctionRequests.toArray()).filter((r) => (criteria.status === undefined || r.status === criteria.status)
          && (criteria.serviceId === undefined || r.serviceId === criteria.serviceId) && (criteria.entityId === undefined || r.entityId === criteria.entityId))),
      add: (r: CorrectionRequest) => guard(async () => { await db.correctionRequests.add(r); }, 'المعرّف مكرر.'),
      update: (r: CorrectionRequest) => guard(async () => { await db.correctionRequests.put(r); }),
    },
    merges: {
      getById: (id) => guard(async () => (await db.personMerges.get(id)) ?? null),
      list: (criteria: { personId?: string } = {}) => guard(async () =>
        (await db.personMerges.toArray()).filter((m) => criteria.personId === undefined || m.keptPersonId === criteria.personId || m.mergedPersonId === criteria.personId)),
      add: (r: PersonMergeRecord) => guard(async () => { await db.personMerges.add(r); }, 'المعرّف مكرر.'),
    },
  };
}
