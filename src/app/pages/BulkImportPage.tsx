import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import { buildSampleRows, toCsv } from '../../modules/onboarding/domain/sampleData.ts';
import { parseBulkText, parseTable, type ParsedRow } from '../../modules/onboarding/domain/bulkParse.ts';
import type { ClassChoice, ImportResultRow, PreviewRow, TargetKind } from '../../modules/onboarding/application/onboardingService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { Badge, EmptyState, ErrorBox, Field, inputClass } from './formParts.tsx';

const KIND_LABEL: Record<TargetKind, string> = { served: 'مخدومون', servants: 'خدام', deacons: 'شمامسة' };
const KIND_HINT: Record<TargetKind, string> = {
  served: 'كل شخص يُضاف ويُقيَّد في الفصل الذي تختاره.',
  servants: 'كل خادم يُضاف ويُجهَّز له طلب حساب (ينفّذه المدير العام)، ويُكلَّف بالفصل إن اخترت فصلًا.',
  deacons: 'كل شماس يُضاف ويُقيَّد في الفصل الذي تختاره.',
};

/** إضافة قائمة أسماء دفعة واحدة: لصق من إكسيل أو ملف CSV/XLSX ← معاينة ← إضافة ← تقرير. كل صف يمر بنفس خدمات الإضافة الفردية وصلاحياتها. */
export function BulkImportPage() {
  const { onboarding, sundaySchoolStructure, sundaySchoolYears, deaconStructure } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roles = useMemo(() => ctx?.profile.roles.map((r) => r.roleCode) ?? [], [ctx]);
  const kinds = useMemo<TargetKind[]>(() => {
    const k: TargetKind[] = [];
    if (roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY)) k.push('served', 'servants');
    if (roles.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER)) k.push('deacons');
    return k;
  }, [roles]);

  const [kind, setKind] = useState<TargetKind | null>(null);
  const [classes, setClasses] = useState<ClassChoice[]>([]);
  const [yearId, setYearId] = useState('');
  const [classId, setClassId] = useState('');
  const [text, setText] = useState('');
  const [fileRows, setFileRows] = useState<ParsedRow[] | null>(null);
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [results, setResults] = useState<ImportResultRow[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const active = kind ?? kinds[0] ?? null;

  const load = useCallback(async () => {
    if (!session || !active) return;
    try {
      if (active === 'deacons') {
        const [lv, cl, yl] = await Promise.all([deaconStructure.listLevels(session), deaconStructure.listClasses(session), deaconStructure.listYears(session)]);
        setClasses(cl.filter((c) => c.status === 'active').map((c) => ({ id: c.id, label: `${lv.find((l) => l.id === c.levelId)?.name ?? ''} — ${c.name}` })));
        setYearId(yl.find((y) => y.status === 'active')?.id ?? '');
      } else {
        const [st, cl, yl] = await Promise.all([sundaySchoolStructure.listStages(session), sundaySchoolStructure.listClasses(session), sundaySchoolYears.listYears(session)]);
        setClasses(cl.filter((c) => c.status === 'active').map((c) => ({ id: c.id, label: `${st.find((s) => s.id === c.stageId)?.name ?? ''} — ${c.name}` })));
        setYearId(yl.find((y) => y.status === 'active')?.id ?? '');
      }
      setClassId('');
      setError(null);
    } catch (e) { setError(reportError(e)); }
    setLoaded(true);
  }, [session, active, deaconStructure, sundaySchoolStructure, sundaySchoolYears, reportError]);
  useEffect(() => { setLoaded(false); void load(); }, [load]);

  if (!ctx || !session) return null;
  if (kinds.length === 0) {
    return (
      <section>
        <h2 className="mb-3 text-lg font-bold">إضافة قائمة بالجملة</h2>
        <EmptyState title="الإضافة بالجملة لأمين مدارس الأحد ومدير مدرسة الشمامسة." hint="المدير العام ينشئ الحسابات من صفحة «الحسابات»." />
        <p className="mt-3"><Link to="/starter-accounts">فتح صفحة الحسابات</Link></p>
      </section>
    );
  }
  const needsYear = active !== 'servants';
  const missing = loaded && (classes.length === 0 || (needsYear && !yearId));

  const currentRows = (): ParsedRow[] => fileRows ?? parseBulkText(text).rows;

  async function onFile(file: File | undefined) {
    setPreview(null); setResults(null);
    if (!file) { setFileRows(null); return; }
    try {
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser');
        const data = await readSheet(file);
        setFileRows(parseTable(data.map((r) => r.map((c) => (c === null || c === undefined ? '' : c instanceof Date ? c.toISOString().slice(0, 10) : String(c))))).rows);
      } else {
        setFileRows(parseBulkText(await file.text()).rows);
      }
      setError(null);
    } catch { setFileRows(null); setError('تعذّرت قراءة الملف. استخدم ملف إكسيل (xlsx) أو CSV، أو الصق الأسماء مباشرة.'); }
  }

  async function doPreview() {
    if (!active) return;
    const rows = currentRows();
    setResults(null);
    if (rows.length === 0) { setError('لا توجد أسماء. الصق الأسماء أو اختر ملفًا.'); setPreview(null); return; }
    setBusy(true);
    try {
      setPreview(await onboarding.preview(session, active, rows, { classes, ...(classId ? { defaultClassId: classId } : {}) }));
      setError(null);
    } catch (e) { setError(reportError(e)); } finally { setBusy(false); }
  }

  async function doImport() {
    if (!active || !preview) return;
    setBusy(true);
    try {
      setResults(await onboarding.importPeople(session, active, preview, { yearId }));
      setPreview(null); setText(''); setFileRows(null);
      setError(null);
    } catch (e) { setError(reportError(e)); } finally { setBusy(false); }
  }

  const SAMPLE_FILE: Record<TargetKind, string> = { served: 'مخدومون-تجريبي', servants: 'خدام-تجريبي', deacons: 'شمامسة-تجريبي' };
  function downloadSample() {
    if (!active) return;
    const csv = toCsv(buildSampleRows(active, classes.map((c) => c.label)));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${SAMPLE_FILE[active]}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const okCount = preview?.filter((p) => p.state === 'ok').length ?? 0;
  const dupCount = preview?.filter((p) => p.state === 'duplicate').length ?? 0;
  const badCount = preview?.filter((p) => p.state === 'problem').length ?? 0;
  const created = results?.filter((r) => r.status === 'created').length ?? 0;
  const skipped = results?.filter((r) => r.status === 'skipped').length ?? 0;
  const failed = results?.filter((r) => r.status === 'failed') ?? [];

  return (
    <section>
      <h2 className="mb-1 text-lg font-bold">إضافة قائمة بالجملة</h2>
      <p className="mb-3 text-sm opacity-80">الصق الأسماء من إكسيل أو اختر ملفًا، راجع المعاينة، ثم أضف كلهم بضغطة واحدة.</p>
      <ErrorBox message={error} />
      {kinds.length > 1 ? (
        <div className="mb-3 flex gap-2" role="group" aria-label="نوع القائمة">
          {kinds.map((k) => (
            <button key={k} type="button" aria-pressed={active === k} className="rounded-md border px-4 py-2" style={active === k ? { background: 'var(--accent)', color: '#fff' } : undefined} onClick={() => { setKind(k); setPreview(null); setResults(null); }}>{KIND_LABEL[k]}</button>
          ))}
        </div>
      ) : null}
      {active ? <p className="mb-3 text-sm">{KIND_HINT[active]}</p> : null}

      {missing ? (
        <EmptyState title={classes.length === 0 ? 'لا توجد فصول بعد.' : 'لا توجد سنة دراسية نشطة.'} hint="جهّز الفصول والسنة أولًا من صفحة مدارس الأحد (أو مدرسة الشمامسة)، ثم ارجع هنا." />
      ) : (
        <div className="rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <Field label="الأسماء (سطر لكل شخص)" hint="يمكنك كتابة الاسم ثم رقم الهاتف ثم الفصل، مفصولة بفاصلة أو بمسافة تاب كما في إكسيل. الاسم وحده يكفي.">
            <textarea className={inputClass} rows={7} value={text} onChange={(e) => { setText(e.target.value); setFileRows(null); setPreview(null); setResults(null); }} placeholder={'مينا جرجس 01012345678\nمريم سمير'} />
          </Field>
          <Field label="أو اختر ملف إكسيل / CSV" hint="أول صف يمكن أن يكون عناوين الأعمدة: الاسم، الهاتف، الفصل.">
            <input type="file" accept=".xlsx,.csv,.txt" className={inputClass} onChange={(e) => void onFile(e.target.files?.[0])} />
          </Field>
          {fileRows ? <p className="mb-3 text-sm">تم قراءة الملف: {fileRows.length} صف.</p> : null}
          <Field label="الفصل" hint="يُطبَّق على كل من لم يُكتب له فصل في القائمة.">
            <select className={inputClass} value={classId} onChange={(e) => { setClassId(e.target.value); setPreview(null); }}>
              <option value="">{active === 'servants' ? 'بدون تكليف بفصل' : 'اختر…'}</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </Field>
          <button type="button" disabled={busy} className="rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => void doPreview()}>معاينة القائمة</button>
          {active ? (
            <p className="mt-3 text-sm opacity-80">
              عايز تجرّب؟ <button type="button" className="underline" onClick={downloadSample}>تحميل ملف تجريبي</button> (أسماء وهمية موزّعة على فصولك) أو{' '}
              <a href={encodeURI(`/samples/${SAMPLE_FILE[active]}.xlsx`)} download>نسخة إكسيل</a>. كلها بيانات مختلقة للتجربة فقط.
            </p>
          ) : null}
        </div>
      )}

      {preview ? (
        <div className="mt-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">المعاينة</h3>
          <p className="mb-3 text-sm" role="status">جاهز للإضافة: {okCount} · مكرر (سيُتخطى): {dupCount} · فيه مشكلة: {badCount}</p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr><th>#</th><th>الاسم</th><th>الهاتف</th><th>الفصل</th><th>الحالة</th></tr></thead>
              <tbody>
                {preview.map((p) => (
                  <tr key={p.line}>
                    <td>{p.line}</td>
                    <td>{p.name || '—'}</td>
                    <td dir="ltr">{p.phone ?? ''}</td>
                    <td>{p.classLabel ?? ''}</td>
                    <td>
                      <Badge tone={p.state === 'ok' ? 'ok' : p.state === 'duplicate' ? 'warn' : 'danger'}>{p.state === 'ok' ? 'سليم' : p.state === 'duplicate' ? 'مكرر' : 'مشكلة'}</Badge>
                      {p.notes.map((n) => <div key={n} className="text-xs opacity-80">{n}</div>)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <button type="button" disabled={busy || okCount === 0} className="mt-3 rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => void doImport()}>
            {busy ? 'جارٍ الإضافة…' : `إضافة ${okCount} ${okCount === 1 ? 'شخص' : 'أشخاص'}`}
          </button>
          {badCount > 0 ? <p className="mt-2 text-xs opacity-80">الصفوف التي فيها مشكلة لن تُضاف. صحّح القائمة وعاين من جديد، أو أضفها لاحقًا يدويًا.</p> : null}
        </div>
      ) : null}

      {results ? (
        <div className="mt-4 rounded-md border p-4" style={{ borderColor: 'var(--line)' }} data-testid="import-report">
          <h3 className="mb-2 font-bold">تقرير الإضافة</h3>
          <p role="status" className="mb-2">تمت إضافة {created} · تم تخطي {skipped} · لم يُضف {failed.length}</p>
          {failed.length > 0 ? (
            <ul className="text-sm">{failed.map((f) => <li key={f.line}>السطر {f.line} ({f.name || '—'}): {f.message}</li>)}</ul>
          ) : null}
          {active === 'servants' && created > 0 ? <p className="mt-2 text-sm">الخطوة التالية: المدير العام يفتح «الحسابات» ويضغط «نفّذ كل الطلبات» فتظهر ورقة الحسابات للطباعة.</p> : null}
        </div>
      ) : null}
    </section>
  );
}
