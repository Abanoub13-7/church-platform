import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { MergeComparison } from '../../modules/identity/application/personMergeService.ts';
import type { PersonView } from '../../modules/identity/application/personService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';

/** N10: شاشة مقارنة قبل الدمج. لا دمج تلقائي؛ التنفيذ بسبب وبعد تأكيد المقارنة المعروضة نفسها (بصمة). */
export function MergePage() {
  const { persons, merges } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [params] = useSearchParams();
  const [people, setPeople] = useState<PersonView[]>([]);
  const [keepId, setKeepId] = useState(params.get('keep') ?? '');
  const [mergeId, setMergeId] = useState('');
  const [cmp, setCmp] = useState<MergeComparison | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    persons.searchPersons(session).then((p) => setPeople(p.filter((x) => x.status !== 'merged'))).catch((e: unknown) => setError(reportError(e)));
  }, [session, persons, reportError, done]);
  if (!ctx) return null;

  async function compare() {
    if (!session) return;
    setError(null); setDone(null); setCmp(null);
    try { setCmp(await merges.preview(session, keepId, mergeId)); } catch (e) { setError(reportError(e)); }
  }
  async function execute() {
    if (!ctx || !cmp) return;
    try {
      await merges.execute(session, { keepPersonId: keepId, mergePersonId: mergeId, reason, fingerprint: cmp.fingerprint });
      setDone('تم الدمج. الملف المدموج بقي محفوظًا بحالة «مدموج» وكل أرقامه وسجلاته محفوظة.');
      setCmp(null); setReason(''); setMergeId('');
    } catch (e) { setError(reportError(e)); }
  }
  const select = (value: string, set: (v: string) => void) => (
    <select className={inputClass} value={value} onChange={(e) => { set(e.target.value); setCmp(null); }}>
      <option value="">— اختر —</option>
      {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
    </select>
  );
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">دمج ملفات الأشخاص</h2>
      <p className="mb-3 text-sm leading-7">الملف الأساسي يبقى. تُنسخ إليه وسائل الاتصال والعضويات والتكليفات المغايرة من الملف الآخر دون حذف أي شيء، ويبقى الملف الآخر محفوظًا بحالة «مدموج».</p>
      <ErrorBox message={error} />
      {done ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{done}</p> : null}
      <Field label="الملف الأساسي (يبقى)">{select(keepId, setKeepId)}</Field>
      <Field label="الملف المراد دمجه فيه">{select(mergeId, setMergeId)}</Field>
      <button type="button" className="mb-4 rounded-md border px-4 py-2" disabled={!keepId || !mergeId} onClick={() => void compare()}>عرض المقارنة</button>
      {cmp ? (
        <div className="rounded-md border p-4 text-sm" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
          {cmp.blockers.length > 0 ? <div role="alert" className="mb-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-red-800"><strong>الدمج محجوب:</strong><ul className="list-disc pr-5">{cmp.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div> : null}
          <div className="mb-3 grid grid-cols-2 gap-3">
            <div><h3 className="font-bold">الأساسي</h3><p>{cmp.keep.person.fullName}</p><p dir="ltr">{cmp.keep.person.email ?? '—'}</p></div>
            <div><h3 className="font-bold">المُراد دمجه</h3><p>{cmp.merge.person.fullName}</p><p dir="ltr">{cmp.merge.person.email ?? '—'}</p></div>
          </div>
          <h3 className="font-bold">وسائل اتصال ستُضاف إلى الأساسي</h3>
          <ul className="mb-2 list-disc pr-5" dir="ltr">{cmp.contactsToCopy.length === 0 ? <li>لا شيء</li> : cmp.contactsToCopy.map((c) => <li key={c.id}>{c.rawValue} ({c.kind})</li>)}</ul>
          <h3 className="font-bold">موجودة أصلًا عند الأساسي</h3>
          <ul className="mb-2 list-disc pr-5" dir="ltr">{cmp.contactsAlreadyPresent.length === 0 ? <li>لا شيء</li> : cmp.contactsAlreadyPresent.map((c) => <li key={c.id}>{c.rawValue}</li>)}</ul>
          <p>البريد: {cmp.emailAction === 'none' ? 'لا فرق' : cmp.emailAction === 'set' ? 'سيُعبَّأ في الأساسي' : 'سيُضاف كوسيلة اتصال'}</p>
          <p>عضويات تُنسخ: {cmp.membershipsToCopy.length} · تكليفات أدوار: {cmp.roleAssignmentsToCopy.length} · تكليفات فصول: {cmp.operationalToCopy.length} · حسابات تنتقل: {cmp.accountsToMove.length}</p>
          <Field label="سبب الدمج (إلزامي)"><input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
          <button type="button" className="rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }} disabled={cmp.blockers.length > 0 || reason.trim().length < 3}
            onClick={() => { if (window.confirm('تأكيد الدمج؟ لا يُحذف شيء، لكن الملف الآخر سيصبح «مدموجًا».')) void execute(); }}>تأكيد الدمج</button>
        </div>
      ) : null}
    </section>
  );
}
