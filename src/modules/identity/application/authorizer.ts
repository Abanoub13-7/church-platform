import type { ActorContext } from '../../../shared/application/actor.ts';
import { AuthenticationError, PasswordChangeRequiredError, PermissionError, SessionExpiredError } from '../../../shared/errors/appErrors.ts';
import { runAudited, type AuditedDeps } from '../../audit/application/auditedOperation.ts';
import type { UserAccount } from '../domain/account.ts';
import { APPROVED_ROLES, type Permission, type RoleDefinition } from '../domain/roles.ts';
import type { IdentityRepositories } from '../domain/repositories.ts';
import { isAssignmentActive, type ServiceRoleAssignment } from '../domain/service.ts';
import type { Session } from './session.ts';
import type { SessionRegistry } from './sessionRegistry.ts';

export interface PermissionScope {
  serviceId?: string | null;
}

/** تفويض فعلي: تكليف ساري + دوره + الصلاحيات المطلوبة التي يمنحها هذا الدور تحديدًا. */
export interface Grant {
  actor: ActorContext;
  role: RoleDefinition;
  assignment: ServiceRoleAssignment;
  personId: string;
  matched: Permission[];
}

export interface AuthenticateOptions {
  /** يُسمح بالمرور رغم كلمة مرور مؤقتة (لتغيير كلمة المرور نفسها فقط). */
  allowPasswordChangePending?: boolean;
}

/**
 * نقطة الصلاحيات الوحيدة في طبقة التطبيق (لا تُكتفى بإخفاء الأزرار).
 * في كل استدعاء: (1) الجلسة سارية في SessionRegistry (مهلة الخمول N3) (2) الحساب نشط ولا ينتظر تغيير كلمة المرور (N2)
 * (3) التكليفات السارية الآن (4) الدور يطابق خدمة التكليف (خدمي ← serviceId يخص خدمة بكوده؛ مركزي ← بلا serviceId)
 * (5) صلاحيات الدور المرتبط بالعملية فقط (لا اتحاد عام ولا وراثة). كل رفض يُسجَّل.
 */
export class Authorizer {
  private readonly deps: AuditedDeps;
  private readonly repos: IdentityRepositories;
  private readonly sessions: SessionRegistry;
  private readonly roles: Map<string, RoleDefinition>;

  constructor(deps: AuditedDeps, repos: IdentityRepositories, sessions: SessionRegistry, roles: readonly RoleDefinition[] = APPROVED_ROLES) {
    this.deps = deps;
    this.repos = repos;
    this.sessions = sessions;
    this.roles = new Map(roles.map((r) => [r.code, r]));
  }

  /** يتحقق من الجلسة والحساب ويحدّث النشاط. يرمي AuthenticationError/SessionExpiredError/PasswordChangeRequiredError. */
  async authenticate(session: Session | null, options: AuthenticateOptions = {}): Promise<UserAccount> {
    if (!session) throw new AuthenticationError('يجب تسجيل الدخول أولًا.');
    const state = this.sessions.check(session.sessionId, session.accountId);
    if (state === 'expired') {
      await this.recordSessionClosed(session, 'idle_timeout');
      throw new SessionExpiredError();
    }
    if (state === 'unknown') throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
    const account = await this.repos.accounts.getById(session.accountId);
    if (!account || account.status !== 'active') {
      this.sessions.end(session.sessionId);
      throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
    }
    if (account.mustChangePassword === true && !options.allowPasswordChangePending) throw new PasswordChangeRequiredError();
    return account;
  }

  /**
   * كل التفويضات السارية التي تمنح أيًّا من الصلاحيات المطلوبة. بلا scope تُعاد كل الخدمات (للقراءة المنطاقية)؛
   * مع scope تُصفّى: الدور الخدمي لا يصح إلا في serviceId المطابق، والمركزي لا يتأثر بالنطاق. لا يرمي عند الفراغ.
   */
  async grants(session: Session | null, permissions: Permission | readonly Permission[], scope?: PermissionScope): Promise<Grant[]> {
    const account = await this.authenticate(session);
    const wanted = Array.isArray(permissions) ? (permissions as readonly Permission[]) : [permissions as Permission];
    const now = this.deps.clock.nowIso();
    const assignments = (await this.repos.roleAssignments.listByPerson(account.personId))
      .filter((a) => isAssignmentActive(a, now))
      .sort((a, b) => a.startAt.localeCompare(b.startAt));
    const out: Grant[] = [];
    for (const a of assignments) {
      const role = this.roles.get(a.roleCode);
      if (!role) continue;
      const matched = wanted.filter((p) => role.permissions.includes(p));
      if (matched.length === 0) continue;
      if (!(await this.assignmentMatchesRole(a, role))) continue;
      if (scope !== undefined && role.serviceCode !== null && !(scope.serviceId != null && a.serviceId === scope.serviceId)) continue;
      out.push({
        actor: { actorId: account.id, actorLabel: account.username, actorRole: role.code, serviceId: scope?.serviceId ?? a.serviceId },
        role, assignment: a, personId: account.personId, matched,
      });
    }
    return out;
  }

  /** يفوّض عملية واحدة بنطاق محدد ويعيد التفويض كاملًا (بما فيه personId الحالي من الحساب)، أو يرفض ويسجّل الرفض. */
  async authorizeGrant(session: Session | null, permission: Permission, scope: PermissionScope = {}): Promise<Grant> {
    const found = await this.grants(session, permission, scope);
    const first = found[0];
    if (first) return first;
    await this.recordDenial(session!, [permission], scope);
    throw new PermissionError();
  }

  async authorize(session: Session | null, permission: Permission, scope: PermissionScope = {}): Promise<ActorContext> {
    return (await this.authorizeGrant(session, permission, scope)).actor;
  }

  /** للقراءة المنطاقية: يرمي PermissionError (ويسجّل) إن لم يوجد أي تفويض بأي من الصلاحيات. */
  async authorizeAny(session: Session | null, permissions: readonly Permission[]): Promise<Grant[]> {
    const found = await this.grants(session, permissions);
    if (found.length > 0) return found;
    await this.recordDenial(session!, permissions, {});
    throw new PermissionError();
  }

  private async assignmentMatchesRole(a: ServiceRoleAssignment, role: RoleDefinition): Promise<boolean> {
    if (role.serviceCode === null) return a.serviceId === null;
    if (a.serviceId === null) return false;
    const service = await this.repos.services.getById(a.serviceId);
    return service !== null && service.code === role.serviceCode;
  }

  private async recordSessionClosed(session: Session, reason: string): Promise<void> {
    try {
      await runAudited(this.deps, [], async () => ({
        result: undefined,
        audit: {
          action: 'close', entityType: 'session', entityId: session.sessionId,
          actor: { actorId: session.accountId, actorLabel: session.username, actorRole: null, serviceId: null }, reason,
        },
      }));
    } catch {
      // فشل التسجيل لا يعيد إحياء الجلسة.
    }
  }

  private async recordDenial(session: Session, permissions: readonly Permission[], scope: PermissionScope): Promise<void> {
    try {
      await runAudited(this.deps, [], async () => ({
        result: undefined,
        audit: {
          action: 'access_denied', entityType: 'permission', entityId: permissions.join('|'),
          actor: { actorId: session.accountId, actorLabel: session.username, actorRole: null, serviceId: scope.serviceId ?? null },
          after: { scope },
        },
      }));
    } catch {
      // فشل تسجيل الرفض لا يحوّله إلى سماح؛ يبقى الرفض قائمًا.
    }
  }
}
