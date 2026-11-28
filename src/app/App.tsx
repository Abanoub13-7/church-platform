import { useEffect } from 'react';
import { BrowserRouter, NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { ROLE_CODES } from '../modules/identity/domain/roles.ts';
import { AppProviders } from './AppProviders.tsx';
import { AuthProvider, useAuth } from './AuthContext.tsx';
import { AppShell, toggleMenu } from './AppShell.tsx';
import { BackupPage } from './pages/BackupPage.tsx';
import { AssignmentsPage } from './pages/AssignmentsPage.tsx';
import { AccountRequestsPage } from './pages/AccountRequestsPage.tsx';
import { BootstrapPage } from './pages/BootstrapPage.tsx';
import { ChangePasswordPage } from './pages/ChangePasswordPage.tsx';
import { CorrectionsPage } from './pages/CorrectionsPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { MergePage } from './pages/MergePage.tsx';
import { PersonsPage } from './pages/PersonsPage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { StatusPage } from './pages/StatusPage.tsx';
import { SundaySchoolPage } from './pages/SundaySchoolPage.tsx';
import { SundaySchoolMeetingsPage } from './pages/SundaySchoolMeetingsPage.tsx';
import { SundaySchoolReportsPage } from './pages/SundaySchoolReportsPage.tsx';
import { SundaySchoolFollowUpPage } from './pages/SundaySchoolFollowUpPage.tsx';
import { DeaconsPage } from './pages/DeaconsPage.tsx';
import { BulkImportPage } from './pages/BulkImportPage.tsx';
import { StartPage } from './pages/StartPage.tsx';
import { StarterAccountsPage } from './pages/StarterAccountsPage.tsx';
import { DeaconCodePage } from './pages/DeaconCodePage.tsx';

/** روابط التنقل مجمّعة حسب الأدوار السارية (للعرض فقط؛ الصلاحية تُفرض في طبقة التطبيق من جديد). */
function Nav({ roleCodes, fullName, onLogout }: { roleCodes: string[]; fullName: string; onLogout: () => void }) {
  const { pathname } = useLocation();
  const gm = roleCodes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const secretary = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const deaconsManager = roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER);
  const deaconsStaff = deaconsManager || roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_DEPUTY);
  const servant = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SERVANT) || roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_SERVANT);
  const groups: { title: string; items: [string, string][] }[] = [{ title: 'الرئيسية', items: [['/', 'الرئيسية']] }];
  if (gm || secretary || deaconsManager) groups[0]!.items.push(['/start', 'ابدأ من هنا']);
  if (gm || secretary || servant) {
    groups.push({
      title: 'مدارس الأحد',
      items: [['/persons', 'الأشخاص'], ['/sunday-school', 'مدارس الأحد'], ['/sunday-school-meetings', 'الاجتماعات والحضور'], ['/sunday-school-followup', 'الافتقاد'], ['/sunday-school-reports', 'التقارير']],
    });
  }
  if (gm || deaconsStaff) groups.push({ title: 'مدرسة الشمامسة', items: [['/deacons', 'مدرسة الشمامسة']] });
  const main: [string, string][] = [];
  if (secretary || deaconsManager) main.push(['/import', 'إضافة قائمة بالجملة']);
  if (gm) main.push(['/starter-accounts', 'الحسابات']);
  if (main.length) groups.push({ title: 'الإدارة', items: main });
  // أدوات نادرة الاستخدام مطوية تحت «متقدم» كي لا تزحم القائمة.
  const advanced: [string, string][] = [];
  if (gm || secretary || deaconsManager) advanced.push(['/account-requests', 'طلبات الحسابات']);
  if (gm || secretary) advanced.push(['/corrections', 'التصحيحات']);
  if (gm) advanced.push(['/assignments', 'التكليفات والحسابات'], ['/merge', 'دمج الملفات'], ['/settings', 'الإعدادات'], ['/backup', 'النسخ الاحتياطي والاستعادة']);
  advanced.push(['/status', 'حالة النظام']);
  const link = ([to, label]: [string, string]) => (
    <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')} onClick={() => toggleMenu(false)}>{label}</NavLink>
  );
  return (
    <>
      <div className="nav-overlay" onClick={() => toggleMenu(false)} />
      <nav className="side-nav" aria-label="القائمة الرئيسية">
        {groups.map((g) => (
          <div key={g.title}>
            {g.title !== 'الرئيسية' ? <div className="nav-group-title">{g.title}</div> : null}
            {g.items.map(link)}
          </div>
        ))}
        <details className="adv" open={advanced.some(([to]) => to === pathname) || undefined}>
          <summary className="nav-group-title" style={{ cursor: 'pointer' }}>متقدم</summary>
          {advanced.map(link)}
        </details>
        <div className="nav-user">
          <div className="mb-1">{fullName}</div>
          <button type="button" className="w-full" onClick={onLogout}>تسجيل الخروج</button>
        </div>
      </nav>
    </>
  );
}

function Gate() {
  const { state, logout } = useAuth();
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname, state.phase]);
  if (pathname === '/deacon') return <div className="auth-card"><DeaconCodePage /></div>; // دخول الشماس بالكود: بلا حساب
  switch (state.phase) {
    case 'checking': return <p className="py-10 text-center opacity-70">جارٍ التحميل…</p>;
    case 'failed': return <p role="alert">{state.message}</p>;
    case 'bootstrap': return <div className="auth-card"><BootstrapPage /></div>;
    case 'login': return <div className="auth-card"><LoginPage /></div>;
    case 'authenticated':
      // N2: كلمة مرور مؤقتة ← لا شيء غير تغييرها (والخدمات ترفض أي عملية أخرى أيضًا).
      if (state.profile.mustChangePassword) return <div className="auth-card"><ChangePasswordPage forced /></div>;
      return (
        <div className="app-layout">
          <Nav roleCodes={state.profile.roles.map((r) => r.roleCode)} fullName={state.profile.fullName} onLogout={() => void logout()} />
          <div className="content">
          <Routes>
            <Route path="/start" element={<StartPage />} />
            <Route path="/import" element={<BulkImportPage />} />
            <Route path="/starter-accounts" element={<StarterAccountsPage />} />
            <Route path="/persons" element={<PersonsPage />} />
            <Route path="/sunday-school" element={<SundaySchoolPage />} />
            <Route path="/sunday-school-meetings" element={<SundaySchoolMeetingsPage />} />
            <Route path="/sunday-school-reports" element={<SundaySchoolReportsPage />} />
            <Route path="/sunday-school-followup" element={<SundaySchoolFollowUpPage />} />
            <Route path="/deacons" element={<DeaconsPage />} />
            <Route path="/account-requests" element={<AccountRequestsPage />} />
            <Route path="/corrections" element={<CorrectionsPage />} />
            <Route path="/assignments" element={<AssignmentsPage />} />
            <Route path="/merge" element={<MergePage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="/backup" element={<BackupPage />} />
            <Route path="/password" element={<ChangePasswordPage forced={false} />} />
            <Route path="/status" element={<StatusPage />} />
            <Route path="*" element={<HomePage />} />
          </Routes>
          </div>
        </div>
      );
  }
}

export function App() {
  return (
    <AppProviders>
      <AuthProvider>
        <BrowserRouter>
          <AppShell>
            <Gate />
          </AppShell>
        </BrowserRouter>
      </AuthProvider>
    </AppProviders>
  );
}
