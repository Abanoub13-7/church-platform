import type { ReactNode } from 'react';

/** النص مطابق لحدود المرحلة المحلية (Architecture §2.7): لا ادعاء مزامنة ولا مصادقة مركزية. */
export const LOCAL_MODE_NOTICE =
  'هذه نسخة محلية: البيانات محفوظة في هذا المتصفح على هذا الجهاز فقط، بلا مزامنة بين الأجهزة وبلا مصادقة مركزية. ' +
  'سجل النشاط المحلي لا يقاوم التلاعب خارج التطبيق، ولا يوجد نسخ احتياطي تلقائي: أنشئ نسخًا مشفّرة دورية من صفحة «النسخ الاحتياطي والاستعادة» (للمدير العام)، فمسح بيانات المتصفح يعني فقدان البيانات ما لم توجد نسخة.';

function toggleMenu(open?: boolean) {
  const el = document.documentElement;
  el.classList.toggle('menu-open', open ?? !el.classList.contains('menu-open'));
}
export { toggleMenu };

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div dir="rtl" className="min-h-screen">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">✝</span>
            <div>
              <div className="brand-title">منصة إدارة خدمات الكنيسة</div>
              <div className="brand-sub">مدارس الأحد ومدرسة الشمامسة</div>
            </div>
          </div>
          <button type="button" className="menu-btn" aria-label="القائمة" onClick={() => toggleMenu()}>☰</button>
        </div>
      </header>
      <div className="local-note">
        <details>
          <summary>نسخة محلية: البيانات على هذا الجهاز فقط (اضغط للتفاصيل)</summary>
          <p className="mt-1">{LOCAL_MODE_NOTICE}</p>
        </details>
      </div>
      <main className="app-main">{children}</main>
    </div>
  );
}
