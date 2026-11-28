import type { ReactNode } from 'react';

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="mb-3 block">
      <span className="mb-1 block text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs opacity-70">{hint}</span> : null}
    </label>
  );
}

export const inputClass = 'w-full rounded-md border bg-white px-3 py-2';

/** حالة فارغة موحّدة: أيقونة + جملة تشرح ما يلزم عمله. */
export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-dashed px-4 py-8 text-center" style={{ borderColor: 'var(--line)', background: 'var(--gold-soft)' }}>
      <p className="font-bold">{title}</p>
      {hint ? <p className="mt-1 text-sm opacity-75">{hint}</p> : null}
    </div>
  );
}

/** وسم حالة صغير ملوّن. */
export function Badge({ tone = 'neutral', children }: { tone?: 'ok' | 'warn' | 'danger' | 'neutral'; children: ReactNode }) {
  const colors = { ok: ['var(--ok-soft)', 'var(--ok)'], warn: ['var(--gold-soft)', '#8a5d12'], danger: ['var(--danger-soft)', 'var(--danger)'], neutral: ['#eef0f3', '#475467'] }[tone];
  return <span className="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold" style={{ background: colors[0], color: colors[1] }}>{children}</span>;
}

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>;
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" disabled={busy} className="w-full rounded-md px-4 py-2 font-medium text-white disabled:opacity-60"  style={{ background: 'var(--accent)' }}>
      {busy ? 'جارٍ التنفيذ…' : children}
    </button>
  );
}
