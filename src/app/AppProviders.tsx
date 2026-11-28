import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createAppServices, type AppServices } from '../config/compositionRoot.ts';
import { toUserMessage } from '../shared/errors/appErrors.ts';

type Boot = { phase: 'loading' } | { phase: 'ready'; firstRun: boolean } | { phase: 'failed'; message: string };

const ServicesContext = createContext<AppServices | null>(null);

export function useServices(): AppServices {
  const s = useContext(ServicesContext);
  if (!s) throw new Error('useServices خارج AppProviders');
  return s;
}

export function AppProviders({ children }: { children: ReactNode }) {
  const services = useMemo(() => createAppServices(), []);
  const [boot, setBoot] = useState<Boot>({ phase: 'loading' });

  useEffect(() => {
    let cancelled = false;
    services.initializer
      .ensureInitialized()
      .then((r) => { if (!cancelled) setBoot({ phase: 'ready', firstRun: r.firstRun }); })
      .catch((e: unknown) => { if (!cancelled) setBoot({ phase: 'failed', message: toUserMessage(e) }); });
    return () => { cancelled = true; };
  }, [services]);

  if (boot.phase === 'loading') return <p className="p-8 text-center">جارٍ تجهيز قاعدة البيانات المحلية…</p>;
  if (boot.phase === 'failed') {
    return (
      <div role="alert" className="m-6 rounded-lg border border-red-300 bg-red-50 p-4">
        <strong>تعذّر فتح قاعدة البيانات المحلية.</strong>
        <p className="mt-1">{boot.message}</p>
      </div>
    );
  }
  return <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>;
}
