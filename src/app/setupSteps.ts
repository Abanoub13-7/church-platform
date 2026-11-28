import { useCallback, useEffect, useMemo, useState } from 'react';
import { ROLE_CODES } from '../modules/identity/domain/roles.ts';
import { useServices } from './AppProviders.tsx';
import { useSession } from './AuthContext.tsx';

/** خطوات «ابدأ من هنا». الحالة تُحسب من البيانات الفعلية في كل مرة (لا علامات يدوية). */
export type StepState = 'done' | 'todo' | 'later';
export interface SetupStep {
  id: string;
  title: string;
  hint: string;
  state: StepState;
  /** رابط لصفحة التنفيذ، أو run = إجراء تلقائي بزر داخل الصفحة. */
  to?: string;
  actionLabel: string;
  run?: 'auto-sunday-year';
}

const L = { secretary: 'أمين مدارس الأحد', dManager: 'مدير مدرسة الشمامسة' };

export function useSetupSteps(): { steps: SetupStep[] | null; reload: () => Promise<void> } {
  const s = useServices();
  const ctx = useSession();
  const session = ctx?.session ?? null;
  const roleKey = ctx?.profile.roles.map((r) => r.roleCode).join(',') ?? '';
  const roles = useMemo(() => (roleKey ? roleKey.split(',') : []), [roleKey]);
  const [steps, setSteps] = useState<SetupStep[] | null>(null);

  const reload = useCallback(async () => {
    if (!session) return;
    const out: SetupStep[] = [];
    const safe = async <T,>(f: () => Promise<T>, fallback: T): Promise<T> => { try { return await f(); } catch { return fallback; } };
    if (roles.includes(ROLE_CODES.CHURCH_GENERAL_MANAGER)) {
      const [assignments, pending] = await Promise.all([
        safe(() => s.roleAssignments.listAssignments(session), []),
        safe(() => s.accounts.listRequests(session, { status: 'pending' }), []),
      ]);
      const has = (label: string) => assignments.some((a) => a.roleLabel === label && a.status === 'active');
      out.push(
        { id: 'secretary', title: 'أنشئ حساب أمين مدارس الأحد', hint: 'اكتب اسمه فيتجهّز حسابه بكلمة مؤقتة تطبعها وتسلّمها له.', state: has(L.secretary) ? 'done' : 'todo', to: '/starter-accounts', actionLabel: 'إنشاء الحساب' },
        { id: 'dstaff', title: 'أنشئ حساب مدير الشمامسة ونائبه', hint: 'نفس الصفحة. اتركه فارغًا لو لسه مش محدد.', state: has(L.dManager) ? 'done' : 'todo', to: '/starter-accounts', actionLabel: 'إنشاء الحسابات' },
        { id: 'requests', title: 'نفّذ حسابات الخدام', hint: pending.length > 0 ? `يوجد ${pending.length} خادم منتظر حسابه، زر واحد ينفّذهم كلهم.` : 'بعد ما الأمين يضيف الخدام تظهر هنا طلباتهم.', state: pending.length > 0 ? 'todo' : 'later', to: '/starter-accounts', actionLabel: 'نفّذ كل الطلبات' },
      );
    }
    if (roles.includes(ROLE_CODES.SUNDAY_SCHOOL_SECRETARY)) {
      const [years, classes, requests, people] = await Promise.all([
        safe(() => s.sundaySchoolYears.listYears(session), []),
        safe(() => s.sundaySchoolStructure.listClasses(session), []),
        safe(() => s.accounts.listRequests(session), []),
        safe(() => s.persons.searchPersons(session, { status: 'active' }), []),
      ]);
      const hasYear = years.some((y) => y.status === 'active');
      const hasClass = classes.some((c) => c.status === 'active');
      out.push(
        { id: 'year', title: 'جهّز المراحل والسنة الدراسية', hint: 'زر واحد يجهّز المراحل الخمس ويفتح السنة الدراسية الحالية.', state: hasYear ? 'done' : 'todo', actionLabel: 'جهّز تلقائيًا', run: 'auto-sunday-year' },
        { id: 'classes', title: 'أضف الفصول', hint: 'اختر المرحلة واكتب اسم الفصل. تقدر تضيف فصولًا أخرى في أي وقت.', state: hasClass ? 'done' : hasYear ? 'todo' : 'later', to: '/sunday-school', actionLabel: 'إضافة فصول' },
        { id: 'servants', title: 'أضف الخدام', hint: 'الصق أسماء الخدام مرة واحدة، والمدير العام يجهّز لهم حساباتهم.', state: requests.length > 0 ? 'done' : hasClass ? 'todo' : 'later', to: '/import', actionLabel: 'إضافة الخدام' },
        { id: 'served', title: 'أضف المخدومين', hint: 'الصق الأسماء أو ارفع ملف إكسيل واختر الفصل.', state: people.length > 0 ? 'done' : hasClass ? 'todo' : 'later', to: '/import', actionLabel: 'إضافة المخدومين' },
        { id: 'meetings', title: 'ولّد اجتماعات السنة', hint: 'اختر يوم الاجتماع والفترة فتتجهّز كل الاجتماعات.', state: 'later', to: '/sunday-school-meetings', actionLabel: 'فتح الاجتماعات' },
      );
    }
    if (roles.includes(ROLE_CODES.DEACONS_SCHOOL_MANAGER)) {
      const [years, classes] = await Promise.all([
        safe(() => s.deaconStructure.listYears(session), []),
        safe(() => s.deaconStructure.listClasses(session), []),
      ]);
      const year = years.find((y) => y.status === 'active');
      let deacons = 0;
      if (year) for (const c of classes) deacons += (await safe(() => s.deaconRegistry.listDeacons(session, c.id, year.id), [])).length;
      const ready = !!year && classes.length > 0;
      out.push(
        { id: 'dyear', title: 'جهّز سنة وفصول الشمامسة', hint: 'أنشئ السنة وفعّلها وأضف الفصول.', state: ready ? 'done' : 'todo', to: '/deacons', actionLabel: 'فتح مدرسة الشمامسة' },
        { id: 'deacons', title: 'أضف الشمامسة', hint: 'الصق الأسماء مرة واحدة واختر الفصل.', state: deacons > 0 ? 'done' : ready ? 'todo' : 'later', to: '/import', actionLabel: 'إضافة الشمامسة' },
        { id: 'codes', title: 'سلّم كود الدخول لكل شماس', hint: 'من صفحة مدرسة الشمامسة، بطاقة الدخول لكل شماس.', state: 'later', to: '/deacons', actionLabel: 'فتح مدرسة الشمامسة' },
      );
    }
    setSteps(out);
  }, [session, roles, s]);
  useEffect(() => { void reload(); }, [reload]);
  return { steps, reload };
}
