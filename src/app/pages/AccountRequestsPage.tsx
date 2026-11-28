import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { AccountRequestView } from '../../modules/identity/application/accountService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

const STATUS_LABEL = { pending: 'معلّق', executed: 'نُفِّذ', rejected: 'مرفوض' } as const;

/** N2: الأمين يطلب حساب خادم، والمدير العام ينفّذ بكلمة مرور مؤقتة أو يرفض بسبب. كلمات المرور لا تُعرض ولا تُحفظ. */
export function AccountRequestsPage() {
  const { accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roleCodes = ctx?.profile.roles.map((r) => r.roleCode) ?? [];
  const isGm = roleCodes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  // مقدّمو الطلبات: مسؤول الخدمة (أمين مدارس الأحد، مدير الشمامسة) لخدّام خدمته فقط.
  const canSubmit = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY) || roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER);
  const [rows, setRows] = useState<AccountRequestView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try { setRows(await accounts.listRequests(session)); setError(null); } catch (e) { setError(reportError(e)); }
  }, [session, accounts, reportError]);
  useEffect(() => { void load(); }, [load]);
  if (!ctx) return null;

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">طلبات حسابات الخدام</h2>
      <ErrorBox message={error} />
      {notice ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
      {canSubmit ? <SubmitRequest onDone={async () => { setNotice('تم تقديم الطلب.'); await load(); }} /> : null}
      {rows === null ? <p>جارٍ التحميل…</p> : rows.length === 0 ? <p className="text-sm opacity-70">لا توجد طلبات.</p> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-md border p-3" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <p className="font-medium">{r.personName} — {r.roleLabel} <span className="text-sm opacity-70">({STATUS_LABEL[r.status]})</span></p>
              <p className="text-sm opacity-80">السبب: {r.reason}</p>
              {r.decisionReason ? <p className="text-sm opacity-80">سبب الرفض: {r.decisionReason}</p> : null}
              {isGm && r.status === 'pending' ? <Decide request={r} onDone={async (m) => { setNotice(m); await load(); }} /> : null}
            </li>
          ))}
        </ul>
      )}
      {isGm ? <ResetPassword /> : null}
    </section>
  );
}

function SubmitRequest({ onDone }: { onDone: () => Promise<void> }) {
  const { accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [people, setPeople] = useState<{ id: string; fullName: string }[]>([]);
  const [personId, setPersonId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!session) return;
    accounts.listRequestCandidates(session).then(setPeople).catch((e: unknown) => setError(reportError(e)));
  }, [session, accounts, reportError]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    setBusy(true); setError(null);
    try { await accounts.submitRequest(session, { personId, reason }); setReason(''); setPersonId(''); await onDone(); } catch (err) { setError(reportError(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="mb-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
      <h3 className="mb-2 font-bold">طلب حساب لخادم جديد</h3>
      <ErrorBox message={error} />
      <Field label="الشخص (من خدمتك)" hint={people.length === 0 ? 'لا أشخاص مسجَّلون في خدمتك بعد.' : undefined}>
        <select className={inputClass} value={personId} onChange={(e) => setPersonId(e.target.value)} required>
          <option value="">— اختر —</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
        </select>
      </Field>
      <Field label="سبب الطلب (إلزامي)"><textarea className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} required /></Field>
      <SubmitButton busy={busy}>تقديم الطلب</SubmitButton>
    </form>
  );
}

function Decide({ request, onDone }: { request: AccountRequestView; onDone: (message: string) => Promise<void> }) {
  const { accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [username, setUsername] = useState('');
  const [temp, setTemp] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!ctx) return null;
  const run = async (fn: () => Promise<unknown>, message: string) => {
    try { await fn(); setTemp(''); setError(null); await onDone(message); } catch (e) { setError(reportError(e)); }
  };
  return (
    <div className="mt-2 space-y-2 border-t pt-2" style={{ borderColor: 'var(--line)' }}>
      <ErrorBox message={error} />
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">اسم المستخدم<input className={inputClass} dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} /></label>
        <label className="text-sm">كلمة مرور مؤقتة<input className={inputClass} dir="ltr" type="password" value={temp} onChange={(e) => setTemp(e.target.value)} autoComplete="new-password" /></label>
        <button type="button" className="rounded-md px-3 py-2 text-white" style={{ background: 'var(--accent)' }}
          onClick={() => void run(() => accounts.executeRequest(session, request.id, username || temp ? { username, temporaryPassword: temp } : {}), 'تم تنفيذ الطلب. سلّم كلمة المرور المؤقتة للخادم؛ سيُلزَم بتغييرها عند أول دخول.')}>تنفيذ</button>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">سبب الرفض<input className={inputClass} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} /></label>
        <button type="button" className="rounded-md border px-3 py-2" onClick={() => void run(() => accounts.rejectRequest(session, request.id, rejectReason), 'تم رفض الطلب.')}>رفض</button>
      </div>
    </div>
  );
}

function ResetPassword() {
  const { accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [list, setList] = useState<{ id: string; username: string; personName: string }[]>([]);
  const [id, setId] = useState('');
  const [temp, setTemp] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!session) return;
    accounts.listAccounts(session).then(setList).catch((e: unknown) => setError(reportError(e)));
  }, [session, accounts, reportError]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    setError(null); setMsg(null);
    try { await accounts.resetPassword(session, id, temp); setTemp(''); setMsg('تمت إعادة التعيين: الكلمة مؤقتة وتنتهي بها كل جلسات الحساب، وسيُلزَم صاحبه بتغييرها.'); } catch (err) { setError(reportError(err)); }
  }
  return (
    <form onSubmit={submit} className="mt-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
      <h3 className="mb-2 font-bold">إعادة تعيين كلمة مرور حساب</h3>
      <ErrorBox message={error} />
      {msg ? <p role="status" className="mb-3 text-sm">{msg}</p> : null}
      <Field label="الحساب">
        <select className={inputClass} value={id} onChange={(e) => setId(e.target.value)} required>
          <option value="">— اختر —</option>
          {list.map((a) => <option key={a.id} value={a.id}>{a.username} — {a.personName}</option>)}
        </select>
      </Field>
      <Field label="كلمة المرور المؤقتة" hint="10 أحرف على الأقل"><input className={inputClass} dir="ltr" type="password" value={temp} onChange={(e) => setTemp(e.target.value)} autoComplete="new-password" required /></Field>
      <SubmitButton busy={false}>إعادة التعيين</SubmitButton>
    </form>
  );
}
