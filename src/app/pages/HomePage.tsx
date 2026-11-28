import { Link } from 'react-router-dom';
import { ROLE_CODES } from '../../modules/identity/domain/roles.ts';
import { useAuth } from '../AuthContext.tsx';
import { useSetupSteps } from '../setupSteps.ts';
import { Badge } from './formParts.tsx';

interface Tile { to: string; title: string; hint: string }

/** الرئيسية: ترحيب وبطاقات اختصار بحسب الأدوار السارية. */
export function HomePage() {
  const { state } = useAuth();
  const { steps } = useSetupSteps();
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
    );
  }
  if (gm || dStaff) tiles.push({ to: '/deacons', title: 'مدرسة الشمامسة', hint: 'السنوات والحضور والنتائج' });
  if (secretary || dManager) tiles.push({ to: '/import', title: 'إضافة قائمة بالجملة', hint: 'الصق أسماء أو ارفع ملف إكسيل' });
  if (gm) tiles.push({ to: '/starter-accounts', title: 'الحسابات', hint: 'إنشاء الحسابات وطباعة بياناتها' });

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

      {steps?.some((x) => x.state === 'todo') ? (() => {
        const next = steps.find((x) => x.state === 'todo')!;
        const doneCount = steps.filter((x) => x.state === 'done').length;
        return (
          <div className="mb-4 rounded-xl border p-4" style={{ borderColor: 'var(--accent)', background: 'var(--card)' }} data-testid="next-step">
            <p className="text-xs font-bold" style={{ color: 'var(--accent)' }}>الخطوة التالية ({doneCount} من {steps.length} تمت)</p>
            <p className="my-1 font-bold">{next.title}</p>
            <p className="mb-2 text-sm" style={{ color: 'var(--muted)' }}>{next.hint}</p>
            <Link to={next.run ? '/start' : next.to ?? '/start'} className="inline-block rounded-md px-4 py-2 font-medium text-white no-underline" style={{ background: 'var(--accent)' }}>ابدأ الآن</Link>
            <Link to="/start" className="ms-3 text-sm">كل الخطوات</Link>
          </div>
        );
      })() : null}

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
