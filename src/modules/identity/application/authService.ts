import { AuthenticationError, NotFoundError, SessionExpiredError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import {
  clearFailures, isLocked, normalizeUsername, registerFailedAttempt, validatePassword, type AccountCredential, type UserAccount,
} from '../domain/account.ts';
import { APPROVED_ROLES } from '../domain/roles.ts';
import { isAssignmentActive } from '../domain/service.ts';
import type { IdentityDeps } from './identityDeps.ts';
import type { Session } from './session.ts';

export interface SessionProfile {
  username: string;
  fullName: string;
  mustChangePassword: boolean;
  roles: { assignmentId: string; roleCode: string; label: string; serviceId: string | null }[];
}

/**
 * رسالة موحدة لكل إخفاقات الدخول (اسم غير موجود، كلمة خاطئة، قفل): لا تكشف وجود الحساب.
 * السبب الحقيقي يُسجَّل في سجل التدقيق فقط.
 */
export const LOGIN_FAILURE_MESSAGE = 'تعذّر تسجيل الدخول: تحقق من اسم المستخدم وكلمة المرور، وقد يكون الحساب مقفلًا مؤقتًا بعد محاولات فاشلة. حاول لاحقًا.';
const CURRENT_PASSWORD_WRONG = 'كلمة المرور الحالية غير صحيحة.';

export class AuthService {
  private readonly deps: IdentityDeps;
  private dummyCredential: Promise<AccountCredential> | null = null;
  constructor(deps: IdentityDeps) {
    this.deps = deps;
  }

  async login(usernameInput: string, password: string): Promise<Session> {
    const { repos, clock, hasher, sessions } = this.deps;
    let username: string;
    try {
      username = normalizeUsername(usernameInput);
    } catch {
      await this.burn(password);
      await this.recordFailure(null, usernameInput, 'invalid_username');
      throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    }
    const account = await repos.accounts.getByUsername(username);
    if (!account) {
      await this.burn(password);
      await this.recordFailure(null, username, 'unknown_username');
      throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    }
    const now = clock.nowIso();
    if (isLocked(account, now)) {
      await this.burn(password);
      await this.recordFailure(account, username, 'locked', false);
      throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    }
    const credential = await repos.credentials.get(account.id);
    const valid = credential ? await hasher.verify(password, credential) : false;
    if (!valid) {
      await this.recordFailure(account, account.username, 'wrong_password');
      throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    }
    if (account.status !== 'active') {
      await this.recordFailure(account, username, 'account_suspended', false);
      throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    }
    if (account.failedAttempts > 0 || account.lockedUntil !== null) {
      await runAudited(this.deps, ['userAccounts'], async () => {
        const fresh = (await repos.accounts.getById(account.id)) ?? account;
        await repos.accounts.update(clearFailures(fresh, clock.nowIso()));
        return { result: undefined, audit: null };
      });
    }
    const sessionId = sessions.open(account.id);
    return { sessionId, accountId: account.id, personId: account.personId, username: account.username, startedAt: now, mustChangePassword: account.mustChangePassword === true };
  }

  /** إنهاء الجلسة فعليًا في السجل (لا يكفي تغيير حالة الواجهة). */
  async logout(session: Session | null): Promise<void> {
    if (!session) return;
    this.deps.sessions.end(session.sessionId);
    try {
      await runAudited(this.deps, [], async () => ({
        result: undefined,
        audit: { action: 'close', entityType: 'session', entityId: session.sessionId, actor: { actorId: session.accountId, actorLabel: session.username, actorRole: null, serviceId: null }, reason: 'logout' },
      }));
    } catch {
      // فشل التدقيق لا يعيد الجلسة.
    }
  }

  /** تحديث آخر نشاط (مثلًا من حركة المستخدم). الجلسة المنتهية لا تُحيا: يُرمى SessionExpiredError. */
  touch(session: Session): void {
    const state = this.deps.sessions.check(session.sessionId, session.accountId);
    if (state === 'expired') throw new SessionExpiredError();
    if (state === 'unknown') throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
  }

  /** فحص دون تحديث النشاط (للمؤقت في الواجهة). */
  isSessionActive(session: Session): boolean {
    return this.deps.sessions.peek(session.sessionId, session.accountId) === 'active';
  }

  /** بيانات الجلسة الحالية للعرض (حسابه هو؛ لا صلاحية إضافية مطلوبة، ويُسمح بها أثناء كلمة مرور مؤقتة). */
  async getProfile(session: Session): Promise<SessionProfile> {
    this.touch(session);
    const { repos, clock } = this.deps;
    const account = await repos.accounts.getById(session.accountId);
    if (!account || account.status !== 'active') throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
    const person = await repos.persons.getById(account.personId);
    if (!person) throw new NotFoundError('بيانات صاحب الحساب غير موجودة.');
    const now = clock.nowIso();
    const labels = new Map(APPROVED_ROLES.map((r) => [r.code, r.label]));
    const roles = (await repos.roleAssignments.listByPerson(account.personId))
      .filter((a) => isAssignmentActive(a, now))
      .map((a) => ({ assignmentId: a.id, roleCode: a.roleCode, label: labels.get(a.roleCode) ?? a.roleCode, serviceId: a.serviceId }));
    return { username: account.username, fullName: person.fullName, mustChangePassword: account.mustChangePassword === true, roles };
  }

  /** تغيير كلمة مرور الحساب نفسه (ويُنهي إلزام التغيير المؤقت). الخطأ في الحالية يُحتسب محاولة فاشلة. */
  async changeOwnPassword(session: Session, currentPassword: string, newPassword: string): Promise<void> {
    this.touch(session);
    const { repos, clock, hasher } = this.deps;
    const account = await repos.accounts.getById(session.accountId);
    if (!account || account.status !== 'active') throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
    const now = clock.nowIso();
    if (isLocked(account, now)) throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    const credential = await repos.credentials.get(account.id);
    const valid = credential ? await hasher.verify(currentPassword, credential) : false;
    if (!valid) {
      await this.recordFailure(account, account.username, 'wrong_current_password');
      throw new AuthenticationError(CURRENT_PASSWORD_WRONG);
    }
    validatePassword(newPassword);
    if (newPassword === currentPassword) throw new ValidationError('كلمة المرور الجديدة يجب أن تختلف عن الحالية.');
    const next = await hasher.hash(newPassword, now, account.id);
    await runAudited(this.deps, ['accountCredentials', 'userAccounts'], async () => {
      await repos.credentials.put(next);
      const fresh = (await repos.accounts.getById(account.id)) ?? account;
      const updated: UserAccount = { ...clearFailures(fresh, now), mustChangePassword: false, updatedBy: account.id };
      await repos.accounts.update(updated);
      return {
        result: undefined,
        audit: {
          action: 'update', entityType: 'accountCredential', entityId: account.id,
          actor: { actorId: account.id, actorLabel: account.username, actorRole: null, serviceId: null },
          after: { passwordChanged: true, temporaryPasswordCleared: account.mustChangePassword === true },
        },
      };
    });
  }

  /**
   * إعادة التحقق من كلمة مرور الحساب الحالي قبل عملية حساسة (مثل اعتماد الاستعادة). يستخدم آلية التحقق والقفل نفسها:
   * الخطأ يُحتسب محاولة فاشلة (5 ثم قفل 15 دقيقة) ويُسجَّل في التدقيق دون كلمة المرور.
   */
  async verifyCurrentPassword(session: Session, password: string): Promise<void> {
    this.touch(session);
    const { repos, clock, hasher } = this.deps;
    const account = await repos.accounts.getById(session.accountId);
    if (!account || account.status !== 'active') throw new AuthenticationError('الجلسة غير صالحة. سجّل الدخول من جديد.');
    if (isLocked(account, clock.nowIso())) throw new AuthenticationError(LOGIN_FAILURE_MESSAGE);
    const credential = await repos.credentials.get(account.id);
    const valid = credential ? await hasher.verify(password, credential) : false;
    if (!valid) {
      await this.recordFailure(account, account.username, 'wrong_password_reauth');
      throw new AuthenticationError(CURRENT_PASSWORD_WRONG);
    }
  }

  /** تجزئة وهمية لمساواة زمن الرد عند اسم غير موجود/مقفل فلا يُستنتج وجود الحساب من الزمن. */
  private async burn(password: string): Promise<void> {
    const { hasher, clock, ids } = this.deps;
    this.dummyCredential ??= hasher.hash(ids.next(), clock.nowIso(), 'dummy');
    await hasher.verify(password, await this.dummyCredential);
  }

  /** يسجّل محاولة فاشلة في التدقيق (ويحدّث العدّاد عند count=true) ذريًا. لا يخزّن كلمة المرور. */
  private async recordFailure(account: UserAccount | null, attemptedUsername: string, reason: string, count = true): Promise<UserAccount | null> {
    const { repos, clock } = this.deps;
    const label = attemptedUsername.trim().slice(0, 100) || 'unknown';
    return runAudited<UserAccount | null>(this.deps, ['userAccounts'], async () => {
      let updated: UserAccount | null = null;
      if (account && count) {
        const fresh = await repos.accounts.getById(account.id);
        if (fresh) {
          updated = registerFailedAttempt(fresh, clock.nowIso());
          await repos.accounts.update(updated);
        }
      }
      return {
        result: updated,
        audit: {
          action: 'login_failed', entityType: 'userAccount', entityId: account?.id ?? 'unknown',
          actor: { actorId: account?.id ?? null, actorLabel: label, actorRole: null, serviceId: null },
          after: { reason, attemptedUsername: label, failedAttempts: updated?.failedAttempts ?? account?.failedAttempts ?? 0, lockedUntil: updated?.lockedUntil ?? account?.lockedUntil ?? null },
        },
      };
    });
  }
}
