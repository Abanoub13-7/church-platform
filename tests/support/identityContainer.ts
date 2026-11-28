import type { Clock, IdGenerator } from '../../src/shared/date-time/clock.ts';
import { Pbkdf2PasswordHasher } from '../../src/shared/security/passwordHasher.ts';
import { InMemoryAppSettingsRepository, InMemoryAuditRepository, InMemoryDatabase, InMemoryUnitOfWork } from '../../src/infrastructure/memory/inMemoryDatabase.ts';
import { createInMemoryIdentityRepositories } from '../../src/infrastructure/memory/inMemoryIdentity.ts';
import { AccountService } from '../../src/modules/identity/application/accountService.ts';
import { Authorizer } from '../../src/modules/identity/application/authorizer.ts';
import { AuthService } from '../../src/modules/identity/application/authService.ts';
import { BootstrapService } from '../../src/modules/identity/application/bootstrapService.ts';
import { CallingCodeService } from '../../src/modules/identity/application/callingCodeService.ts';
import { CorrectionService } from '../../src/modules/identity/application/correctionService.ts';
import { PersonMergeService } from '../../src/modules/identity/application/personMergeService.ts';
import { PersonService, type ContactInput } from '../../src/modules/identity/application/personService.ts';
import { RoleAssignmentService } from '../../src/modules/identity/application/roleAssignmentService.ts';
import type { Session } from '../../src/modules/identity/application/session.ts';
import { SessionRegistry } from '../../src/modules/identity/application/sessionRegistry.ts';
import type { PersonContact } from '../../src/modules/identity/domain/person.ts';
import { APPROVED_ROLES, ROLE_CODES, SERVICE_CODES, type RoleDefinition } from '../../src/modules/identity/domain/roles.ts';
import type { ServiceMembership, ServiceRoleAssignment } from '../../src/modules/identity/domain/service.ts';

export const TEST_ITERATIONS = 1000;

