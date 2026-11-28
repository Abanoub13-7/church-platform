import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { ContactView, DuplicateReport, PersonView } from '../../modules/identity/application/personService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

/** الواجهة تعرض فقط ما تعيده الخدمات (مفلترًا بالنطاق في طبقة التطبيق). */
export function PersonsPage() {
  const { persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roleCodes = ctx?.profile.roles.map((r) => r.roleCode) ?? [];
  const isGm = roleCodes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const canWrite = isGm || roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const [text, setText] = useState('');
  const [list, setList] = useState<PersonView[] | null>(null);
  const [selected, setSelected] = useState<{ person: PersonView; contacts: ContactView[] } | null>(null);
  const [duplicates, setDuplicates] = useState<DuplicateReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setList(await persons.searchPersons(session, text.trim() ? { text } : {}));
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, persons, text, reportError]);
  useEffect(() => { void load(); }, [load]);

  async function open(id: string) {
    if (!session) return;
    try { setSelected(await persons.getPerson(session, id)); setError(null); } catch (e) { setError(reportError(e)); }
  }

  if (!ctx) return null;
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">الأشخاص</h2>
      <p className="mb-3 text-sm opacity-80">{isGm ? 'نطاقك: كل الأشخاص.' : canWrite ? 'نطاقك: أشخاص خدمتك.' : 'نطاقك: مخدومو فصولك الحالية فقط.'}</p>
      <ErrorBox message={error} />
      <input className={`${inputClass} mb-3`} placeholder="بحث بالاسم" value={text} onChange={(e) => setText(e.target.value)} />
      {list === null ? <p>جارٍ التحميل…</p> : list.length === 0 ? <p className="mb-3 text-sm opacity-70">لا توجد نتائج ضمن نطاقك.</p> : (
        <ul className="mb-4 divide-y rounded-md border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
          {list.map((p) => (
            <li key={p.id} className="flex items-center justify-between px-4 py-2">
              <button type="button" className="text-right underline" onClick={() => void open(p.id)}>{p.fullName}</button>
              <span className="text-sm opacity-70" dir="ltr">{p.contactsVisible ? p.phone ?? '' : 'مخفي'}{p.status === 'merged' ? ' (مدموج)' : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {selected ? <PersonDetail data={selected} canWrite={canWrite} isGm={isGm} onChanged={async () => { await open(selected.person.id); await load(); }} setError={setError} /> : null}
      {canWrite ? <CreatePerson isGm={isGm} onCreated={async (d) => { setDuplicates(d); await load(); }} /> : null}
      {duplicates ? (
        <div role="status" className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">
          {duplicates.matches.length === 0 && duplicates.hiddenCount === 0 ? 'لا تحذيرات تكرار.' : null}
          {duplicates.matches.map((m) => <p key={m.personId}>تحذير تكرار ({m.level === 'strong' ? 'قوي' : 'ضعيف'}) مع شخص ضمن نطاقك: <button type="button" className="underline" onClick={() => void open(m.personId)}>عرض</button></p>)}
          {duplicates.hiddenCount > 0 ? <p>يوجد {duplicates.hiddenCount} تشابه محتمل خارج نطاقك؛ أبلغ المدير العام لمراجعته.</p> : null}
          <p className="mt-1 opacity-80">التحذير لا يمنع الحفظ ولا يدمج أي ملف تلقائيًا.</p>
        </div>
      ) : null}
    </section>
  );
}

function PersonDetail({ data, canWrite, isGm, onChanged, setError }: {
  data: { person: PersonView; contacts: ContactView[] }; canWrite: boolean; isGm: boolean; onChanged: () => Promise<void>; setError: (m: string | null) => void;
}) {
  const { persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [raw, setRaw] = useState('');
  const [owner, setOwner] = useState<'self' | 'father' | 'mother' | 'guardian' | 'sibling' | 'other' | 'unknown'>('guardian');
  const [review, setReview] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    try { await fn(); setError(null); await onChanged(); } catch (e) { setError(reportError(e)); }
  };
  if (!ctx) return null;
  const { person, contacts } = data;
  const merged = person.status === 'merged';
  return (
    <div className="mb-4 rounded-md border p-4" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
      <h3 className="font-bold">{person.fullName}{merged ? ' — ملف مدموج (للقراءة فقط)' : ''}</h3>
      {person.contactsVisible ? <p className="text-sm" dir="ltr">{person.email ?? ''}</p> : <p className="text-sm opacity-70">بيانات الاتصال مخفية لعدم وجود صلاحية رؤيتها.</p>}
      <ul className="my-3 space-y-2 text-sm">
        {contacts.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2" style={{ borderColor: 'var(--line)' }}>
            <span dir="ltr">{c.masked ? '••••••' : c.rawValue}</span>
            <span className="opacity-70">{c.kind} · {c.ownerType}{c.isPrimary ? ' · أساسي' : ''}{c.status === 'inactive' ? ' · معطَّل' : ''}</span>
            {canWrite && !merged ? (
              <span className="flex gap-2">
                {c.status === 'active' && !c.isPrimary ? <button type="button" className="underline" onClick={() => void run(() => persons.setPrimaryContact(session, c.id))}>جعله أساسيًا</button> : null}
                {c.status === 'active'
                  ? <button type="button" className="underline" onClick={() => void run(() => persons.deactivateContact(session, c.id))}>تعطيل</button>
                  : <button type="button" className="underline" onClick={() => void run(() => persons.reactivateContact(session, c.id))}>تفعيل</button>}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {canWrite && !merged ? (
        <form className="mb-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void run(async () => { await persons.addContact(session, person.id, { kind: 'phone', rawValue: raw, ownerType: owner }); setRaw(''); }); }}>
          <label className="text-sm">رقم جديد<input className={inputClass} dir="ltr" value={raw} onChange={(e) => setRaw(e.target.value)} required /></label>
          <label className="text-sm">صاحب الرقم
            <select className={inputClass} value={owner} onChange={(e) => setOwner(e.target.value as typeof owner)}>
              {(['self', 'father', 'mother', 'guardian', 'sibling', 'other', 'unknown'] as const).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
          <button type="submit" className="rounded-md border px-3 py-2">إضافة</button>
        </form>
      ) : null}
      {isGm && !merged ? (
        <div className="flex gap-3 text-sm">
          <button type="button" className="underline" onClick={() => void run(async () => { const m = await persons.reviewDuplicates(session, person.id); setReview(m.length === 0 ? 'لا تكرار محتمل.' : `${m.length} تشابه محتمل — يمكنك فتح شاشة الدمج للمقارنة.`); })}>مراجعة التكرار</button>
          <Link className="underline" to={`/merge?keep=${person.id}`}>دمج مع ملف آخر…</Link>
        </div>
      ) : null}
      {review ? <p className="mt-2 text-sm">{review}</p> : null}
    </div>
  );
}

function CreatePerson({ isGm, onCreated }: { isGm: boolean; onCreated: (d: DuplicateReport) => Promise<void> }) {
  const { persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!ctx) return null;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!session) return;
    setBusy(true); setError(null);
    try {
      const r = await persons.createPerson(session, {
        fullName, ...(email.trim() ? { email } : {}),
        contacts: phone.trim() ? [{ kind: 'phone', rawValue: phone, ownerType: 'self', isPrimary: true }] : [],
      });
      setFullName(''); setEmail(''); setPhone('');
      await onCreated(r.duplicates);
    } catch (err) { setError(reportError(err)); } finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="mt-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
      <h3 className="mb-2 font-bold">إضافة شخص{isGm ? '' : ' إلى خدمتك'}</h3>
      <ErrorBox message={error} />
      <Field label="الاسم الكامل"><input className={inputClass} value={fullName} onChange={(e) => setFullName(e.target.value)} required /></Field>
      <Field label="البريد الإلكتروني (اختياري)"><input className={inputClass} dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="رقم الهاتف (اختياري)" hint="يُحفظ كما أُدخل حرفيًا؛ المحلي والدولي يُطابَقان تلقائيًا."><input className={inputClass} dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
      <SubmitButton busy={busy}>حفظ</SubmitButton>
    </form>
  );
}
