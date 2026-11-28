import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { PersonView } from '../../modules/identity/application/personService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

type Options = { services: { id: string; code: string; name: string }[]; roles: { code: string; label: string; serviceCode: string | null }[] };
type Row = { id: string; personName: string; serviceName: string; roleLabel: string; startAt: string; endAt: string | null; status: 'active' | 'ended'; reason?: string };

/** المدير العام: تكليف أمناء الخدمات وإنهاؤه، وإنشاء حساب مؤقت لشخص (لأدوار غير الخدام). الخدام بطلب حساب فقط (N2). */
export function AssignmentsPage() {
  const { roleAssignments, persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [options, setOptions] = useState<Options | null>(null);
  const [people, setPeople] = useState<PersonView[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ personId: '', serviceId: '', roleCode: '', reason: '' });
  const [endReason, setEndReason] = useState('');

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setOptions(await roleAssignments.getAssignableOptions(session));
      setPeople((await persons.searchPersons(session, { status: 'active' })));
      setRows(await roleAssignments.listAssignments(session));
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, roleAssignments, persons, reportError]);
  useEffect(() => { void load(); }, [load]);
  if (!ctx) return null;

  const serviceCode = options?.services.find((s) => s.id === form.serviceId)?.code;
  const rolesForService = options?.roles.filter((r) => r.serviceCode === serviceCode) ?? [];

  async function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    setError(null); setNotice(null);
    try {
      await roleAssignments.assignServiceRole(session, { personId: form.personId, serviceId: form.serviceId, roleCode: form.roleCode, ...(form.reason.trim() ? { reason: form.reason } : {}) });
      setForm({ personId: '', serviceId: '', roleCode: '', reason: '' });
      setNotice('تم التكليف. يحتاج الشخص حسابًا ليعمل بهذا الدور (أنشئه أدناه إن لم يكن له حساب).');
      await load();
    } catch (err) { setError(reportError(err)); }
  }
  async function end(id: string) {
    if (!session) return;
    setError(null); setNotice(null);
    try { await roleAssignments.endAssignment(session, id, endReason.trim() || undefined); setEndReason(''); setNotice('أُنهي التكليف وسُحبت الصلاحية فورًا؛ السجل محفوظ.'); await load(); } catch (err) { setError(reportError(err)); }
  }

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">تكليف أمناء الخدمات والحسابات</h2>
      <ErrorBox message={error} />
      {notice ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}
      <form onSubmit={assign} className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">تكليف جديد</h3>
        <Field label="الشخص"><select className={inputClass} value={form.personId} onChange={(e) => setForm({ ...form, personId: e.target.value })} required><option value="">— اختر —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></Field>
        <Field label="الخدمة"><select className={inputClass} value={form.serviceId} onChange={(e) => setForm({ ...form, serviceId: e.target.value, roleCode: '' })} required><option value="">— اختر —</option>{(options?.services ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="الدور" hint={form.serviceId && rolesForService.length === 0 ? 'لا دور قابل للتعيين من المدير العام في هذه الخدمة حاليًا (القرار معلّق).' : undefined}>
          <select className={inputClass} value={form.roleCode} onChange={(e) => setForm({ ...form, roleCode: e.target.value })} required><option value="">— اختر —</option>{rolesForService.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</select>
        </Field>
        <Field label="ملاحظة (اختياري)"><input className={inputClass} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
        <SubmitButton busy={false}>تكليف</SubmitButton>
      </form>
      <h3 className="mb-2 font-bold">التكليفات</h3>
      {rows.length === 0 ? <p className="mb-6 text-sm opacity-70">لا توجد تكليفات.</p> : (
        <ul className="mb-6 space-y-2">
          {rows.map((r) => (
            <li key={r.id} className="rounded-md border p-3 text-sm" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <p className="font-medium">{r.personName} — {r.roleLabel} ({r.serviceName}) <span className="opacity-70">{r.status === 'active' ? 'ساري' : 'منتهٍ'}</span></p>
              {r.status === 'active' ? (
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <input className={inputClass} style={{ width: 'auto' }} placeholder="سبب الإنهاء (اختياري)" value={endReason} onChange={(e) => setEndReason(e.target.value)} />
                  <button type="button" className="rounded-md border px-3 py-2" onClick={() => { if (window.confirm('إنهاء التكليف؟ تُسحب الصلاحية فورًا ويبقى السجل.')) void end(r.id); }}>إنهاء التكليف</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <CreateAccount people={people} onDone={setNotice} onError={setError} />
    </section>
  );
}

function CreateAccount({ people, onDone, onError }: { people: PersonView[]; onDone: (m: string) => void; onError: (m: string | null) => void }) {
  const { accounts } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [personId, setPersonId] = useState('');
  const [username, setUsername] = useState('');
  const [temp, setTemp] = useState('');
  if (!ctx) return null;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    onError(null);
    try {
      await accounts.createAccount(session, { personId, username, temporaryPassword: temp });
      setTemp(''); setUsername(''); setPersonId('');
      onDone('تم إنشاء الحساب بكلمة مؤقتة؛ سلّمها لصاحبها وسيُلزَم بتغييرها عند أول دخول.');
    } catch (err) { onError(reportError(err)); }
  }
  return (
    <form onSubmit={submit} className="rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
      <h3 className="mb-2 font-bold">إنشاء حساب لشخص (غير الخدام)</h3>
      <p className="mb-2 text-sm opacity-80">حسابات الخدام تُنشأ بطلب من مسؤول الخدمة وتنفيذ منك من «طلبات الحسابات».</p>
      <Field label="الشخص"><select className={inputClass} value={personId} onChange={(e) => setPersonId(e.target.value)} required><option value="">— اختر —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></Field>
      <Field label="اسم المستخدم"><input className={inputClass} dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} required /></Field>
      <Field label="كلمة مرور مؤقتة" hint="10 أحرف على الأقل"><input className={inputClass} dir="ltr" type="password" value={temp} onChange={(e) => setTemp(e.target.value)} autoComplete="new-password" required /></Field>
      <SubmitButton busy={false}>إنشاء الحساب</SubmitButton>
    </form>
  );
}
