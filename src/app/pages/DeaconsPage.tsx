import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import { DEACON_ATTENDANCE_STATES, type DeaconAttendanceState, type DeaconClass, type DeaconLevel, type DeaconYear } from '../../modules/deacons/domain/deacons.ts';
import type { DeaconRow, DeaconYearReport } from '../../modules/deacons/application/deaconRegistryService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';
import { DeaconsBrand } from './DeaconsBrand.tsx';
import { QrSvg } from './DeaconCodePage.tsx';

const YEAR_STATUS: Record<DeaconYear['status'], string> = { preparing: 'تجهيز', active: 'نشطة', closed: 'مغلقة', archived: 'مؤرشفة' };
const btn = 'rounded-md border px-3 py-1 text-sm disabled:opacity-60';
const primary = 'rounded-md px-4 py-2 text-white disabled:opacity-60';

/** مدرسة الشمامسة: المدير يدير الهيكل والسنوات والنتائج والأكواد؛ النائب يرصد الحضور؛ المدير العام اطلاع على التقرير. */
export function DeaconsPage() {
  const { deaconStructure: structure, deaconRegistry: registry, deaconCodes } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roles = useMemo(() => ctx?.profile.roles.map((r) => r.roleCode) ?? [], [ctx]);
  const isManager = roles.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER);
  const isDeputy = roles.includes(ROLE_CODES.DEACONS_SCHOOL_DEPUTY);
  const isGm = roles.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);

  const [levels, setLevels] = useState<DeaconLevel[]>([]);
  const [classes, setClasses] = useState<DeaconClass[]>([]);
  const [years, setYears] = useState<DeaconYear[]>([]);
  const [yearId, setYearId] = useState('');
  const [classId, setClassId] = useState('');
  const [rows, setRows] = useState<DeaconRow[]>([]);
  const [report, setReport] = useState<DeaconYearReport | null>(null);
  const [codeShown, setCodeShown] = useState<{ name: string; code: string; qr: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [f, setF] = useState({ levelName: '', className: '', classLevel: '', yearLabel: '', yearStart: '', minPresent: '2', minScore: '50', deaconName: '', attDate: '', suspendReason: '', toYear: '' });
  const [scores, setScores] = useState<Record<string, string>>({});
  const [classMap, setClassMap] = useState<Record<string, { passedTo: string; failedTo: string }>>({});

  const year = years.find((y) => y.id === yearId) ?? null;
  const levelName = (id: string) => levels.find((l) => l.id === id)?.name ?? '';

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const [lv, cl, yl] = await Promise.all([structure.listLevels(session), structure.listClasses(session), structure.listYears(session)]);
      setLevels(lv); setClasses(cl); setYears(yl);
      setYearId((cur) => cur || (yl.find((y) => y.status === 'active') ?? yl[0])?.id || '');
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, structure, reportError]);
  useEffect(() => { void load(); }, [load]);

  const loadRows = useCallback(async () => {
    if (!session || !yearId || !classId) { setRows([]); return; }
    try { setRows(await registry.listDeacons(session, classId, yearId)); } catch (e) { setError(reportError(e)); }
  }, [session, registry, yearId, classId, reportError]);
  useEffect(() => { void loadRows(); }, [loadRows]);

  if (!ctx || !session) return null;
  const act = async (work: () => Promise<unknown>, okMsg: string) => {
    setError(null); setInfo(null);
    try { await work(); setInfo(okMsg); await load(); await loadRows(); } catch (e) { setError(reportError(e)); }
  };
  const input = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <Field label={label}><input className={inputClass} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...props} /></Field>
  );

  return (
    <section>
      <h2 className="mb-2 text-lg font-bold">مدرسة الشمامسة</h2>
      <DeaconsBrand className="mb-3" />
      <ErrorBox message={error} />
      {info ? <p className="mb-3 text-sm" role="status">{info}</p> : null}

      {isManager ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">المستويان</h3>
          {levels.length === 0 ? (
            <button type="button" className={primary} style={{ background: 'var(--accent)' }} onClick={() => void act(() => structure.ensureLevels(session), 'تمت تهيئة المستويين.')}>تهيئة المستويين</button>
          ) : (
            <>
              <ul className="mb-2 list-disc ps-5 text-sm">{levels.map((l) => (
                <li key={l.id}>{l.name} <button type="button" className={btn} onClick={() => f.levelName.trim() && void act(() => structure.renameLevel(session, l.id, f.levelName), 'تم تعديل الاسم.')}>تسميتها بالاسم المكتوب</button></li>
              ))}</ul>
              {input('levelName', 'اسم جديد لمستوى')}
              <h3 className="mb-2 mt-3 font-bold">الفصول</h3>
              <ul className="mb-2 text-sm">{classes.map((c) => (
                <li key={c.id}>{levelName(c.levelId)} — {c.name} ({c.status === 'active' ? 'نشط' : `موقوف: ${c.suspendReason ?? ''}`})
                  {c.status === 'active'
                    ? <button type="button" className={`${btn} ms-2`} onClick={() => void act(() => structure.setClassStatus(session, c.id, 'suspended', f.suspendReason), 'تم إيقاف الفصل.')}>إيقاف (اكتب السبب أدناه)</button>
                    : <button type="button" className={`${btn} ms-2`} onClick={() => void act(() => structure.setClassStatus(session, c.id, 'active'), 'تم تفعيل الفصل.')}>تفعيل</button>}
                </li>
              ))}</ul>
              {input('suspendReason', 'سبب الإيقاف')}
              <div className="grid gap-2 sm:grid-cols-3">
                <Field label="المستوى"><select className={inputClass} value={f.classLevel} onChange={(e) => setF({ ...f, classLevel: e.target.value })}><option value="">اختر…</option>{levels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
                {input('className', 'اسم الفصل')}
                <div className="flex items-end pb-3"><button type="button" className={primary} style={{ background: 'var(--accent)' }} onClick={() => void act(() => structure.createClass(session, { levelId: f.classLevel, name: f.className }), 'تم إنشاء الفصل.')}>إنشاء فصل</button></div>
              </div>
              <h3 className="mb-2 mt-3 font-bold">سنة دراسية جديدة (قاعدة النجاح تتثبت عند التفعيل)</h3>
              <div className="grid gap-2 sm:grid-cols-4">
                {input('yearLabel', 'اسم السنة')}
                {input('yearStart', 'تاريخ البدء', { type: 'date' })}
                {input('minPresent', 'أدنى عدد مرات حضور', { type: 'number', min: 0 })}
                {input('minScore', 'أدنى درجة (من 100)', { type: 'number', min: 0, max: 100 })}
              </div>
              <button type="button" className={primary} style={{ background: 'var(--accent)' }} onClick={() => void act(() => structure.createYear(session, { label: f.yearLabel, startDate: f.yearStart, minPresent: Number(f.minPresent), minScore: Number(f.minScore) }), 'تم إنشاء السنة.')}>إنشاء سنة</button>
            </>
          )}
        </div>
      ) : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Field label="السنة">
          <select className={inputClass} value={yearId} onChange={(e) => { setYearId(e.target.value); setReport(null); }}>
            <option value="">اختر…</option>
            {years.map((y) => <option key={y.id} value={y.id}>{y.label} — {YEAR_STATUS[y.status]}</option>)}
          </select>
        </Field>
        <Field label="الفصل">
          <select className={inputClass} value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">اختر…</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{levelName(c.levelId)} — {c.name}</option>)}
          </select>
        </Field>
      </div>

      {year ? <p className="mb-3 text-sm">حالة السنة: {YEAR_STATUS[year.status]} — شرط النجاح: حضور {year.minPresent} مرة على الأقل ودرجة {year.minScore} على الأقل.</p> : null}

      {isManager && year ? (
        <div className="mb-4 flex flex-wrap gap-2">
          {year.status === 'preparing' ? <button type="button" className={btn} onClick={() => void act(() => structure.activateYear(session, year.id), 'تم تفعيل السنة.')}>تفعيل السنة</button> : null}
          {year.status === 'active' ? <button type="button" className={btn} onClick={() => void act(async () => { const r = await registry.approveYearResults(session, year.id); setInfo(`اعتُمد ${r.approved}: ناجح ${r.passed}، راسب ${r.failed}`); }, 'تم الاعتماد.')}>اعتماد نتائج السنة</button> : null}
          {year.status === 'active' ? <button type="button" className={btn} onClick={() => void act(() => structure.closeYear(session, year.id), 'تم إغلاق السنة.')}>إغلاق السنة</button> : null}
          {year.status === 'closed' ? <button type="button" className={btn} onClick={() => void act(() => structure.archiveYear(session, year.id), 'تمت الأرشفة نهائيًا.')}>أرشفة (نهائي)</button> : null}
        </div>
      ) : null}

      {isManager && year && (year.status === 'active' || year.status === 'preparing') && classId ? (
        <div className="mb-4 flex flex-wrap items-end gap-2">
          {input('deaconName', 'اسم شماس جديد')}
          <button type="button" className={`${btn} mb-3`} onClick={() => void act(() => registry.addDeacon(session, { fullName: f.deaconName, classId, yearId: year.id }), 'تم قيد الشماس.')}>قيد في الفصل</button>
        </div>
      ) : null}

      {classId && yearId ? (
        <div className="mb-6">
          <h3 className="mb-2 font-bold">الشمامسة ({rows.length})</h3>
          {isDeputy ? <div className="mb-2 max-w-xs">{input('attDate', 'تاريخ الحضور', { type: 'date' })}</div> : null}
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.enrollment.id} className="rounded-md border p-3 text-sm" style={{ borderColor: 'var(--line)' }} data-testid="deacon-row">
                <p>{r.fullName} — حاضر {r.present} / غائب {r.absent} / معتذر {r.apologized}{r.enrollment.approved ? ` — ${r.enrollment.outcome === 'passed' ? 'ناجح' : 'راسب'} (${r.enrollment.score})` : r.enrollment.score !== null ? ` — درجة ${r.enrollment.score} (غير معتمدة)` : ''}</p>
                {isDeputy && year?.status === 'active' ? (
                  <div className="mt-2 flex gap-2">
                    {DEACON_ATTENDANCE_STATES.map((s) => (
                      <button key={s.code} type="button" className={btn} onClick={() => void act(() => registry.markAttendance(session, { classId, yearId, date: f.attDate, personId: r.enrollment.personId, state: s.code as DeaconAttendanceState }), 'تم الرصد.')}>{s.label}</button>
                    ))}
                  </div>
                ) : null}
                {isManager && year?.status === 'active' && !r.enrollment.approved ? (
                  <div className="mt-2 flex items-center gap-2">
                    <input aria-label={`درجة ${r.fullName}`} className="w-24 rounded-md border px-2 py-1" type="number" min={0} max={100} value={scores[r.enrollment.id] ?? ''} onChange={(e) => setScores({ ...scores, [r.enrollment.id]: e.target.value })} />
                    <button type="button" className={btn} onClick={() => void act(() => registry.recordScore(session, r.enrollment.id, Number(scores[r.enrollment.id])), 'تم حفظ الدرجة.')}>حفظ الدرجة</button>
                  </div>
                ) : null}
                {isManager ? (
                  <button type="button" className={`${btn} mt-2`} onClick={() => void act(async () => {
                    const c = (await deaconCodes.getActiveCode(session, r.enrollment.personId)) ?? (await deaconCodes.issueCode(session, r.enrollment.personId));
                    setCodeShown({ name: r.fullName, code: c.code, qr: `${window.location.origin}/deacon?t=${c.qrToken}` });
                  }, 'جاهزة بطاقة الدخول.')}>بطاقة الدخول (كود + QR)</button>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {codeShown ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }} data-testid="code-card">
          <DeaconsBrand size={48} className="mb-2" />
          <p className="font-bold">{codeShown.name}</p>
          <p className="my-2 text-lg tracking-widest" dir="ltr">{codeShown.code}</p>
          <QrSvg text={codeShown.qr} />
          <p className="mt-2 text-xs opacity-70">سلّم البطاقة للشماس شخصيًا.</p>
        </div>
      ) : null}

      {isManager && year?.status === 'closed' ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">الترحيل الجماعي من «{year.label}»</h3>
          <p className="mb-2 text-sm opacity-70">ناجح المستوى الأول → فصل في المستوى الثاني، الراسب → فصل في نفس مستواه، وناجح المستوى الأخير يتخرج.</p>
          <Field label="السنة الهدف"><select className={inputClass} value={f.toYear} onChange={(e) => setF({ ...f, toYear: e.target.value })}><option value="">اختر…</option>{years.filter((y) => y.status === 'preparing' || y.status === 'active').map((y) => <option key={y.id} value={y.id}>{y.label}</option>)}</select></Field>
          {classes.map((c) => (
            <div key={c.id} className="mb-2 grid gap-2 text-sm sm:grid-cols-3">
              <span className="self-center">{c.name}</span>
              <select aria-label={`ناجحو ${c.name}`} className={inputClass} value={classMap[c.id]?.passedTo ?? ''} onChange={(e) => setClassMap({ ...classMap, [c.id]: { passedTo: e.target.value, failedTo: classMap[c.id]?.failedTo ?? '' } })}><option value="">فصل الناجحين…</option>{classes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <select aria-label={`راسبو ${c.name}`} className={inputClass} value={classMap[c.id]?.failedTo ?? ''} onChange={(e) => setClassMap({ ...classMap, [c.id]: { passedTo: classMap[c.id]?.passedTo ?? '', failedTo: e.target.value } })}><option value="">فصل الراسبين…</option>{classes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            </div>
          ))}
          <button type="button" className={primary} style={{ background: 'var(--accent)' }} onClick={() => void act(async () => {
            const map: Record<string, { passedTo?: string; failedTo?: string }> = {};
            for (const [k, v] of Object.entries(classMap)) map[k] = { ...(v.passedTo ? { passedTo: v.passedTo } : {}), ...(v.failedTo ? { failedTo: v.failedTo } : {}) };
            const r = await registry.rollover(session, { fromYearId: year.id, toYearId: f.toYear, classMap: map });
            setInfo(`رُحّل ${r.moved} (منهم ${r.repeated} يعيدون)، وتخرّج ${r.graduated}.`);
          }, 'تم الترحيل.')}>تنفيذ الترحيل</button>
        </div>
      ) : null}

      {(isManager || isGm) && yearId ? (
        <div className="rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <button type="button" className={btn} onClick={() => void (async () => { try { setReport(await registry.yearReport(session, yearId)); setError(null); } catch (e) { setError(reportError(e)); } })()}>تقرير السنة</button>
          {report ? <button type="button" className={`${btn} ms-2`} onClick={() => window.print()}>طباعة / حفظ PDF</button> : null}
          {report ? (
            <div className="print-area mt-3 text-sm" data-testid="deacon-report">
              <DeaconsBrand size={72} className="mb-3" />
              <p>الإجمالي: مقيدون {report.totals.enrolled} — حاضر {report.totals.present} — غائب {report.totals.absent} — معتذر {report.totals.apologized} — ناجح {report.totals.passed} — راسب {report.totals.failed} — معلّق {report.totals.pending}</p>
              <ul className="ms-4 list-disc">{report.classes.map((c) => <li key={c.classId}>{c.className}: مقيدون {c.enrolled}، حاضر {c.present}، غائب {c.absent}، معتذر {c.apologized}، ناجح {c.passed}، راسب {c.failed}</li>)}</ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
