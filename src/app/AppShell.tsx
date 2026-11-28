import type { ReactNode } from 'react';

/** النص مطابق لحدود المرحلة المحلية (Architecture §2.7): لا ادعاء مزامنة ولا مصادقة مركزية. */
export const LOCAL_MODE_NOTICE =
  'هذه نسخة محلية: البيانات محفوظة في هذا المتصفح على هذا الجهاز فقط، بلا مزامنة بين الأجهزة وبلا مصادقة مركزية. ' +
  'سجل النشاط المحلي لا يقاوم التلاعب خارج التطبيق، ولا يوجد نسخ احتياطي تلقائي: أنشئ نسخًا مشفّرة دورية من صفحة «النسخ الاحتياطي والاستعادة» (للمدير العام)، فمسح بيانات المتصفح يعني فقدان البيانات ما لم توجد نسخة.';

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div dir="rtl" className="mx-auto min-h-screen max-w-3xl px-4 pb-12">
      <header className="no-print flex items-baseline justify-between border-b py-4" style={{ borderColor: 'var(--line)' }}>
        <h1 className="text-xl font-bold" style={{ color: 'var(--accent)' }}>منصة إدارة خدمات الكنيسة</h1>
        <span className="text-sm opacity-70">المراحل 1–3 — الأساس والهوية والنسخ الاحتياطي</span>
      </header>
      <aside role="note" className="no-print my-4 rounded-md border px-4 py-3 text-sm leading-7" style={{ borderColor: 'var(--accent)', background: 'var(--card)' }}>
        {LOCAL_MODE_NOTICE}
      </aside>
      <main>{children}</main>
    </div>
  );
}
