import { useCallback, useEffect, useMemo, useState } from 'react';
import type { SundaySchoolClass, SundaySchoolStage } from '../../modules/sunday-school/domain/structure.ts';
import { FOLLOWUP_TYPES, type FollowUpType, type SundaySchoolFollowUp } from '../../modules/sunday-school/domain/followups.ts';
import type { PendingFollowUp } from '../../modules/sunday-school/application/followupService.ts';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';
import { enableLocalNotifications, notifyLocal, notifyState, type NotifyState } from '../localNotifications.ts';

/** افتقاد مدارس الأحد: قائمة الغائبين المنتظرين، تسجيل افتقاد، وسجل الفصل. */
export function SundaySchoolFollowUpPage() {
  const { sundaySchoolStructure: structure, sundaySchoolFollowUps: followUps, persons } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roleCodes = ctx?.profile.roles.map((r) => r.roleCode) ?? [];
  // المدير العام اطلاع فقط؛ الكتابة مرفوضة في الخدمة أيضًا.
  const canRecord = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY) || roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SERVANT);
  const [stages, setStages] = useState<SundaySchoolStage[]>([]);
  const [classes, setClasses] = useState<SundaySchoolClass[]>([]);
  const [people, setPeople] = useState<{ id: string; fullName: string }[]>([]);
  const [classId, setClassId] = useState('');
  const [pending, setPending] = useState<PendingFollowUp[]>([]);
  const [history, setHistory] = useState<SundaySchoolFollowUp[]>([]);
  const [form, setForm] = useState<Record<string, { date: string; type: FollowUpType; note: string }>>({});
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notif, setNotif] = useState<NotifyState>(notifyState());

  const personName = useMemo(() => {
    const map = new Map(people.map((p) => [p.id, p.fullName]));
    return (id: string) => map.get(id) ?? id;
  }, [people]);
  const stageName = (id: string) => stages.find((s) => s.id === id)?.name ?? '';

  const load = useCallback(async () => {
    if (!session) return;
    try {
      const [st, cl, pp] = await Promise.all([structure.listStages(session), structure.listClasses(session), persons.searchPersons(session, { status: 'active' })]);
      setStages(st); setClasses(cl.filter((c) => c.status === 'active')); setPeople(pp); setError(null);
    } catch (e) { setError(reportError(e)); }
  }, [session, structure, persons, reportError]);
  useEffect(() => { void load(); }, [load]);

  const loadClass = useCallback(async (cid: string) => {
    if (!session || !cid) { setPending([]); setHistory([]); return; }
    try {
      const [p, h] = await Promise.all([followUps.pendingFollowUps(session, cid), followUps.listFollowUps(session, cid)]);
      setPending(p); setHistory(h); setError(null);
      if (p.length > 0) notifyLocal('افتقاد مدارس الأحد', `${p.length} في انتظار الافتقاد في هذا الفصل.`);
    } catch (e) { setError(reportError(e)); setPending([]); setHistory([]); }
  }, [session, followUps, reportError]);
  useEffect(() => { void loadClass(classId); }, [classId, loadClass]);

  if (!ctx || !session) return null;
  const today = new Date().toISOString().slice(0, 10);
  const get = (pid: string) => form[pid] ?? { date: today, type: 'call' as FollowUpType, note: '' };
  const set = (pid: string, patch: Partial<{ date: string; type: FollowUpType; note: string }>) => setForm({ ...form, [pid]: { ...get(pid), ...patch } });

  const record = async (pid: string) => {
    const f = get(pid);
    setBusy(true); setInfo(null); setError(null);
    try {
      await followUps.recordFollowUp(session, { classId, personId: pid, date: f.date, type: f.type, note: f.note });
      setInfo('تم تسجيل الافتقاد.');
      await loadClass(classId);
    } catch (e) { setError(reportError(e)); } finally { setBusy(false); }
  };

  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">افتقاد مدارس الأحد</h2>
      <p className="mb-3 text-sm opacity-70">من غاب في اجتماع مكتمل (دون اعتذار) يظهر هنا حتى يُسجَّل له افتقاد بتاريخ لا يسبق آخر غياب.</p>
      <ErrorBox message={error} />
      {notif === 'default' ? (
        <button type="button" className="mb-3 rounded-md border px-3 py-1 text-sm" onClick={() => void enableLocalNotifications().then(setNotif)}>تفعيل التنبيهات على هذا الجهاز</button>
      ) : null}
      {info ? <p className="mb-3 text-sm" role="status">{info}</p> : null}
      <div className="mb-4 max-w-md">
        <Field label="الفصل">
          <select className={inputClass} value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">اختر…</option>
            {classes.map((c) => <option key={c.id} value={c.id}>{stageName(c.stageId)} — {c.name}</option>)}
          </select>
        </Field>
      </div>
      {classId ? (
        <>
          <h3 className="mb-2 font-bold">في انتظار الافتقاد ({pending.length})</h3>
          {pending.length === 0 ? <p className="mb-4 text-sm opacity-70">لا أحد في انتظار الافتقاد.</p> : (
            <ul className="mb-6 space-y-3">
              {pending.map((p) => {
                const f = get(p.personId);
                return (
                  <li key={p.personId} className="rounded-md border p-3" style={{ borderColor: 'var(--line)' }} data-testid="pending-row">
                    <p className="mb-2">{personName(p.personId)} — آخر غياب {p.lastAbsenceDate} ({p.absenceCount} مرة)</p>
                    {canRecord ? <div className="grid gap-2 sm:grid-cols-4">
                      <Field label="التاريخ"><input type="date" className={inputClass} value={f.date} onChange={(e) => set(p.personId, { date: e.target.value })} /></Field>
                      <Field label="النوع">
                        <select className={inputClass} value={f.type} onChange={(e) => set(p.personId, { type: e.target.value as FollowUpType })}>
                          {FOLLOWUP_TYPES.map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}
                        </select>
                      </Field>
                      <Field label="ملاحظة (اختياري)"><input className={inputClass} value={f.note} onChange={(e) => set(p.personId, { note: e.target.value })} /></Field>
                      <div className="flex items-end">
                        <button type="button" disabled={busy} className="rounded-md px-4 py-2 text-white disabled:opacity-60" style={{ background: 'var(--accent)' }} onClick={() => void record(p.personId)}>تسجيل الافتقاد</button>
                      </div>
                    </div> : null}
                  </li>
                );
              })}
            </ul>
          )}
          <h3 className="mb-2 font-bold">سجل الافتقاد</h3>
          {history.length === 0 ? <p className="text-sm opacity-70">لا سجل بعد.</p> : (
            <ul className="ms-4 list-disc text-sm">
              {history.map((h) => <li key={h.id}>{h.date} — {personName(h.personId)} — {FOLLOWUP_TYPES.find((t) => t.code === h.type)?.label}{h.note ? ` — ${h.note}` : ''}</li>)}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}
