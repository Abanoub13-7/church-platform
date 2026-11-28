import { useState, type FormEvent } from 'react';
import { useAuth } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

/** N2: تُعرض إلزاميًا عند الدخول بكلمة مرور مؤقتة، وتُتاح لاحقًا من الصفحة الرئيسية. */
export function ChangePasswordPage({ forced }: { forced: boolean }) {
  const { changePassword, reportError } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (next !== confirm) { setError('تأكيد كلمة المرور لا يطابقها.'); return; }
    setBusy(true);
    try {
      await changePassword(current, next);
      setDone(true);
      setCurrent(''); setNext(''); setConfirm('');
    } catch (err) {
      setError(reportError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-2 text-lg font-bold">{forced ? 'يجب تغيير كلمة المرور المؤقتة' : 'تغيير كلمة المرور'}</h2>
      {forced ? <p className="mb-4 text-sm leading-7">دخلت بكلمة مرور مؤقتة حددها المدير العام. لا يمكنك متابعة العمل قبل اختيار كلمة مرور خاصة بك.</p> : null}
      {done ? <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">تم تغيير كلمة المرور.</p> : null}
      <form onSubmit={submit}>
        <ErrorBox message={error} />
        <Field label="كلمة المرور الحالية"><input className={inputClass} dir="ltr" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required /></Field>
        <Field label="كلمة المرور الجديدة" hint="10 أحرف على الأقل، وتختلف عن الحالية"><input className={inputClass} dir="ltr" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required /></Field>
        <Field label="تأكيد كلمة المرور الجديدة"><input className={inputClass} dir="ltr" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required /></Field>
        <SubmitButton busy={busy}>تغيير كلمة المرور</SubmitButton>
      </form>
    </section>
  );
}
