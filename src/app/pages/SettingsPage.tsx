import { useEffect, useState, type FormEvent } from 'react';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

/** N15: رمز البلد الافتراضي. التغيير يعيد حساب normalizedValue فقط ولا يمس الأرقام الأصلية. */
export function SettingsPage() {
  const { callingCode } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const [current, setCurrent] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { callingCode.get().then((c) => { setCurrent(c); setValue(c); }).catch((e: unknown) => setError(reportError(e))); }, [callingCode, reportError]);
  if (!ctx) return null;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!ctx) return;
    setError(null); setMsg(null);
    try {
      const r = await callingCode.change(ctx.session, value);
      setCurrent(r.current);
      setMsg(`تم التغيير إلى ${r.current}. أُعيد تطبيع ${r.renormalized} رقمًا${r.skipped ? ` وتعذّر تطبيع ${r.skipped}` : ''}. الأرقام الأصلية لم تتغير.`);
    } catch (err) { setError(reportError(err)); }
  }
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">الإعدادات</h2>
      <form onSubmit={submit}>
        <ErrorBox message={error} />
        {msg ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{msg}</p> : null}
        <Field label="رمز البلد الافتراضي" hint={`الحالي: ${current ?? '…'} — يُستخدم لمطابقة الأرقام المحلية بالدولية.`}><input className={inputClass} dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} required /></Field>
        <SubmitButton busy={false}>حفظ</SubmitButton>
      </form>
    </section>
  );
}
