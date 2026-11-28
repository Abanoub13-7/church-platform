import { useState, type FormEvent } from 'react';
import { toUserMessage } from '../../shared/errors/appErrors.ts';
import { useAuth } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

export function BootstrapPage() {
  const { bootstrap } = useAuth();
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [phone, setPhone] = useState('');
  const [callingCode, setCallingCode] = useState('+20');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) { setError('تأكيد كلمة المرور لا يطابقها.'); return; }
    setBusy(true);
    try {
      await bootstrap({ fullName, username, password, callingCode, ...(phone.trim() ? { phone } : {}) });
    } catch (err) {
      setError(toUserMessage(err));
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-2 text-lg font-bold">تهيئة النظام: حساب المدير العام</h2>
      <p className="mb-4 text-sm leading-7">
        تظهر هذه الشاشة مرة واحدة فقط. لا توجد استعادة لكلمة المرور في النسخة المحلية؛ احتفظ بها في مكان آمن.
        إن مُسحت بيانات المتصفح تعود هذه الشاشة وتُفقد البيانات.
      </p>
      <form onSubmit={submit}>
        <ErrorBox message={error} />
        <Field label="الاسم الكامل"><input className={inputClass} value={fullName} onChange={(e) => setFullName(e.target.value)} required /></Field>
        <Field label="اسم المستخدم" hint="3 إلى 50 حرفًا أو رقمًا أو (. _ -)"><input className={inputClass} dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></Field>
        <Field label="كلمة المرور" hint="10 أحرف على الأقل"><input className={inputClass} dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required /></Field>
        <Field label="تأكيد كلمة المرور"><input className={inputClass} dir="ltr" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required /></Field>
        <Field label="رمز البلد الافتراضي" hint="يُستخدم لمطابقة الأرقام المحلية والدولية (الافتراضي مصر +20). يغيّره المدير العام لاحقًا من الإعدادات."><input className={inputClass} dir="ltr" value={callingCode} onChange={(e) => setCallingCode(e.target.value)} inputMode="tel" required /></Field>
        <Field label="رقم الهاتف (اختياري)"><input className={inputClass} dir="ltr" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
        <SubmitButton busy={busy}>تهيئة النظام</SubmitButton>
      </form>
    </section>
  );
}
