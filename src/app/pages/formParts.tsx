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

export function ErrorBox({ message }: { message: string | null }) {
  if (!message) return null;
  return <p role="alert" className="mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">{message}</p>;
}

export function SubmitButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" disabled={busy} className="w-full rounded-md px-4 py-2 font-medium text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}>
      {busy ? 'جارٍ التنفيذ…' : children}
    </button>
  );
}
