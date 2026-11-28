import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { useSetupSteps, type SetupStep } from '../setupSteps.ts';
import { Badge, EmptyState, ErrorBox } from './formParts.tsx';

/** السنة الدراسية الكنسية تبدأ في سبتمبر: من يوليو فصاعدًا نفتح سنة تبدأ هذا العام، وقبله السنة الجارية. */
export function currentAcademicYear(now: Date): { label: string; startDate: string } {
  const y = now.getMonth() >= 6 ? now.getFullYear() : now.getFullYear() - 1;
  return { label: `${y}/${y + 1}`, startDate: `${y}-09-01` };
}

const STATE_LABEL = { done: 'تم', todo: 'الخطوة التالية', later: 'بعد ذلك' } as const;

export function StepCard({ step, index, onRun, busy }: { step: SetupStep; index: number; onRun: (s: SetupStep) => void; busy: boolean }) {
  return (
    <li className="rounded-md border p-4" style={{ borderColor: step.state === 'todo' ? 'var(--accent)' : 'var(--line)' }}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="font-bold">{index + 1}. {step.title}</span>
        <Badge tone={step.state === 'done' ? 'ok' : step.state === 'todo' ? 'warn' : 'neutral'}>{STATE_LABEL[step.state]}</Badge>
      </div>
      <p className="mb-2 text-sm opacity-80">{step.hint}</p>
      {step.state !== 'done' ? (
        step.run ? (
          <button type="button" disabled={busy} className="rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => onRun(step)}>{busy ? 'جارٍ التجهيز…' : step.actionLabel}</button>
        ) : step.to ? (
          <Link to={step.to} className="inline-block rounded-md border px-4 py-2 font-medium no-underline" style={{ borderColor: 'var(--accent)' }}>{step.actionLabel}</Link>
        ) : null
      ) : step.to ? <Link to={step.to} className="text-sm">فتح</Link> : null}
    </li>
  );
}

/** «ابدأ من هنا»: خطوات الإعداد حسب الدور، وحالتها من البيانات الفعلية. */
export function StartPage() {
  const { sundaySchoolStructure, sundaySchoolYears } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const { steps, reload } = useSetupSteps();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  if (!ctx) return null;

  async function run(step: SetupStep) {
    if (step.run !== 'auto-sunday-year' || !ctx) return;
    setBusy(true); setError(null); setInfo(null);
    try {
      await sundaySchoolStructure.ensureSeeded(ctx.session);
      const years = await sundaySchoolYears.listYears(ctx.session);
      if (!years.some((y) => y.status === 'active')) {
        const draft = years.find((y) => y.status === 'draft');
        const year = draft ?? (await sundaySchoolYears.createYear(ctx.session, currentAcademicYear(new Date())));
        await sundaySchoolYears.activateYear(ctx.session, year.id);
      }
      setInfo('تم تجهيز المراحل والسنة الدراسية.');
      await reload();
    } catch (e) { setError(reportError(e)); } finally { setBusy(false); }
  }

  return (
    <section>
      <h2 className="mb-1 text-lg font-bold">ابدأ من هنا</h2>
      <p className="mb-3 text-sm opacity-80">اتبع الخطوات بالترتيب. كل خطوة تتحول إلى «تم» تلقائيًا بمجرد ما تخلصها.</p>
      <ErrorBox message={error} />
      {info ? <p className="mb-3 text-sm" role="status">{info}</p> : null}
      {steps === null ? <p>جارٍ التحميل…</p> : steps.length === 0 ? <EmptyState title="لا توجد خطوات إعداد لدورك." hint="افتح الصفحات من القائمة." /> : (
        <ol className="grid gap-3">{steps.map((s, i) => <StepCard key={s.id} step={s} index={i} busy={busy} onRun={(x) => void run(x)} />)}</ol>
      )}
    </section>
  );
}
