import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { CorrectablePersonField, CorrectionRequest } from '../../modules/identity/domain/correction.ts';
import type { PersonView } from '../../modules/identity/application/personService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

const FIELD_LABEL: Record<CorrectablePersonField, string> = { fullName: 'الاسم الكامل', email: 'البريد الإلكتروني' };
const STATUS_LABEL = { pending: 'معلّق', approved: 'معتمد', rejected: 'مرفوض' } as const;

/** N5: التقديم لا يغيّر السجل. المدير العام يعتمد تصحيح السجلات المركزية؛ تصحيح سجلات الخدمات ينتظر كياناتها وقرار D15. */
export function CorrectionsPage() {
  const { corrections, persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roleCodes = ctx?.profile.roles.map((r) => r.roleCode) ?? [];
  const isGm = roleCodes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const canSubmit = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const [rows, setRows] = useState<CorrectionRequest[] | null>(null);
  const [people, setPeople] = useState<PersonView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ personId: '', field: 'fullName' as CorrectablePersonField, value: '', reason: '' });
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setRows(await corrections.list(session));
      if (canSubmit) setPeople(await persons.searchPersons(session));
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, corrections, persons, canSubmit, reportError]);
  useEffect(() => { void load(); }, [load]);
  if (!ctx) return null;

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    try {
      await corrections.submit(session, { personId: form.personId, field: form.field, proposedValue: form.value, reason: form.reason });
      setForm({ ...form, value: '', reason: '' });
      await load();
    } catch (err) { setError(reportError(err)); }
  }
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); setRejectReason(''); await load(); } catch (e) { setError(reportError(e)); } };
  const nameOf = (id: string) => people.find((p) => p.id === id)?.fullName ?? id;

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">طلبات التصحيح</h2>
      <ErrorBox message={error} />
      {canSubmit ? (
        <form onSubmit={submit} className="mb-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">طلب تصحيح بيانات شخص</h3>
          <Field label="الشخص"><select className={inputClass} value={form.personId} onChange={(e) => setForm({ ...form, personId: e.target.value })} required><option value="">— اختر —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</select></Field>
          <Field label="الحقل"><select className={inputClass} value={form.field} onChange={(e) => setForm({ ...form, field: e.target.value as CorrectablePersonField })}>{(Object.keys(FIELD_LABEL) as CorrectablePersonField[]).map((f) => <option key={f} value={f}>{FIELD_LABEL[f]}</option>)}</select></Field>
          <Field label="القيمة المقترحة"><input className={inputClass} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
          <Field label="السبب (إلزامي)"><textarea className={inputClass} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} required /></Field>
          <SubmitButton busy={false}>تقديم الطلب</SubmitButton>
        </form>
      ) : null}
      {rows === null ? <p>جارٍ التحميل…</p> : rows.length === 0 ? <p className="text-sm opacity-70">لا توجد طلبات.</p> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.id} className="rounded-md border p-3 text-sm" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <p className="font-medium">{FIELD_LABEL[r.field]} — {nameOf(r.entityId)} <span className="opacity-70">({STATUS_LABEL[r.status]})</span></p>
              <p>من: «{r.oldValue ?? '—'}» إلى: «{r.proposedValue ?? '—'}»</p>
              <p className="opacity-80">السبب: {r.reason}</p>
              {r.decisionReason ? <p className="opacity-80">سبب الرفض: {r.decisionReason}</p> : null}
              {isGm && r.status === 'pending' ? (
                <div className="mt-2 flex flex-wrap items-end gap-2 border-t pt-2" style={{ borderColor: 'var(--line)' }}>
                  <button type="button" className="rounded-md px-3 py-2 text-white" style={{ background: 'var(--accent)' }} onClick={() => void act(() => corrections.approve(session, r.id))}>اعتماد</button>
                  <input className={inputClass} style={{ width: 'auto' }} placeholder="سبب الرفض" value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} />
                  <button type="button" className="rounded-md border px-3 py-2" onClick={() => void act(() => corrections.reject(session, r.id, rejectReason))}>رفض</button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
