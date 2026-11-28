import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { PersonView } from '../../modules/identity/application/personService.ts';
import { PRIMARY_DIVISIONS, type PrimaryDivisionCode, type SundaySchoolClass, type SundaySchoolStage, type SundaySchoolYear } from '../../modules/sunday-school/domain/structure.ts';
import type { ServiceMembership } from '../../modules/identity/domain/service.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

const YEAR_STATUS: Record<string, string> = { draft: 'مسودة', active: 'نشطة', closed: 'مغلقة' };
const divisionLabel = (code: PrimaryDivisionCode | null) => PRIMARY_DIVISIONS.find((d) => d.code === code)?.label ?? '—';

/** مدارس الأحد: المراحل والفصول، السنوات الدراسية، تكليف الخدام وقيد المخدومين. */
export function SundaySchoolPage() {
  const { sundaySchoolStructure: structure, sundaySchoolYears: years, sundaySchoolEnrollment: enrollment, persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roles = useMemo(() => ctx?.profile.roles.map((r) => r.roleCode) ?? [], [ctx]);
  const canManageStructure = roles.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER) || roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const isSecretary = roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);

  const [stages, setStages] = useState<SundaySchoolStage[]>([]);
  const [classes, setClasses] = useState<SundaySchoolClass[]>([]);
  const [yearList, setYearList] = useState<SundaySchoolYear[]>([]);
  const [people, setPeople] = useState<PersonView[]>([]);
  const [members, setMembers] = useState<ServiceMembership[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [yearForm, setYearForm] = useState({ label: '', startDate: '' });
  const [classForm, setClassForm] = useState({ stageId: '', division: '', name: '' });
  const [assignForm, setAssignForm] = useState({ personId: '', classId: '' });
  const [enrollForm, setEnrollForm] = useState({ personId: '', classId: '' });

  const personName = useMemo(() => {
    const map = new Map(people.map((p) => [p.id, p.fullName]));
    return (id: string) => map.get(id) ?? id;
  }, [people]);
  const activeYear = yearList.find((y) => y.status === 'active') ?? null;
  const activeClasses = classes.filter((c) => c.status === 'active');
  const stageOf = (id: string) => stages.find((s) => s.id === id);
  const selectedStage = stageOf(classForm.stageId);

  const load = useCallback(async () => {
    if (!session) return;
    try {
      setStages(await structure.listStages(session));
      setClasses(await structure.listClasses(session));
      setYearList(await years.listYears(session));
      setPeople(await persons.searchPersons(session, { status: 'active' }));
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, structure, years, persons, reportError]);
  useEffect(() => { void load(); }, [load]);

  const loadMembers = useCallback(async (classId: string, yearId: string) => {
    if (!session || !classId || !yearId) { setMembers([]); return; }
    try { setMembers(await enrollment.listClassMembers(session, classId, yearId)); setError(null); } catch (e) { setError(reportError(e)); setMembers([]); }
  }, [session, enrollment, reportError]);
  useEffect(() => { void loadMembers(enrollForm.classId, activeYear?.id ?? ''); }, [enrollForm.classId, activeYear?.id, loadMembers]);

  if (!ctx || !session) return null;
  const run = (fn: () => Promise<unknown>, ok: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setNotice(ok); await load(); } catch (err) { setError(reportError(err)); } finally { setBusy(false); }
  };

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">مدارس الأحد</h2>
      <ErrorBox message={error} />
      {notice ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}

      {stages.length === 0 && canManageStructure ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <p className="mb-2 text-sm">المراحل لم تُهيَّأ بعد. التهيئة تزرع المراحل الخمس المعتمدة بأسمائها، وتُنفَّذ مرة واحدة.</p>
          <button type="button" disabled={busy} className="rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}
            onClick={() => { setBusy(true); setError(null); structure.ensureSeeded(session).then(() => load()).catch((e: unknown) => setError(reportError(e))).finally(() => setBusy(false)); }}>
            {busy ? 'جارٍ التنفيذ…' : 'تهيئة المراحل الخمس'}
          </button>
        </div>
      ) : null}

      {canManageStructure ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">السنوات الدراسية</h3>
          {yearList.length ? (
            <ul className="mb-3 text-sm">
              {yearList.map((y) => (
                <li key={y.id} className="mb-1 flex flex-wrap items-center gap-2">
                  <span>{y.label} — {YEAR_STATUS[y.status] ?? y.status} (تبدأ {y.startDate}{y.endDate ? `، تنتهي ${y.endDate}` : ''})</span>
                  {y.status === 'draft' ? <button type="button" className="underline" onClick={() => { setError(null); years.activateYear(session, y.id).then(load).catch((e: unknown) => setError(reportError(e))); }}>تفعيل</button> : null}
                  {y.status === 'active' ? <button type="button" className="underline" onClick={() => { setError(null); years.closeYear(session, y.id).then(load).catch((e: unknown) => setError(reportError(e))); }}>قفل السنة</button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="mb-3 text-sm opacity-70">لا سنوات بعد.</p>}
          <form onSubmit={run(async () => { await years.createYear(session, { label: yearForm.label, startDate: yearForm.startDate }); setYearForm({ label: '', startDate: '' }); }, 'أُنشئت السنة كمسودة؛ فعّلها عند بدء العمل بها.')}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="اسم السنة"><input required className={inputClass} placeholder="2026/2027" value={yearForm.label} onChange={(e) => setYearForm({ ...yearForm, label: e.target.value })} /></Field>
              <Field label="تاريخ البدء"><input required type="date" className={inputClass} value={yearForm.startDate} onChange={(e) => setYearForm({ ...yearForm, startDate: e.target.value })} /></Field>
            </div>
            <SubmitButton busy={busy}>إنشاء سنة دراسية</SubmitButton>
          </form>
        </div>
      ) : null}

      <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">المراحل والفصول</h3>
        {stages.length === 0 ? <p className="mb-2 text-sm opacity-70">لا توجد مراحل بعد. افتح «ابدأ من هنا» وضغط «جهّز تلقائيًا».</p> : null}
        {stages.map((s) => (
          <div key={s.id} className="mb-3">
            <p className="font-medium">{s.order}. {s.name}{s.isPrimary ? ' (ابتدائي — شعب ثابتة)' : ''}</p>
            <ul className="ms-4 list-disc text-sm">
              {classes.filter((c) => c.stageId === s.id).map((c) => (
                <li key={c.id}>
                  {c.name}{c.division ? ` — ${divisionLabel(c.division)}` : ''}{c.status !== 'active' ? ' (موقوف)' : ''}
                  {canManageStructure && c.status === 'active' ? <> <button type="button" className="underline" onClick={() => { setError(null); structure.deactivateClass(session, c.id).then(load).catch((e: unknown) => setError(reportError(e))); }}>إيقاف</button></> : null}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {stages.length ? (
          <form onSubmit={run(async () => {
            const stage = stageOf(classForm.stageId);
            await structure.createClass(session, { stageId: classForm.stageId, name: classForm.name, ...(stage?.isPrimary ? { division: classForm.division as PrimaryDivisionCode } : {}) });
            setClassForm({ stageId: '', division: '', name: '' });
          }, 'أُنشئ الفصل.')}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="المرحلة">
                <select required className={inputClass} value={classForm.stageId} onChange={(e) => setClassForm({ ...classForm, stageId: e.target.value, division: '' })}>
                  <option value="">اختر…</option>
                  {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Field>
              {selectedStage?.isPrimary ? (
                <Field label="الشعبة">
                  <select required className={inputClass} value={classForm.division} onChange={(e) => setClassForm({ ...classForm, division: e.target.value })}>
                    <option value="">اختر…</option>
                    {PRIMARY_DIVISIONS.map((d) => <option key={d.code} value={d.code}>{d.label}</option>)}
                  </select>
                </Field>
              ) : null}
              <Field label="اسم الفصل"><input required className={inputClass} value={classForm.name} onChange={(e) => setClassForm({ ...classForm, name: e.target.value })} /></Field>
            </div>
            <SubmitButton busy={busy}>إنشاء فصل</SubmitButton>
          </form>
        ) : null}
      </div>

      <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">القيد في السنة النشطة{activeYear ? ` (${activeYear.label})` : ''}</h3>
        {!activeYear ? <p className="text-sm opacity-70">لا سنة نشطة. القيد يتطلب سنة مفعّلة.</p> : (
          <>
            {isSecretary ? (
              <form onSubmit={run(async () => { await enrollment.assignServantToClass(session, { personId: assignForm.personId, classId: assignForm.classId }); setAssignForm({ personId: '', classId: '' }); }, 'كُلّف الخادم بالفصل.')} className="mb-4">
                <p className="mb-2 text-sm font-medium">تكليف خادم بفصل (أمين الخدمة)</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="الخادم">
                    <select required className={inputClass} value={assignForm.personId} onChange={(e) => setAssignForm({ ...assignForm, personId: e.target.value })}>
                      <option value="">اختر…</option>
                      {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                    </select>
                  </Field>
                  <Field label="الفصل">
                    <select required className={inputClass} value={assignForm.classId} onChange={(e) => setAssignForm({ ...assignForm, classId: e.target.value })}>
                      <option value="">اختر…</option>
                      {activeClasses.map((c) => <option key={c.id} value={c.id}>{stageOf(c.stageId)?.name} — {c.name}{c.division ? ` (${divisionLabel(c.division)})` : ''}</option>)}
                    </select>
                  </Field>
                </div>
                <SubmitButton busy={busy}>تكليف</SubmitButton>
              </form>
            ) : null}
            <form onSubmit={run(async () => { await enrollment.enrollServedPerson(session, { personId: enrollForm.personId, classId: enrollForm.classId, yearId: activeYear.id }); setEnrollForm({ personId: '', classId: enrollForm.classId }); await loadMembers(enrollForm.classId, activeYear.id); }, 'قُيّد المخدوم في الفصل.')}>
              <p className="mb-2 text-sm font-medium">قيد مخدوم في فصل</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="المخدوم">
                  <select required className={inputClass} value={enrollForm.personId} onChange={(e) => setEnrollForm({ ...enrollForm, personId: e.target.value })}>
                    <option value="">اختر…</option>
                    {people.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}
                  </select>
                </Field>
                <Field label="الفصل">
                  <select required className={inputClass} value={enrollForm.classId} onChange={(e) => setEnrollForm({ ...enrollForm, classId: e.target.value })}>
                    <option value="">اختر…</option>
                    {activeClasses.map((c) => <option key={c.id} value={c.id}>{stageOf(c.stageId)?.name} — {c.name}{c.division ? ` (${divisionLabel(c.division)})` : ''}</option>)}
                  </select>
                </Field>
              </div>
              <SubmitButton busy={busy}>قيد</SubmitButton>
            </form>
            {enrollForm.classId ? (
              <div className="mt-3">
                <p className="mb-1 text-sm font-medium">أعضاء الفصل ({members.length})</p>
                <ul className="ms-4 list-disc text-sm">
                  {members.map((m) => <li key={m.id}>{personName(m.personId)}</li>)}
                </ul>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
