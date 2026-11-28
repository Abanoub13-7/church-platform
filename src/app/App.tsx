import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom';
import { ROLE_CODES } from '../modules/identity/domain/roles.ts';
import { AppProviders } from './AppProviders.tsx';
import { AuthProvider, useAuth } from './AuthContext.tsx';
import { AppShell } from './AppShell.tsx';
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
import { DeaconCodePage } from './pages/DeaconCodePage.tsx';

/** روابط التنقل حسب الأدوار السارية (للعرض فقط؛ الصلاحية تُفرض في طبقة التطبيق من جديد). */
function Nav({ roleCodes }: { roleCodes: string[] }) {
  const gm = roleCodes.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER);
  const secretary = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY);
  const deaconsManager = roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER);
  const deaconsStaff = deaconsManager || roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_DEPUTY);
  const servant = roleCodes.includes(ROLE_CODES.SUNDAY_SCHOOL_SERVANT) || roleCodes.includes(ROLE_CODES.DEACONS_SCHOOL_SERVANT);
  const items: [string, string][] = [['/', 'الرئيسية']];
  if (gm || secretary || servant) items.push(['/persons', 'الأشخاص'], ['/sunday-school', 'مدارس الأحد'], ['/sunday-school-meetings', 'الاجتماعات والحضور'], ['/sunday-school-followup', 'الافتقاد'], ['/sunday-school-reports', 'التقارير']);
  if (gm || deaconsStaff) items.push(['/deacons', 'مدرسة الشمامسة']);
  if (gm || secretary || deaconsManager) items.push(['/account-requests', 'طلبات الحسابات']);
  if (gm || secretary) items.push(['/corrections', 'التصحيحات']);
  if (gm) items.push(['/assignments', 'التكليفات والحسابات'], ['/merge', 'دمج الملفات'], ['/settings', 'الإعدادات'], ['/backup', 'النسخ الاحتياطي والاستعادة']);
  items.push(['/status', 'حالة النظام']);
  return (
    <nav className="mb-4 flex flex-wrap gap-4 border-b pb-3 text-sm" style={{ borderColor: 'var(--line)' }}>
      {items.map(([to, label]) => <Link key={to} to={to} className="underline">{label}</Link>)}
    </nav>
  );
}

function Gate() {
  const { state } = useAuth();
  const { pathname } = useLocation();
  if (pathname === '/deacon') return <DeaconCodePage />; // دخول الشماس بالكود: بلا حساب
  switch (state.phase) {
    case 'checking': return <p>جارٍ التحميل…</p>;
    case 'failed': return <p role="alert" className="text-red-700">{state.message}</p>;
    case 'bootstrap': return <BootstrapPage />;
    case 'login': return <LoginPage />;
    case 'authenticated':
      // N2: كلمة مرور مؤقتة ← لا شيء غير تغييرها (والخدمات ترفض أي عملية أخرى أيضًا).
      if (state.profile.mustChangePassword) return <ChangePasswordPage forced />;
      return (
        <>
          <Nav roleCodes={state.profile.roles.map((r) => r.roleCode)} />
          <Routes>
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
        </>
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
