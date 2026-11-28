import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BootstrapInput } from '../modules/identity/application/bootstrapService.ts';
import type { SessionProfile } from '../modules/identity/application/authService.ts';
import type { Session } from '../modules/identity/application/session.ts';
import { AuthenticationError, SessionExpiredError, toUserMessage } from '../shared/errors/appErrors.ts';
import { useServices } from './AppProviders.tsx';

type AuthState =
  | { phase: 'checking' }
  | { phase: 'bootstrap' }
  | { phase: 'login'; notice?: string }
  | { phase: 'authenticated'; session: Session; profile: SessionProfile }
  | { phase: 'failed'; message: string };

interface AuthApi {
  state: AuthState;
  login(username: string, password: string): Promise<void>;
  bootstrap(input: BootstrapInput): Promise<void>;
  logout(): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  /** يحوّل الخطأ لرسالة للمستخدم، وينهي الجلسة إن كان سببه انتهاء الجلسة/عدم صلاحيتها. */
  reportError(error: unknown): string;
}

const AuthContext = createContext<AuthApi | null>(null);

export function useAuth(): AuthApi {
  const a = useContext(AuthContext);
  if (!a) throw new Error('useAuth خارج AuthProvider');
  return a;
}

/** للصفحات بعد الدخول: الجلسة والملف التعريفي (أو null خارج حالة الدخول). */
export function useSession(): { session: Session; profile: SessionProfile } | null {
  const { state } = useAuth();
  return state.phase === 'authenticated' ? { session: state.session, profile: state.profile } : null;
}

const CHECK_INTERVAL_MS = 15_000;
const TOUCH_THROTTLE_MS = 10_000;
const EXPIRED_NOTICE = 'انتهت الجلسة بسبب عدم النشاط لمدة 30 دقيقة. سجّل الدخول من جديد.';

/**
 * الجلسة في الذاكرة فقط (إعادة تحميل الصفحة تتطلب دخولًا جديدًا). مهلة الخمول 30 دقيقة (N3):
 * المرجع الفعلي هو SessionRegistry داخل طبقة التطبيق (Authorizer يتحقق منها في كل عملية)؛
 * هذا المكوّن يعرض الانتهاء فقط ويرسل نبضة نشاط عند تفاعل المستخدم، ولا يملك سلطة تمديد جلسة منتهية.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const { auth, bootstrap } = useServices();
  const [state, setState] = useState<AuthState>({ phase: 'checking' });
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    let cancelled = false;
    bootstrap
      .isBootstrapNeeded()
      .then((needed) => { if (!cancelled) setState({ phase: needed ? 'bootstrap' : 'login' }); })
      .catch((e: unknown) => { if (!cancelled) setState({ phase: 'failed', message: toUserMessage(e) }); });
    return () => { cancelled = true; };
  }, [bootstrap]);

  const expire = useCallback((notice: string) => {
    const s = stateRef.current;
    if (s.phase === 'authenticated') void auth.logout(s.session);
    setState({ phase: 'login', notice });
  }, [auth]);

  const session = state.phase === 'authenticated' ? state.session : null;
  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => {
      if (!auth.isSessionActive(session)) expire(EXPIRED_NOTICE);
    }, CHECK_INTERVAL_MS);
    let last = 0;
    const onActivity = () => {
      const now = Date.now();
      if (now - last < TOUCH_THROTTLE_MS) return;
      last = now;
      try { auth.touch(session); } catch { expire(EXPIRED_NOTICE); }
    };
    const events = ['pointerdown', 'keydown'] as const;
    for (const ev of events) window.addEventListener(ev, onActivity);
    return () => {
      window.clearInterval(timer);
      for (const ev of events) window.removeEventListener(ev, onActivity);
    };
  }, [auth, session, expire]);

  const login = useCallback(async (username: string, password: string) => {
    const s = await auth.login(username, password);
    const profile = await auth.getProfile(s);
    setState({ phase: 'authenticated', session: s, profile });
  }, [auth]);

  const doBootstrap = useCallback(async (input: BootstrapInput) => {
    await bootstrap.bootstrap(input);
    await login(input.username, input.password);
  }, [bootstrap, login]);

  const logout = useCallback(async () => {
    const s = stateRef.current;
    if (s.phase === 'authenticated') await auth.logout(s.session);
    setState({ phase: 'login' });
  }, [auth]);

  const changePassword = useCallback(async (current: string, next: string) => {
    const s = stateRef.current;
    if (s.phase !== 'authenticated') throw new AuthenticationError('يجب تسجيل الدخول أولًا.');
    await auth.changeOwnPassword(s.session, current, next);
    const profile = await auth.getProfile(s.session);
    setState({ phase: 'authenticated', session: { ...s.session, mustChangePassword: false }, profile });
  }, [auth]);

  const reportError = useCallback((error: unknown) => {
    const s = stateRef.current;
    if (error instanceof SessionExpiredError) expire(EXPIRED_NOTICE);
    else if (error instanceof AuthenticationError && s.phase === 'authenticated' && !auth.isSessionActive(s.session)) expire(toUserMessage(error));
    return toUserMessage(error);
  }, [auth, expire]);

  const api = useMemo<AuthApi>(() => ({ state, login, bootstrap: doBootstrap, logout, changePassword, reportError }), [state, login, doBootstrap, logout, changePassword, reportError]);
  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}
