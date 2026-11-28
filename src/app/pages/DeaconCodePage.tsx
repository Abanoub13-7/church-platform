import { useEffect, useState, type FormEvent } from 'react';
import qrcode from 'qrcode-generator';
import { useServices } from '../AppProviders.tsx';
import type { DeaconSelfView } from '../../modules/deacons/application/deaconCodeService.ts';
import { DeaconsBrand } from './DeaconsBrand.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';

export function QrSvg({ text }: { text: string }) {
  const qr = qrcode(0, 'M');
  qr.addData(text); qr.make();
  return <div role="img" aria-label="رمز QR" style={{ width: 160 }} dangerouslySetInnerHTML={{ __html: qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }) }} />;
}

/** دخول الشماس بالكود أو رمز QR (بلا حساب): يرى بياناته هو فقط. */
export function DeaconCodePage() {
  const { deaconCodes } = useServices();
  const [code, setCode] = useState('');
  const [view, setView] = useState<DeaconSelfView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async (credential: string) => {
    try { setView(await deaconCodes.lookup(credential)); setError(null); }
    catch (e) { setView(null); setError(e instanceof Error ? e.message : 'تعذر التحقق.'); }
  };
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('t');
    if (t) void run(t);
  }, []);

  const submit = (e: FormEvent) => { e.preventDefault(); void run(code); };
  return (
    <section>
      <DeaconsBrand size={72} className="mb-3" />
      <h2 className="mb-3 text-lg font-bold">دخول الشماس</h2>
      <ErrorBox message={error} />
      {!view ? (
        <form onSubmit={submit} className="max-w-sm">
          <Field label="كود الشماس (8 أرقام) أو امسح رمز QR">
            <input className={inputClass} inputMode="numeric" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
          <button type="submit" className="rounded-md px-4 py-2 text-white" style={{ background: 'var(--accent)' }}>دخول</button>
        </form>
      ) : (
        <div className="rounded-md border p-4" style={{ borderColor: 'var(--line)' }}>
          <p className="mb-2 font-bold">{view.fullName}</p>
          <p className="text-sm">{view.levelName ?? '—'} {view.className ? `— فصل ${view.className}` : ''} {view.yearLabel ? `— ${view.yearLabel}` : ''}</p>
          <p className="mt-2 text-sm">حاضر {view.present} — غائب {view.absent} — معتذر {view.apologized}</p>
          <p className="mt-2 text-sm">{view.result ? `النتيجة المعتمدة: ${view.result.outcome === 'passed' ? 'ناجح' : 'راسب'}${view.result.score !== null ? ` (${view.result.score} من 100)` : ''}` : 'النتيجة لم تُعتمد بعد.'}</p>
          <button type="button" className="mt-3 text-sm underline" onClick={() => { setView(null); setCode(''); }}>خروج</button>
        </div>
      )}
    </section>
  );
}
