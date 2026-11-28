import { useState, type FormEvent } from 'react';
import { toUserMessage } from '../../shared/errors/appErrors.ts';
import { useAuth } from '../AuthContext.tsx';
import { ErrorBox, Field, SubmitButton, inputClass } from './formParts.tsx';

export function LoginPage() {
  const { login, state } = useAuth();
  const notice = state.phase === 'login' ? state.notice : undefined;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await login(username, password);
    } catch (err) {
      setError(toUserMessage(err));
      setPassword('');
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-4 text-lg font-bold">تسجيل الدخول</h2>
      <form onSubmit={submit}>
        {notice ? <p role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm">{notice}</p> : null}
        <ErrorBox message={error} />
        <Field label="اسم المستخدم"><input className={inputClass} dir="ltr" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required /></Field>
        <Field label="كلمة المرور"><input className={inputClass} dir="ltr" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required /></Field>
        <SubmitButton busy={busy}>دخول</SubmitButton>
      </form>
      <p className="mt-4 text-xs opacity-70">بعد 5 محاولات فاشلة يُقفل الحساب 15 دقيقة. هذا القفل محلي على هذا الجهاز.</p>
    </section>
  );
}
