import { ValidationError } from '../../../shared/errors/appErrors.ts';

export interface UserAccount {
  id: string;
  personId: string;
  /** المعرّف المطبَّع (أحرف صغيرة). فريد. */
  username: string;
  status: 'active' | 'suspended';
  failedAttempts: number;
  lockedUntil: string | null;
  /** N2: كلمة مرور مؤقتة يحددها المدير العام؛ يجب تغييرها عند أول دخول. غيابه = false (توافق مع v2). */
  mustChangePassword?: boolean;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

/** مخزن منفصل عن الحساب ليسهل استبعاده أو التحكم فيه عند النسخ الاحتياطي. لا نص صريح أبدًا. */
export interface AccountCredential {
  accountId: string;
  algorithm: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  hash: string;
  updatedAt: string;
}

/** معتمدة: الحد الأدنى 10 أحرف، 5 محاولات فاشلة ثم قفل 15 دقيقة. */
export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 256;
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_MINUTES = 15;

export function validatePassword(password: string): void {
  const length = [...password].length;
  if (length < MIN_PASSWORD_LENGTH) throw new ValidationError(`كلمة المرور يجب ألا تقل عن ${MIN_PASSWORD_LENGTH} أحرف.`);
  if (length > MAX_PASSWORD_LENGTH) throw new ValidationError('كلمة المرور طويلة جدًا.');
}

export function normalizeUsername(raw: string): string {
  const u = raw.trim().toLowerCase();
  if (!/^[\p{L}\p{N}._-]{3,50}$/u.test(u)) {
    throw new ValidationError('اسم المستخدم يجب أن يتكون من 3 إلى 50 حرفًا أو رقمًا أو (. _ -).');
  }
  return u;
}

export function isLocked(account: Pick<UserAccount, 'lockedUntil'>, nowIso: string): boolean {
  return account.lockedUntil !== null && Date.parse(account.lockedUntil) > Date.parse(nowIso);
}

export function remainingLockMinutes(account: Pick<UserAccount, 'lockedUntil'>, nowIso: string): number {
  if (!account.lockedUntil) return 0;
  return Math.max(0, Math.ceil((Date.parse(account.lockedUntil) - Date.parse(nowIso)) / 60000));
}

/** يسجّل محاولة فاشلة. القفل المنتهي يصفّر العدّاد قبل الاحتساب. عند الوصول للحد يُقفل 15 دقيقة ويُصفَّر العدّاد. */
export function registerFailedAttempt(account: UserAccount, nowIso: string): UserAccount {
  const expired = account.lockedUntil !== null && !isLocked(account, nowIso);
  const base = expired ? 0 : account.failedAttempts;
  const attempts = base + 1;
  if (attempts >= MAX_FAILED_ATTEMPTS) {
    const until = new Date(Date.parse(nowIso) + LOCKOUT_MINUTES * 60000).toISOString();
    return { ...account, failedAttempts: 0, lockedUntil: until, updatedAt: nowIso };
  }
  return { ...account, failedAttempts: attempts, lockedUntil: expired ? null : account.lockedUntil, updatedAt: nowIso };
}

export function clearFailures(account: UserAccount, nowIso: string): UserAccount {
  return { ...account, failedAttempts: 0, lockedUntil: null, updatedAt: nowIso };
}
