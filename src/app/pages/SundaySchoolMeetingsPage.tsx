import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import type { PersonView } from '../../modules/identity/application/personService.ts';
import type { ServiceMembership } from '../../modules/identity/domain/service.ts';
import type { SundaySchoolClass, SundaySchoolStage, SundaySchoolYear } from '../../modules/sunday-school/domain/structure.ts';
import { ATTENDANCE_STATES, type AttendanceState, type SundaySchoolMeeting, type SundaySchoolMeetingReopenRequest } from '../../modules/sunday-school/domain/meetings.ts';
import type { GenerationPreview, GenerationScope } from '../../modules/sunday-school/application/meetingService.ts';
import type { AttendanceCounts } from '../../modules/sunday-school/application/attendanceService.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const MEETING_STATUS: Record<string, string> = { draft: 'مسودة', completed: 'مكتمل' };
const REOPEN_STATUS: Record<string, string> = { pending: 'بانتظار القرار', approved: 'مقبول', rejected: 'مرفوض' };

/** اجتماعات مدارس الأحد: التوليد بمعاينة، الإنشاء اليدوي، رصد الحضور (٣ حالات بلا نسب)، وطلبات إعادة الفتح. */
export function SundaySchoolMeetingsPage() {
  const { sundaySchoolStructure: structure, sundaySchoolMeetings: meetings, sundaySchoolAttendance: attendance, sundaySchoolReopen: reopen, sundaySchoolYears: years, sundaySchoolEnrollment: enrollment, persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roles = useMemo(() => ctx?.profile.roles.map((r) => r.roleCode) ?? [], [ctx]);
  const isSecretary = roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const isGm = roles.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const isServant = roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SERVANT);
  const canView = isSecretary || isGm || isServant;

  const [stages, setStages] = useState<SundaySchoolStage[]>([]);
  const [classes, setClasses] = useState<SundaySchoolClass[]>([]);
  const [activeYear, setActiveYear] = useState<SundaySchoolYear | null>(null);
  const [people, setPeople] = useState<PersonView[]>([]);
  const [classId, setClassId] = useState('');
  const [meetingList, setMeetingList] = useState<SundaySchoolMeeting[] | null>(null);
  const [openMeetingId, setOpenMeetingId] = useState<string | null>(null);
  const [members, setMembers] = useState<ServiceMembership[]>([]);
  const [records, setRecords] = useState<Record<string, AttendanceState>>({});
  const [counts, setCounts] = useState<AttendanceCounts | null>(null);
  const [reopenList, setReopenList] = useState<SundaySchoolMeetingReopenRequest[]>([]);
  const [allMeetings, setAllMeetings] = useState<SundaySchoolMeeting[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [genForm, setGenForm] = useState({ scopeKind: 'service', scopeId: '', weekday: '5', from: '', to: '', topic: '' });
  const [preview, setPreview] = useState<GenerationPreview | null>(null);
  const [manualForm, setManualForm] = useState({ date: '', topic: '' });
  const [reopenReason, setReopenReason] = useState('');
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});

  const personName = useMemo(() => {
    const map = new Map(people.map((p) => [p.id, p.fullName]));
    return (id: string) => map.get(id) ?? id;
  }, [people]);
  const className = useMemo(() => {
    const map = new Map(classes.map((c) => [c.id, c.name]));
    return (id: string) => map.get(id) ?? id;
  }, [classes]);
  const stageOf = (id: string) => stages.find((s) => s.id === id);
  const selectedClass = classes.find((c) => c.id === classId) ?? null;
  const serviceId = classes[0]?.serviceId ?? null;

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const [st, cl, yl, pp] = await Promise.all([
        structure.listStages(session),
        structure.listClasses(session),
        years.listYears(session),
        persons.searchPersons(session, { status: 'active' }),
      ]);
      setStages(st); setClasses(cl.filter((c) => c.status === 'active'));
      setActiveYear(yl.find((y) => y.status === 'active') ?? null);
      setPeople(pp);
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, structure, years, persons, reportError]);
  useEffect(() => { void load(); }, [load]);

  const loadMeetings = useCallback(async (cid: string) => {
    if (!session || !cid) { setMeetingList(null); return; }
    try { setMeetingList(await meetings.listMeetings(session, { classId: cid })); setError(null); }
    catch (e) { setMeetingList(null); setError(reportError(e)); }
  }, [session, meetings, reportError]);
  useEffect(() => { setOpenMeetingId(null); void loadMeetings(classId); }, [classId, loadMeetings]);

  const loadReopen = useCallback(async (sid: string) => {
    if (!session || !sid) { setReopenList([]); return; }
    try { setReopenList(await reopen.listReopenRequests(session, sid)); setError(null); }
    catch { setReopenList([]); }
  }, [session, reopen]);
  useEffect(() => {
    if (!session || !serviceId || !(isSecretary || isGm)) return;
    void loadReopen(serviceId);
    meetings.listMeetings(session, { serviceId }).then(setAllMeetings).catch(() => setAllMeetings([]));
  }, [session, serviceId, isSecretary, isGm, loadReopen, meetings]);

  const openMeeting = useCallback(async (m: SundaySchoolMeeting) => {
    if (!session) return;
    if (openMeetingId === m.id) { setOpenMeetingId(null); return; }
    setOpenMeetingId(m.id); setRecords({}); setCounts(null); setMembers([]); setReopenReason('');
    try {
      const view = await attendance.listAttendance(session, m.id);
      setRecords(Object.fromEntries(view.records.map((r) => [r.personId, r.state])));
      setCounts(view.counts);
      if (m.status === 'draft' && activeYear) setMembers(await enrollment.listClassMembers(session, m.classId, activeYear.id));
      setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, attendance, enrollment, activeYear, openMeetingId, reportError]);

  if (!ctx || !session || !canView) return null;
  const run = (fn: () => Promise<unknown>, ok: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true); setError(null); setNotice(null);
    try { await fn(); setNotice(ok); } catch (err) { setError(reportError(err)); } finally { setBusy(false); }
  };

  const buildScope = (): GenerationScope => {
    if (genForm.scopeKind === 'stage') return { kind: 'stage', stageId: genForm.scopeId };
    if (genForm.scopeKind === 'class') return { kind: 'class', classId: genForm.scopeId };
    return { kind: 'service' };
  };
  const genInput = () => ({ weekday: Number(genForm.weekday), from: genForm.from, to: genForm.to, scope: buildScope(), topic: genForm.topic || null });

  const mark = async (m: SundaySchoolMeeting, personId: string, state: AttendanceState) => {
    setError(null);
    try {
      await attendance.markAttendance(session, { meetingId: m.id, personId, state });
      setRecords((prev) => ({ ...prev, [personId]: state }));
      setCounts((await attendance.listAttendance(session, m.id)).counts);
    } catch (e) { setError(reportError(e)); }
  };

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">اجتماعات مدارس الأحد والحضور</h2>
      <ErrorBox message={error} />
      {notice ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{notice}</p> : null}

      {isSecretary && classes.length ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">توليد اجتماعات (بمعاينة)</h3>
          <form onSubmit={run(async () => { setPreview(await meetings.previewGeneration(session, genInput())); }, 'راجع المعاينة ثم أكّد التوليد.')}>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="النطاق">
                <select className={inputClass} value={genForm.scopeKind} onChange={(e) => { setGenForm({ ...genForm, scopeKind: e.target.value, scopeId: '' }); setPreview(null); }}>
                  <option value="service">الخدمة كلها</option>
                  <option value="stage">مرحلة</option>
                  <option value="class">فصل</option>
                </select>
              </Field>
              {genForm.scopeKind === 'stage' ? (
                <Field label="المرحلة">
                  <select required className={inputClass} value={genForm.scopeId} onChange={(e) => { setGenForm({ ...genForm, scopeId: e.target.value }); setPreview(null); }}>
                    <option value="">اختر…</option>
                    {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </Field>
              ) : null}
              {genForm.scopeKind === 'class' ? (
                <Field label="الفصل">
                  <select required className={inputClass} value={genForm.scopeId} onChange={(e) => { setGenForm({ ...genForm, scopeId: e.target.value }); setPreview(null); }}>
                    <option value="">اختر…</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{stageOf(c.stageId)?.name} — {c.name}</option>)}
                  </select>
                </Field>
              ) : null}
              <Field label="يوم الاجتماع">
                <select className={inputClass} value={genForm.weekday} onChange={(e) => { setGenForm({ ...genForm, weekday: e.target.value }); setPreview(null); }}>
                  {WEEKDAYS.map((w, i) => <option key={i} value={i}>{w}</option>)}
                </select>
              </Field>
              <Field label="من تاريخ"><input required type="date" className={inputClass} value={genForm.from} onChange={(e) => { setGenForm({ ...genForm, from: e.target.value }); setPreview(null); }} /></Field>
              <Field label="إلى تاريخ"><input required type="date" className={inputClass} value={genForm.to} onChange={(e) => { setGenForm({ ...genForm, to: e.target.value }); setPreview(null); }} /></Field>
              <Field label="موضوع (اختياري)"><input className={inputClass} value={genForm.topic} onChange={(e) => { setGenForm({ ...genForm, topic: e.target.value }); setPreview(null); }} /></Field>
            </div>
            <SubmitButton busy={busy}>معاينة التوليد</SubmitButton>
          </form>
          {preview ? (
            <div className="mt-3 rounded-md border p-3 text-sm" style={{ borderColor: 'var(--line)' }}>
              <p className="mb-1">سيُنشأ <strong>{preview.planned}</strong> اجتماعًا في {preview.dates.length} يومًا عبر {preview.classes.length} فصلًا.{preview.existing ? ` (${preview.existing} موجود مسبقًا سيُتخطّى)` : ''}</p>
              <p className="mb-2 opacity-70">{preview.dates.slice(0, 12).join('، ')}{preview.dates.length > 12 ? '…' : ''}</p>
              <button type="button" disabled={busy || preview.planned === 0} className="rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}
                onClick={() => {
                  setBusy(true); setError(null);
                  meetings.generateMeetings(session, genInput())
                    .then(async (r) => { setNotice(`تم التوليد: أُنشئ ${r.created} وتُخطّي ${r.skipped}.`); setPreview(null); await loadMeetings(classId); })
                    .catch((e: unknown) => setError(reportError(e)))
                    .finally(() => setBusy(false));
                }}>
                تأكيد التوليد
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
        <h3 className="mb-2 font-bold">اجتماعات الفصل</h3>
        {!classes.length ? <p className="text-sm opacity-70">لا فصول بعد. أنشئ المراحل والفصول من صفحة مدارس الأحد أولًا.</p> : (
          <>
            <Field label="الفصل">
              <select className={inputClass} value={classId} onChange={(e) => setClassId(e.target.value)}>
                <option value="">اختر…</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{stageOf(c.stageId)?.name} — {c.name}</option>)}
              </select>
            </Field>
            {selectedClass && !isGm ? (
              <form className="mt-3" onSubmit={run(async () => {
                await meetings.createManualMeeting(session, { classId, date: manualForm.date, topic: manualForm.topic || null });
                setManualForm({ date: '', topic: '' });
                await loadMeetings(classId);
              }, 'أُنشئ الاجتماع كمسودة.')}>
                <p className="mb-2 text-sm font-medium">إنشاء اجتماع يدوي</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="التاريخ"><input required type="date" className={inputClass} value={manualForm.date} onChange={(e) => setManualForm({ ...manualForm, date: e.target.value })} /></Field>
                  <Field label="موضوع (اختياري)"><input className={inputClass} value={manualForm.topic} onChange={(e) => setManualForm({ ...manualForm, topic: e.target.value })} /></Field>
                </div>
                <SubmitButton busy={busy}>إنشاء</SubmitButton>
              </form>
            ) : null}
            {meetingList === null && classId ? <p className="mt-3 text-sm opacity-70">لا صلاحية لعرض هذا الفصل.</p> : null}
            {meetingList && meetingList.length === 0 && classId ? <p className="mt-3 text-sm opacity-70">لا توجد اجتماعات لهذا الفصل بعد. الأمين يجهّزها من «توليد اجتماعات».</p> : null}
            {meetingList?.length ? (
              <ul className="mt-3 text-sm">
                {meetingList.map((m) => (
                  <li key={m.id} className="mb-2 rounded-md border p-2" style={{ borderColor: 'var(--line)' }}>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" className="underline" onClick={() => void openMeeting(m)}>{m.date} ({WEEKDAYS[new Date(`${m.date}T00:00:00`).getDay()]})</button>
                      <span>{MEETING_STATUS[m.status]}</span>
                      {m.topic ? <span className="opacity-70">— {m.topic}</span> : null}
                      {m.generationBatchId ? <span className="opacity-50">(مولَّد)</span> : null}
                    </div>
                    {openMeetingId === m.id ? (
                      <div className="mt-2 border-t pt-2" style={{ borderColor: 'var(--line)' }}>
                        {counts ? <p className="mb-2">حاضر: {counts.present} — غائب: {counts.absent} — معتذر: {counts.apologized}</p> : null}
                        {m.status === 'draft' ? (
                          <>
                            {!activeYear ? <p className="text-sm opacity-70">لا سنة نشطة؛ الرصد يتطلب سنة مفعّلة.</p> : null}
                            <ul>
                              {members.map((mem) => (
                                <li key={mem.id} className="mb-1 flex flex-wrap items-center gap-2">
                                  <span className="min-w-32">{personName(mem.personId)}</span>
                                  {ATTENDANCE_STATES.map((s) => (
                                    <button key={s.code} type="button"
                                      className={`rounded-md border px-2 py-1 ${records[mem.personId] === s.code ? 'text-white' : ''}`}
                                      style={{ borderColor: 'var(--line)', background: records[mem.personId] === s.code ? 'var(--accent)' : 'transparent' }}
                                      onClick={() => void mark(m, mem.personId, s.code)}>
                                      {s.label}
                                    </button>
                                  ))}
                                </li>
                              ))}
                            </ul>
                            {!isGm ? (
                              <button type="button" disabled={busy} className="mt-2 rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}
                                onClick={() => {
                                  setBusy(true); setError(null);
                                  meetings.completeMeeting(session, m.id)
                                    .then(async () => { setNotice('اكتمل الاجتماع. التعديل بعد ذلك بطلب إعادة فتح.'); setOpenMeetingId(null); await loadMeetings(classId); })
                                    .catch((e: unknown) => setError(reportError(e)))
                                    .finally(() => setBusy(false));
                                }}>
                                إتمام الاجتماع
                              </button>
                            ) : null}
                          </>
                        ) : (
                          <>
                            {records && Object.keys(records).length ? (
                              <ul className="ms-4 list-disc">
                                {Object.entries(records).map(([pid, st]) => <li key={pid}>{personName(pid)} — {ATTENDANCE_STATES.find((s) => s.code === st)?.label}</li>)}
                              </ul>
                            ) : <p className="opacity-70">لا سجلات حضور.</p>}
                            {isServant ? (
                              <form className="mt-2" onSubmit={run(async () => { await reopen.requestReopen(session, { meetingId: m.id, reason: reopenReason }); setReopenReason(''); if (serviceId) await loadReopen(serviceId); }, 'أُرسل طلب إعادة الفتح لأمين الخدمة.')}>
                                <div className="grid gap-3 sm:grid-cols-2">
                                  <Field label="سبب طلب إعادة الفتح"><input required className={inputClass} value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} /></Field>
                                </div>
                                <SubmitButton busy={busy}>طلب إعادة فتح</SubmitButton>
                              </form>
                            ) : null}
                          </>
                        )}
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : meetingList ? <p className="mt-3 text-sm opacity-70">لا اجتماعات لهذا الفصل بعد.</p> : null}
          </>
        )}
      </div>

      {(isSecretary || isGm) && reopenList.length ? (
        <div className="mb-6 rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <h3 className="mb-2 font-bold">طلبات إعادة الفتح</h3>
          <ul className="text-sm">
            {reopenList.map((r) => {
              const m = allMeetings.find((x) => x.id === r.meetingId) ?? meetingList?.find((x) => x.id === r.meetingId);
              return (
                <li key={r.id} className="mb-2 rounded-md border p-2" style={{ borderColor: 'var(--line)' }}>
                  <p>الفصل: {m ? className(m.classId) : r.meetingId}{m ? ` — اجتماع ${m.date}` : ''}</p>
                  <p>مقدم الطلب: {personName(r.requestedBy)} — الحالة: {REOPEN_STATUS[r.status]}</p>
                  <p className="opacity-80">السبب: {r.reason}</p>
                  {r.status === 'pending' && isSecretary ? (
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      <button type="button" className="rounded-md px-3 py-1 text-white" style={{ background: 'var(--accent)' }}
                        onClick={() => { setError(null); reopen.decideReopen(session, { requestId: r.id, approve: true }).then(async () => { setNotice('قُبل الطلب وعاد الاجتماع مسودة.'); if (serviceId) await loadReopen(serviceId); await loadMeetings(classId); }).catch((e: unknown) => setError(reportError(e))); }}>
                        قبول
                      </button>
                      <input className={inputClass} placeholder="سبب الرفض" value={rejectReason[r.id] ?? ''} onChange={(e) => setRejectReason({ ...rejectReason, [r.id]: e.target.value })} />
                      <button type="button" className="rounded-md border px-3 py-1" style={{ borderColor: 'var(--line)' }}
                        onClick={() => { setError(null); reopen.decideReopen(session, { requestId: r.id, approve: false, decisionReason: rejectReason[r.id] ?? '' }).then(async () => { setNotice('رُفض الطلب.'); if (serviceId) await loadReopen(serviceId); }).catch((e: unknown) => setError(reportError(e))); }}>
                        رفض
                      </button>
                    </div>
                  ) : null}
                  {r.status === 'rejected' && r.decisionReason ? <p className="opacity-70">سبب الرفض: {r.decisionReason}</p> : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
