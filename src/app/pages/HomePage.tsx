import { Link } from 'react-router-dom';
import { useAuth } from '../AuthContext.tsx';

export function HomePage() {
  const { state, logout } = useAuth();
  if (state.phase !== 'authenticated') return null;
  const { profile } = state;
  return (
    <section>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">مرحبًا، {profile.fullName}</h2>
        <button type="button" onClick={() => void logout()} className="rounded-md border px-3 py-1 text-sm">تسجيل الخروج</button>
      </div>
      <dl className="mb-4 divide-y rounded-md border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
        <div className="flex justify-between px-4 py-2"><dt>اسم المستخدم</dt><dd dir="ltr" className="font-mono">{profile.username}</dd></div>
        <div className="px-4 py-2">
          <dt className="mb-1">الأدوار السارية</dt>
          <dd>{profile.roles.length === 0 ? 'لا توجد أدوار مكلَّف بها.' : (
            <ul className="list-disc pr-5">{profile.roles.map((r) => <li key={r.assignmentId}>{r.label}</li>)}</ul>
          )}</dd>
        </div>
      </dl>
      <p className="mb-4 text-sm opacity-80">
        جلستك تنتهي تلقائيًا بعد 30 دقيقة من عدم النشاط، وإعادة تحميل الصفحة تتطلب دخولًا جديدًا (نسخة محلية).
      </p>
      <Link to="/password" className="underline">تغيير كلمة المرور</Link>
    </section>
  );
}