export function createIdentityContainer(extraRoles: readonly RoleDefinition[] = []) {
  const db = new InMemoryDatabase();
  const state = { now: Date.UTC(2030, 0, 1, 0, 0, 0) };
  const clock: Clock = { nowIso: () => new Date(state.now).toISOString() };
  const advance = (ms: number) => { state.now += ms; };
  let seq = 0;
  const ids: IdGenerator = { next: () => `id-${++seq}` };
  const uow = new InMemoryUnitOfWork(db);
  const audit = new InMemoryAuditRepository(db);
  const settingsRepo = new InMemoryAppSettingsRepository(db);
  const repos = createInMemoryIdentityRepositories(db);
  const hasher = new Pbkdf2PasswordHasher(TEST_ITERATIONS);
  const sessions = new SessionRegistry(clock, ids);
  const auditedDeps = { uow, audit, clock, ids };
  const deps = { ...auditedDeps, repos, hasher, settingsRepo, sessions };
  const authorizer = new Authorizer(auditedDeps, repos, sessions, [...APPROVED_ROLES, ...extraRoles]);
  const auth = new AuthService(deps);
  const bootstrap = new BootstrapService(deps);
  const persons = new PersonService(deps, authorizer);
  const roleAssignments = new RoleAssignmentService(deps, authorizer);
  const accounts = new AccountService(deps, authorizer);
  const corrections = new CorrectionService(deps, authorizer);
  const merges = new PersonMergeService(deps, authorizer);
  const callingCode = new CallingCodeService(deps, authorizer);

  /** يهيّئ المدير العام ويعيد جلسته. */
  async function bootstrapGm(extra: { callingCode?: string; phone?: string } = {}): Promise<Session> {
    await bootstrap.bootstrap({ fullName: 'مدير تجريبي', username: 'gm-one', password: 'correct-horse-1', ...extra });
    return auth.login('gm-one', 'correct-horse-1');
  }

  async function ensureService(code: string): Promise<string> {
    const existing = await repos.services.getByCode(code);
    if (existing) return existing.id;
    const id = ids.next();
    const now = clock.nowIso();
    await repos.services.add({ id, code, name: code, status: 'active', createdAt: now, updatedAt: now });
    return id;
  }

  /** ينشئ شخصًا وحسابًا وتكليفًا مباشرة عبر المستودعات (تهيئة بيانات اختبار فقط). */
  async function seedAccount(opts: { username: string; password?: string; roleCode?: string; serviceCode?: string | null; startOffsetMs?: number; status?: 'active' | 'suspended'; mustChangePassword?: boolean }): Promise<{ session: Session; personId: string; accountId: string; assignmentId: string | null }> {
    const now = clock.nowIso();
    const personId = ids.next();
    const accountId = ids.next();
    await repos.persons.add({ id: personId, fullName: `شخص ${opts.username}`, status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null });
    await repos.accounts.add({
      id: accountId, personId, username: opts.username, status: opts.status ?? 'active', failedAttempts: 0, lockedUntil: null,
      ...(opts.mustChangePassword ? { mustChangePassword: true } : {}), createdAt: now, createdBy: null, updatedAt: now, updatedBy: null,
    });
    await repos.credentials.put(await hasher.hash(opts.password ?? 'password-12345', now, accountId));
    let assignmentId: string | null = null;
    if (opts.roleCode) {
      const serviceId = opts.serviceCode ? await ensureService(opts.serviceCode) : null;
      assignmentId = ids.next();
      const a: ServiceRoleAssignment = {
        id: assignmentId, personId, serviceId, roleCode: opts.roleCode, scope: serviceId ? 'service' : 'platform',
        startAt: new Date(Date.parse(now) + (opts.startOffsetMs ?? 0)).toISOString(), endAt: null, status: 'active', createdAt: now, createdBy: null,
      };
      await repos.roleAssignments.add(a);
    }
    const session: Session = { sessionId: sessions.open(accountId), accountId, personId, username: opts.username, startedAt: now, mustChangePassword: opts.mustChangePassword === true };
    return { session, personId, accountId, assignmentId };
  }

  /** شخص بلا حساب، اختياريًا بعضوية في خدمة (ووحدة/فصل) وبوسائل اتصال، عبر المستودعات مباشرة. */
  async function seedPerson(name: string, opts: { serviceCode?: string; unitId?: string; contacts?: ContactInput[]; email?: string } = {}): Promise<{ personId: string; contactIds: string[] }> {
    const now = clock.nowIso();
    const personId = ids.next();
    await repos.persons.add({ id: personId, fullName: name, status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null, ...(opts.email ? { email: opts.email } : {}) });
    const contactIds: string[] = [];
    for (const c of opts.contacts ?? []) {
      const id = ids.next();
      const digits = c.rawValue.replace(/\D/g, '');
      const contact: PersonContact = {
        id, personId, kind: c.kind, rawValue: c.rawValue, normalizedValue: c.kind === 'email' ? c.rawValue.toLowerCase() : digits, ownerType: c.ownerType,
        isPrimary: c.isPrimary === true, needsReview: false, status: 'active', createdAt: now, createdBy: null, updatedAt: now, updatedBy: null,
      };
      await repos.contacts.add(contact);
      contactIds.push(id);
    }
    if (opts.serviceCode) await seedMembership(personId, opts.serviceCode, { ...(opts.unitId ? { unitId: opts.unitId } : {}) });
    return { personId, contactIds };
  }

  async function seedMembership(personId: string, serviceCode: string, opts: { unitId?: string; type?: string } = {}): Promise<string> {
    const serviceId = await ensureService(serviceCode);
    const now = clock.nowIso();
    const m: ServiceMembership = {
      id: ids.next(), personId, serviceId, membershipType: opts.type ?? 'served', status: 'active', startDate: now, endDate: null,
      ...(opts.unitId ? { unitId: opts.unitId } : {}), createdAt: now, updatedAt: now,
    };
    await repos.memberships.add(m);
    return m.id;
  }

  /** تكليف خادم بفصل (تكليف تشغيلي) — مصدر نطاق الخادم. */
  async function seedClassAssignment(personId: string, serviceCode: string, unitId: string): Promise<string> {
    const serviceId = await ensureService(serviceCode);
    const now = clock.nowIso();
    const id = ids.next();
    await repos.operationalAssignments.add({ id, personId, serviceId, assignmentType: 'class', targetEntityId: unitId, startAt: now, endAt: null, status: 'active', createdAt: now, createdBy: null });
    return id;
  }

  return {
    db, repos, audit, settingsRepo, clock, advance, ids, deps, sessions, authorizer, auth, bootstrap, persons, roleAssignments, accounts, corrections, merges, callingCode,
    hasher, bootstrapGm, seedAccount, seedPerson, seedMembership, seedClassAssignment, ensureService, ROLE_CODES, SERVICE_CODES,
  };
}
export type IdentityContainer = ReturnType<typeof createIdentityContainer>;
