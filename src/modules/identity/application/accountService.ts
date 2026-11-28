import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { AuditEventInput } from '../../audit/domain/auditEvent.ts';
import type { AccountRequest, AccountRequestStatus } from '../domain/accountRequest.ts';
import { clearFailures, normalizeUsername, validatePassword, type UserAccount } from '../domain/account.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import { APPROVED_ROLES, REQUESTABLE_SERVANT_ROLES } from '../domain/roles.ts';
import { isAssignmentActive, isMembershipActive, type ServiceMembership, type ServiceRoleAssignment } from '../domain/service.ts';
import type { Authorizer } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import { PersonScopeResolver, scopeHas } from './personScopeResolver.ts';
import type { Session } from './session.ts';

export interface AccountRequestView extends AccountRequest {
  personName: string;
  roleLabel: string;
}

const REQUEST_STORES = [IDENTITY_STORES.accountRequests];
const EXECUTE_STORES = [
  IDENTITY_STORES.accountRequests, IDENTITY_STORES.accounts, IDENTITY_STORES.credentials, IDENTITY_STORES.memberships,
  IDENTITY_STORES.roleAssignments, IDENTITY_STORES.persons, IDENTITY_STORES.services,
];

/** يمنع كلمات المرور من الظهور في أي رسالة خطأ أو سجل: لا نمررها لأي ValidationError ولا audit. */
export class AccountService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  private readonly resolver: PersonScopeResolver;

  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
    this.resolver = new PersonScopeResolver(deps);
  }

  /**
   * المدير العام ينشئ حسابًا لشخص (للأدوار المركزية/الإدارية). كلمة المرور مؤقتة ويجب تغييرها عند أول دخول (N2).
   * حسابات الخدام تُنشأ بطلب من أمين الخدمة عبر submitRequest/executeRequest فقط.
   */
  async createAccount(session: Session | null, input: { personId: string; username: string; temporaryPassword: string }): Promise<UserAccount> {
    const actor = await this.auth.authorize(session, 'account.manage');
    const { repos, clock, ids, hasher } = this.deps;
    const username = normalizeUsername(input.username);
    validatePassword(input.temporaryPassword);
    const accountId = ids.next();
    const now = clock.nowIso();
    const credential = await hasher.hash(input.temporaryPassword, now, accountId);
    return runAudited(this.deps, [IDENTITY_STORES.persons, IDENTITY_STORES.accounts, IDENTITY_STORES.credentials], async () => {
      const person = await repos.persons.getById(input.personId);
      if (!person) throw new NotFoundError('الشخص غير موجود.');
      if (person.status !== 'active') throw new ValidationError('لا يمكن إنشاء حساب لشخص غير نشط.');
      if ((await repos.accounts.getByPersonId(person.id)).length > 0) throw new ConflictError('لهذا الشخص حساب بالفعل.');
      const account = this.newAccount(accountId, person.id, username, now, actor.actorId);
      await repos.accounts.add(account);
      await repos.credentials.put(credential);
      return { result: account, audit: { action: 'create', entityType: 'userAccount', entityId: accountId, actor, after: account } };
    });
  }

  /** المدير العام يعرض الحسابات (بلا بيانات اعتماد) لاختيار حساب لإعادة التعيين. */
  async listAccounts(session: Session | null): Promise<{ id: string; username: string; personName: string; status: UserAccount['status']; mustChangePassword: boolean }[]> {
    await this.auth.authorize(session, 'account.manage');
    const out = [];
    for (const a of await this.deps.repos.accounts.list()) {
      const person = await this.deps.repos.persons.getById(a.personId);
      out.push({ id: a.id, username: a.username, personName: person?.fullName ?? '—', status: a.status, mustChangePassword: a.mustChangePassword === true });
    }
    return out.sort((x, y) => x.username.localeCompare(y.username));
  }

  /** أمين الخدمة يطلب حساب خادم لشخص ضمن نطاقه (عضوية في خدمته). السبب إلزامي. */
  async submitRequest(session: Session | null, input: { personId: string; roleCode?: string; reason: string; serviceId?: string }): Promise<AccountRequest> {
    const grants = await this.auth.authorizeAny(session, ['account.servantRequest.submit']);
    const { repos, clock, ids } = this.deps;
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 3) throw new ValidationError('سبب الطلب إلزامي.');
    const serviceIds = [...new Set(grants.map((g) => g.assignment.serviceId))];
    const serviceId = input.serviceId ?? (serviceIds.length === 1 ? serviceIds[0] : undefined);
    const grant = grants.find((g) => g.assignment.serviceId === serviceId);
    if (!serviceId || !grant) {
      if (input.serviceId) throw new PermissionError();
      throw new ValidationError('حدّد الخدمة.');
    }
    const service = await repos.services.getById(serviceId);
    if (!service) throw new NotFoundError('الخدمة غير موجودة.');
    const roleCode = input.roleCode ?? REQUESTABLE_SERVANT_ROLES[service.code];
    if (!roleCode || REQUESTABLE_SERVANT_ROLES[service.code] !== roleCode) throw new ValidationError('هذا الدور لا يُطلب له حساب من أمين هذه الخدمة.');
    const scope = await this.resolver.resolve([grant], ['account.servantRequest.submit']);
    if (!scopeHas(scope, input.personId)) throw new NotFoundError('الشخص غير موجود.');
    const now = clock.nowIso();
    return runAudited(this.deps, [...REQUEST_STORES, IDENTITY_STORES.persons, IDENTITY_STORES.roleAssignments], async () => {
      const person = await repos.persons.getById(input.personId);
      if (!person || person.status !== 'active') throw new ValidationError('الشخص غير نشط أو غير موجود.');
      const existingAssign = (await repos.roleAssignments.listByPerson(person.id)).find((a) => a.roleCode === roleCode && a.serviceId === serviceId && isAssignmentActive(a, now));
      if (existingAssign) throw new ConflictError('الشخص مكلَّف بهذا الدور في هذه الخدمة بالفعل.');
      const pending = (await repos.accountRequests.list({ personId: person.id, status: 'pending' })).find((r) => r.roleCode === roleCode && r.serviceId === serviceId);
      if (pending) throw new ConflictError('يوجد طلب معلّق لهذا الشخص وهذا الدور.');
      const request: AccountRequest = {
        id: ids.next(), personId: person.id, serviceId, roleCode, reason, status: 'pending',
        requestedBy: grant.actor.actorId!, requestedByPersonId: grant.personId, requestedAt: now, createdAt: now, updatedAt: now,
      };
      await repos.accountRequests.add(request);
      return { result: request, audit: { action: 'create', entityType: 'accountRequest', entityId: request.id, actor: { ...grant.actor, serviceId }, after: request } };
    });
  }

  /**
   * أشخاص يجوز لمقدّم الطلب اختيارهم (عضوية سارية في خدمته): الاسم فقط، بلا بيانات اتصال.
   * يتيح لمدير الشمامسة تقديم الطلب دون منحه `person.view`.
   */
  async listRequestCandidates(session: Session | null): Promise<{ id: string; fullName: string }[]> {
    const grants = await this.auth.authorizeAny(session, ['account.servantRequest.submit']);
    const scope = await this.resolver.resolve(grants, ['account.servantRequest.submit']);
    if (scope.kind === 'all') return [];
    const out: { id: string; fullName: string }[] = [];
    for (const id of scope.ids) {
      const p = await this.deps.repos.persons.getById(id);
      if (p && p.status === 'active') out.push({ id: p.id, fullName: p.fullName });
    }
    return out.sort((a, b) => a.fullName.localeCompare(b.fullName, 'ar'));
  }

  /** المدير العام يرى كل الطلبات؛ أمين الخدمة طلبات خدمته فقط. */
  async listRequests(session: Session | null, criteria: { status?: AccountRequestStatus } = {}): Promise<AccountRequestView[]> {
    const grants = await this.auth.authorizeAny(session, ['account.manage', 'account.servantRequest.submit']);
    const { repos } = this.deps;
    const central = grants.some((g) => g.role.serviceCode === null && g.matched.includes('account.manage'));
    const serviceIds = new Set(grants.filter((g) => g.assignment.serviceId !== null).map((g) => g.assignment.serviceId!));
    const rows = (await repos.accountRequests.list(criteria.status ? { status: criteria.status } : {}))
      .filter((r) => central || serviceIds.has(r.serviceId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const labels = new Map(APPROVED_ROLES.map((r) => [r.code, r.label]));
    const out: AccountRequestView[] = [];
    for (const r of rows) {
      const person = await repos.persons.getById(r.personId);
      out.push({ ...r, personName: person?.fullName ?? '—', roleLabel: labels.get(r.roleCode) ?? r.roleCode });
    }
    return out;
  }

  /**
   * المدير العام ينفّذ الطلب: ينشئ الحساب بكلمة مرور مؤقتة يحددها (يجب تغييرها عند أول دخول) ويضيف العضوية والتكليف.
   * إن كان للشخص حساب نشط أصلًا يُضاف التكليف فقط ولا تُقبل بيانات دخول. لا يُنفّذ طلبًا قدّمه هو (فصل المسؤوليات).
   */
  async executeRequest(session: Session | null, requestId: string, credentials: { username?: string; temporaryPassword?: string } = {}): Promise<AccountRequest> {
    const grant = await this.auth.authorizeGrant(session, 'account.manage');
    const { repos, clock, ids, hasher } = this.deps;
    const pre = await repos.accountRequests.getById(requestId);
    if (!pre) throw new NotFoundError('الطلب غير موجود.');
    if (pre.status !== 'pending') throw new ConflictError('الطلب ليس معلّقًا.');
    if (pre.requestedByPersonId === grant.personId || pre.requestedBy === grant.actor.actorId) {
      throw new PermissionError('لا يجوز تنفيذ طلب قدّمته بنفسك (فصل المسؤوليات).');
    }
    const existingAccounts = await repos.accounts.getByPersonId(pre.personId);
    const activeAccount = existingAccounts.find((a) => a.status === 'active');
    let username: string | null = null;
    let newAccountId: string | null = null;
    let credential = null as Awaited<ReturnType<typeof hasher.hash>> | null;
    if (existingAccounts.length > 0 && !activeAccount) throw new ConflictError('حساب هذا الشخص موقوف؛ لا يُنشأ له حساب جديد.');
    if (activeAccount) {
      if (credentials.username !== undefined || credentials.temporaryPassword !== undefined) throw new ValidationError('للشخص حساب قائم؛ لا تُقبل بيانات دخول جديدة.');
    } else {
      if (!credentials.username || !credentials.temporaryPassword) throw new ValidationError('اسم المستخدم وكلمة المرور المؤقتة مطلوبان.');
      username = normalizeUsername(credentials.username);
      validatePassword(credentials.temporaryPassword);
      newAccountId = ids.next();
      credential = await hasher.hash(credentials.temporaryPassword, clock.nowIso(), newAccountId);
    }
    const role = APPROVED_ROLES.find((r) => r.code === pre.roleCode);
    return runAudited(this.deps, EXECUTE_STORES, async () => {
      const request = await repos.accountRequests.getById(requestId);
      if (!request || request.status !== 'pending') throw new ConflictError('الطلب ليس معلّقًا.');
      const person = await repos.persons.getById(request.personId);
      if (!person || person.status !== 'active') throw new ValidationError('الشخص غير نشط أو غير موجود.');
      const service = await repos.services.getById(request.serviceId);
      if (!service || service.status !== 'active' || !role || role.serviceCode !== service.code) throw new ValidationError('الخدمة أو الدور غير صالح للتنفيذ.');
      const now = clock.nowIso();
      const actor = { ...grant.actor, serviceId: service.id };
      const audit: AuditEventInput[] = [];
      let accountId = activeAccount?.id ?? '';
      if (newAccountId && username && credential) {
        const account = this.newAccount(newAccountId, person.id, username, now, grant.actor.actorId);
        await repos.accounts.add(account);
        await repos.credentials.put(credential);
        accountId = newAccountId;
        audit.push({ action: 'create', entityType: 'userAccount', entityId: newAccountId, actor, after: account });
      }
      const memberships = await repos.memberships.listByPerson(person.id);
      if (!memberships.some((m) => m.serviceId === service.id && isMembershipActive(m, now))) {
        const membership: ServiceMembership = {
          id: ids.next(), personId: person.id, serviceId: service.id, membershipType: 'servant', status: 'active',
          startDate: now, endDate: null, createdAt: now, updatedAt: now,
        };
        await repos.memberships.add(membership);
        audit.push({ action: 'create', entityType: 'serviceMembership', entityId: membership.id, actor, after: membership });
      }
      const dup = (await repos.roleAssignments.listByPerson(person.id)).find((a) => a.roleCode === request.roleCode && a.serviceId === service.id && isAssignmentActive(a, now));
      if (dup) throw new ConflictError('الشخص مكلَّف بهذا الدور في هذه الخدمة بالفعل.');
      const assignment: ServiceRoleAssignment = {
        id: ids.next(), personId: person.id, serviceId: service.id, roleCode: request.roleCode, scope: 'service',
        startAt: now, endAt: null, status: 'active', reason: `طلب حساب ${request.id}`, createdAt: now, createdBy: grant.actor.actorId,
      };
      await repos.roleAssignments.add(assignment);
      audit.push({ action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: assignment.id, actor, after: assignment });
      const executed: AccountRequest = { ...request, status: 'executed', decidedBy: grant.actor.actorId!, decidedAt: now, createdAccountId: accountId, updatedAt: now };
      await repos.accountRequests.update(executed);
      audit.push({ action: 'approve', entityType: 'accountRequest', entityId: request.id, actor, before: request, after: executed });
      return { result: executed, audit };
    });
  }

  async rejectRequest(session: Session | null, requestId: string, reason: string): Promise<AccountRequest> {
    const grant = await this.auth.authorizeGrant(session, 'account.manage');
    const { repos, clock } = this.deps;
    const text = reason?.trim() ?? '';
    if (text.length < 3) throw new ValidationError('سبب الرفض إلزامي.');
    return runAudited(this.deps, REQUEST_STORES, async () => {
      const request = await repos.accountRequests.getById(requestId);
      if (!request) throw new NotFoundError('الطلب غير موجود.');
      if (request.status !== 'pending') throw new ConflictError('الطلب ليس معلّقًا.');
      const now = clock.nowIso();
      const rejected: AccountRequest = { ...request, status: 'rejected', decidedBy: grant.actor.actorId!, decidedAt: now, decisionReason: text, updatedAt: now };
      await repos.accountRequests.update(rejected);
      return { result: rejected, audit: { action: 'reject', entityType: 'accountRequest', entityId: request.id, actor: { ...grant.actor, serviceId: request.serviceId }, before: request, after: rejected, reason: text } };
    });
  }

  /** إعادة تعيين كلمة المرور من صلاحية المدير العام: كلمة مؤقتة جديدة + إلزام التغيير + فك القفل + إنهاء جلسات الحساب. */
  async resetPassword(session: Session | null, accountId: string, temporaryPassword: string): Promise<void> {
    const grant = await this.auth.authorizeGrant(session, 'account.manage');
    const { repos, clock, hasher, sessions } = this.deps;
    validatePassword(temporaryPassword);
    const target = await repos.accounts.getById(accountId);
    if (!target) throw new NotFoundError('الحساب غير موجود.');
    if (target.id === grant.actor.actorId) throw new PermissionError('لتغيير كلمة مرورك استخدم «تغيير كلمة المرور».');
    const now = clock.nowIso();
    const credential = await hasher.hash(temporaryPassword, now, target.id);
    await runAudited(this.deps, [IDENTITY_STORES.accounts, IDENTITY_STORES.credentials], async () => {
      const fresh = (await repos.accounts.getById(accountId)) ?? target;
      const updated: UserAccount = { ...clearFailures(fresh, now), mustChangePassword: true, updatedBy: grant.actor.actorId };
      await repos.credentials.put(credential);
      await repos.accounts.update(updated);
      return { result: undefined, audit: { action: 'update', entityType: 'accountCredential', entityId: accountId, actor: grant.actor, after: { passwordReset: true, mustChangePassword: true } } };
    });
    sessions.revokeAccount(accountId);
  }

  private newAccount(id: string, personId: string, username: string, now: string, createdBy: string | null): UserAccount {
    return {
      id, personId, username, status: 'active', failedAttempts: 0, lockedUntil: null, mustChangePassword: true,
      createdAt: now, createdBy, updatedAt: now, updatedBy: createdBy,
    };
  }
}
