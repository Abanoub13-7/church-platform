import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { SundaySchoolClass, SundaySchoolStage } from '../../modules/sunday-school/domain/structure.ts';
import type { ClassReport, ServiceReport } from '../../modules/sunday-school/application/reportService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';

/** تقارير حضور مدارس الأحد: أعداد خام فقط (حاضر/غائب/معتذر) بلا نسب — D6ب. */
export function SundaySchoolReportsPage() {
  const { sundaySchoolStructure: structure, sundaySchoolReports: reports } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roles = useMemo(() => ctx?.profile.roles.map((r) => r.roleCode) ?? [], [ctx]);
  const isWide = roles.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER) || roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);

  const [stages, setStages] = useState<SundaySchoolStage[]>([]);
  const [classes, setClasses] = useState<SundaySchoolClass[]>([]);
  const [classId, setClassId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [classReport, setClassReport] = useState<ClassReport | null>(null);
  const [serviceReport, setServiceReport] = useState<ServiceReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const stageOf = (id: string) => stages.find((s) => s.id === id);
  const serviceId = classes[0]?.serviceId ?? null;

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const [st, cl] = await Promise.all([structure.listStages(session), structure.listClasses(session)]);
      setStages(st); setClasses(cl);
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, structure, reportError]);
  useEffect(() => { void load(); }, [load]);

  if (!ctx || !session) return null;

  const runClassReport = async () => {
    if (!classId) return;
    setBusy(true); setError(null);
    try { setClassReport(await reports.classReport(session, { classId, ...(from ? { from } : {}), ...(to ? { to } : {}) })); }
    catch (e) { setError(reportError(e)); setClassReport(null); } finally { setBusy(false); }
  };
  const runServiceReport = async () => {
    if (!serviceId) return;
    setBusy(true); setError(null);
    try { setServiceReport(await reports.serviceReport(session, { serviceId, ...(from ? { from } : {}), ...(to ? { to } : {}) })); }
    catch (e) { setError(reportError(e)); setServiceReport(null); } finally { setBusy(false); }
  };

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">تقارير حضور مدارس الأحد</h2>
      <p className="no-print mb-3 text-sm opacity-70">أعداد خام فقط (حاضر/غائب/معتذر) بلا نسب — تُشتق من سجلات الحضور مباشرة عند العرض.</p>
      <ErrorBox message={error} />

      <div className="no-print mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="من تاريخ (اختياري)"><input type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
          <Field label="إلى تاريخ (اختياري)"><input type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          <Field label="الفصل">
            <select className={inputClass} value={classId} onChange={(e) => { setClassId(e.target.value); setClassReport(null); }}>
              <option value="">اختر…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{stageOf(c.stageId)?.name} — {c.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={busy || !classId} className="rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }} onClick={() => void runClassReport()}>
            تقرير الفصل
          </button>
          {isWide ? (
            <button type="button" disabled={busy || !serviceId} className="rounded-md border px-4 py-2 disabled:opacity-60" style={{ borderColor: 'var(--line)' }} onClick={() => void runServiceReport()}>
              تقرير الخدمة كاملة
            </button>
          ) : null}
        </div>
      </div>

      {classReport || serviceReport ? (
        <button type="button" className="no-print mb-3 rounded-md border px-4 py-2" style={{ borderColor: 'var(--line)' }} onClick={() => window.print()}>طباعة / حفظ PDF</button>
      ) : null}

      {classReport ? (
        <div className="print-area mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">تقرير فصل: {classReport.stageName} — {classReport.className}</h3>
          <p className="mb-2 text-sm">
            الإجمالي: حاضر {classReport.totals.present} — غائب {classReport.totals.absent} — معتذر {classReport.totals.apologized}
            {' '}({classReport.totals.meetingsCompleted} اجتماعًا مكتملًا، {classReport.totals.meetingsDraft} مسودة)
          </p>
          {classReport.meetings.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-start" style={{ borderColor: 'var(--line)' }}>
                  <th className="py-1 text-start font-medium">التاريخ</th>
                  <th className="py-1 text-start font-medium">الحالة</th>
                  <th className="py-1 text-start font-medium">حاضر</th>
                  <th className="py-1 text-start font-medium">غائب</th>
                  <th className="py-1 text-start font-medium">معتذر</th>
                </tr>
              </thead>
              <tbody>
                {classReport.meetings.map((m) => (
                  <tr key={m.meetingId} className="border-b" style={{ borderColor: 'var(--line)' }}>
                    <td className="py-1">{m.date}{m.topic ? ` — ${m.topic}` : ''}</td>
                    <td className="py-1">{m.status === 'completed' ? 'مكتمل' : 'مسودة'}</td>
                    <td className="py-1">{m.present}</td>
                    <td className="py-1">{m.absent}</td>
                    <td className="py-1">{m.apologized}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="text-sm opacity-70">لا اجتماعات في هذا المدى.</p>}
        </div>
      ) : null}

      {serviceReport ? (
        <div className="print-area mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">تقرير الخدمة كاملة</h3>
          <p className="mb-2 text-sm">
            إجمالي الخدمة: حاضر {serviceReport.totals.present} — غائب {serviceReport.totals.absent} — معتذر {serviceReport.totals.apologized}
            {' '}({serviceReport.totals.meetingsCompleted} اجتماعًا مكتملًا، {serviceReport.totals.meetingsDraft} مسودة)
          </p>
          {serviceReport.stages.map((st) => (
            <div key={st.stageId} className="mb-3">
              <p className="font-medium">{st.stageName}: حاضر {st.totals.present} — غائب {st.totals.absent} — معتذر {st.totals.apologized}</p>
              <ul className="ms-4 list-disc text-sm">
                {st.classes.map((cl) => (
                  <li key={cl.classId}>{cl.className}: حاضر {cl.totals.present} — غائب {cl.totals.absent} — معتذر {cl.totals.apologized} ({cl.totals.meetingsCompleted} مكتمل)</li>
                ))}
              </ul>
            </div>
          ))}
          {serviceReport.stages.length === 0 ? <p className="text-sm opacity-70">لا فصول بعد.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
