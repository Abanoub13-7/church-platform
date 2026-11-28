import { Link } from 'react-router-dom';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import { useAuth } from '../AuthContext.tsx';
import { Badge } from './formParts.tsx';

interface Tile { to: string; title: string; hint: string }

/** الرئيسية: ترحيب وبطاقات اختصار بحسب الأدوار السارية. */
export function HomePage() {
  const { state } = useAuth();
  if (state.phase !== 'authenticated') return null;
  const { profile } = state;
  const codes = profile.roles.map((r) => r.roleCode);
  const gm = codes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const secretary = codes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const ssServant = codes.includes(ROLE_CODES.SUNDAY_SCHOOL_SERVANT);
  const dManager = codes.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER);
  const dStaff = dManager || codes.includes(ROLE_CODES.DEACONS_SCHOOL_DEPUTY);
  const tiles: Tile[] = [];
  if (gm || secretary || ssServant) {
    tiles.push(
      { to: '/sunday-school-meetings', title: 'الاجتماعات والحضور', hint: 'رصد الحضور وإتمام الاجتماع' },
      { to: '/sunday-school-followup', title: 'الافتقاد', hint: 'الغائبون المنتظرون ومتابعتهم' },
      { to: '/sunday-school-reports', title: 'التقارير', hint: 'أعداد الحضور بالفصل والخدمة' },
      { to: '/sunday-school', title: 'مدارس الأحد', hint: 'المراحل والفصول والقيد' },
      { to: '/persons', title: 'الأشخاص', hint: 'بيانات المخدومين والخدام' },
    );
  }
  if (gm || dStaff) tiles.push({ to: '/deacons', title: 'مدرسة الشمامسة', hint: 'السنوات والحضور والنتائج' });
  if (gm || secretary || dManager) tiles.push({ to: '/account-requests', title: 'طلبات الحسابات', hint: 'طلب أو تنفيذ حساب خادم' });
  if (gm) tiles.push({ to: '/assignments', title: 'التكليفات والحسابات', hint: 'تعيين الأدوار وإنشاء الحسابات' }, { to: '/backup', title: 'النسخ الاحتياطي', hint: 'نسخة مشفّرة واستعادة' });

  return (
    <section>
      <div className="mb-4 rounded-2xl p-5 text-white" style={{ background: 'linear-gradient(135deg, var(--accent), var(--accent-dark))' }}>
        <p className="text-sm opacity-80">مرحبًا</p>
        <h2 className="!mb-2 !text-white" style={{ fontSize: '1.5rem' }}>{profile.fullName}</h2>
        <div className="flex flex-wrap gap-2">
          {profile.roles.length === 0 ? <span className="text-sm opacity-90">لا توجد أدوار مكلَّف بها.</span> : profile.roles.map((r) => (
            <span key={r.assignmentId} className="rounded-full px-3 py-0.5 text-xs font-bold" style={{ background: 'rgba(255,255,255,.18)' }}>{r.label}</span>
          ))}
        </div>
      </div>

      {tiles.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {tiles.map((t) => (
            <Link key={t.to} to={t.to} aria-hidden="true" tabIndex={-1} className="home-tile rounded-xl border p-4 no-underline" style={{ borderColor: 'var(--line)', background: 'var(--card)', boxShadow: 'var(--shadow)', color: 'var(--ink)', borderInlineStart: '5px solid var(--gold)' }}>
              <div className="font-bold">{t.title}</div>
              <div className="text-sm" style={{ color: 'var(--muted)' }}>{t.hint}</div>
            </Link>
          ))}
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3 text-sm" style={{ color: 'var(--muted)' }}>
        <span>اسم المستخدم: <span dir="ltr" className="font-mono">{profile.username}</span></span>
        <Badge tone="neutral">تنتهي الجلسة بعد 30 دقيقة خمول</Badge>
        <Link to="/password" className="font-semibold">تغيير كلمة المرور</Link>
      </div>
    </section>
  );
}
