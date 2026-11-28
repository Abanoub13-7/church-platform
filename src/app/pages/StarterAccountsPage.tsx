import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { CredentialRow } from '../../modules/onboarding/application/onboardingService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { EmptyState, ErrorBox, Field, inputClass } from './formParts.tsx';

const STAFF: { code: string; label: string; hint: string }[] = [
  { code: ROLE_CODES.SUNDAY_SCHOOL_SECRETARY, label: 'أمين مدارس الأحد', hint: 'اسم واحد أو أكثر، سطر لكل شخص.' },
  { code: ROLE_CODES.DEACONS_SCHOOL_MANAGER, label: 'مدير مدرسة الشمامسة', hint: '' },
  { code: ROLE_CODES.DEACONS_SCHOOL_DEPUTY, label: 'نائب مدير مدرسة الشمامسة', hint: '' },
];

/** صفحة المدير العام: يكتب أسماء المسؤولين فتُنشأ حساباتهم، وينفّذ كل طلبات حسابات الخدام. ورقة الحسابات تظهر مرة واحدة. */
export function StarterAccountsPage() {
  const { onboarding, accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const isGm = ctx?.profile.roles.some((r) => r.roleCode === ROLE_CODES.CHURCH_GENERAL_MANAGER) ?? false;
  const [names, setNames] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(0);
  const [sheet, setSheet] = useState<CredentialRow[] | null>(null);
  const [failed, setFailed] = useState<{ personName: string; message: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadPending = useCallback(async () => {
    if (!session || !isGm) return;
    try { setPending((await accounts.listRequests(session, { status: 'pending' })).length); } catch (e) { setError(reportError(e)); }
  }, [session, isGm, accounts, reportError]);
  useEffect(() => { void loadPending(); }, [loadPending]);

  if (!ctx || !session) return null;
  if (!isGm) return <section><h2 className="mb-3 text-lg font-bold">الحسابات</h2><EmptyState title="هذه الصفحة للمدير العام." /></section>;

  async function run(work: () => Promise<{ sheet: CredentialRow[]; failed: { personName: string; message: string }[] }>) {
    setBusy(true); setError(null);
    try {
      const r = await work();
      setSheet((cur) => [...(cur ?? []), ...r.sheet]);
      setFailed(r.failed);
      await loadPending();
    } catch (e) { setError(reportError(e)); } finally { setBusy(false); }
  }

  const staff = STAFF.flatMap((s) => (names[s.code] ?? '').split(/\r?\n/).map((n) => n.trim()).filter(Boolean).map((name) => ({ name, roleCode: s.code })));

  return (
    <section>
      <h2 className="mb-1 text-lg font-bold">الحسابات</h2>
      <p className="mb-3 text-sm opacity-80">تُنشأ الحسابات تلقائيًا بكلمة مرور عشوائية مؤقتة. كل شخص يغيّرها عند أول دخول.</p>
      <ErrorBox message={error} />

      <div className="mb-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">1. حسابات المسؤولين</h3>
        {STAFF.map((s) => (
          <Field key={s.code} label={s.label} hint={s.hint}>
            <textarea className={inputClass} rows={2} value={names[s.code] ?? ''} onChange={(e) => setNames({ ...names, [s.code]: e.target.value })} />
          </Field>
        ))}
        <button type="button" disabled={busy || staff.length === 0} className="rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => void run(async () => { const r = await onboarding.createStaff(session, staff); if (r.failed.length === 0) setNames({}); return r; })}>
          {busy ? 'جارٍ الإنشاء…' : `إنشاء ${staff.length || ''} حساب`}
        </button>
      </div>

      <div className="mb-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">2. حسابات الخدام</h3>
        {pending === 0 ? <p className="text-sm opacity-80">لا توجد طلبات حسابات معلّقة. أمين مدارس الأحد يضيف الخدام من «إضافة قائمة بالجملة» فتظهر هنا.</p> : <p className="mb-2 text-sm" role="status">يوجد {pending} طلب حساب منتظر التنفيذ.</p>}
        <button type="button" disabled={busy || pending === 0} className="rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => void run(() => onboarding.executeAllRequests(session))}>نفّذ كل الطلبات</button>
      </div>

      {failed.length > 0 ? (
        <div role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 p-3 text-sm">
          <p className="font-bold">لم تُنشأ هذه الحسابات:</p>
          <ul>{failed.map((f, i) => <li key={i}>{f.personName}: {f.message}</li>)}</ul>
        </div>
      ) : null}

      {sheet && sheet.length > 0 ? (
        <div className="print-area rounded-md border p-4" style={{ borderColor: 'var(--line)' }} data-testid="credential-sheet">
          <h3 className="mb-1 font-bold">ورقة الحسابات الجديدة</h3>
          <p className="mb-3 text-sm" role="status">كلمات المرور تظهر هنا مرة واحدة فقط ولا تُحفظ في أي مكان. اطبع الورقة أو صوّرها الآن، وسلّم كل شخص بياناته بيده. التغيير إجباري عند أول دخول.</p>
          <table className="w-full text-sm">
            <thead><tr><th>الاسم</th><th>الدور</th><th>اسم المستخدم</th><th>كلمة المرور المؤقتة</th></tr></thead>
            <tbody>{sheet.map((r) => <tr key={r.username}><td>{r.personName}</td><td>{r.roleLabel}</td><td dir="ltr" className="font-mono">{r.username}</td><td dir="ltr" className="font-mono">{r.password}</td></tr>)}</tbody>
          </table>
          <button type="button" className="mt-3 rounded-md border px-4 py-2" onClick={() => window.print()}>طباعة الورقة</button>
          <button type="button" className="ms-2 mt-3 rounded-md border px-4 py-2" onClick={() => setSheet(null)}>تم التسليم، إخفاء الورقة</button>
        </div>
      ) : null}
      <p className="mt-4 text-sm opacity-80">نسيت شخص كلمة مروره؟ من <Link to="/assignments">التكليفات</Link> تقدر تعيّن له كلمة جديدة.</p>
    </section>
  );
}
