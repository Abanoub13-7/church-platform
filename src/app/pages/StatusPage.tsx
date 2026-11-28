import { useEffect, useState } from 'react';
import type { SystemStatus } from '../../modules/platform-admin/application/systemStatusService.ts';
import { toUserMessage } from '../../shared/errors/appErrors.ts';
import { useServices } from '../AppProviders.tsx';

function mb(bytes: number | null): string {
  return bytes === null ? 'غير متاح' : `${(bytes / 1024 / 1024).toFixed(1)} ميجابايت`;
}

export function StatusPage() {
  const { status } = useServices();
  const [data, setData] = useState<SystemStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    status.getStatus().then(setData).catch((e: unknown) => setError(toUserMessage(e)));
  }, [status]);

  if (error) return <p role="alert" className="text-red-700">{error}</p>;
  if (!data) return <p>جارٍ التحميل…</p>;

  const rows: [string, string][] = [
    ['قاعدة البيانات', data.databaseName],
    ['إصدار المخطط', String(data.schemaVersion)],
    ['أحداث سجل النشاط', String(data.auditEventCount)],
    ['المساحة المستخدمة', mb(data.storage?.usageBytes ?? null)],
    ['الحصة المتاحة (تقدير المتصفح)', mb(data.storage?.quotaBytes ?? null)],
  ];
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold">حالة النظام</h2>
      <dl className="divide-y rounded-md border" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between px-4 py-2">
            <dt>{k}</dt>
            <dd className="font-mono" dir="ltr">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-sm opacity-70">قاعدة فارغة: لا بيانات تجريبية. وحدات الهوية والخدمات تُضاف في المراحل التالية.</p>
    </section>
  );
}
