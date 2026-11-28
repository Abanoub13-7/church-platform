import { useState, type FormEvent, type ReactNode } from 'react';
import type { CreatedBackup, RestorePreview, RestoreResult } from '../../modules/backup/application/backupService.ts';
import { BACKUP_FILE_EXTENSION, BACKUP_PASSWORD_RULES_TEXT } from '../../modules/backup/domain/backupFormat.ts';
import { TEXT_STORES } from '../../modules/backup/domain/backupStores.ts';
import { blobByteSource } from '../../shared/files/backupFiles.ts';
import { useServices } from '../AppProviders.tsx';
import { useAuth, useSession } from '../AuthContext.tsx';
import { ErrorBox, Field, inputClass } from './formParts.tsx';

const STORE_LABELS: Record<string, string> = {
  auditLogs: 'سجل التدقيق', appSettings: 'الإعدادات', fileMetadata: 'بيانات المرفقات', persons: 'الأشخاص', personContacts: 'وسائل الاتصال',
  userAccounts: 'الحسابات', accountCredentials: 'بيانات اعتماد الحسابات (مجزّأة)', services: 'الخدمات', serviceMemberships: 'العضويات',
  serviceRoleAssignments: 'تكليفات الأدوار', operationalAssignments: 'التكليفات التشغيلية', accountRequests: 'طلبات الحسابات',
  correctionRequests: 'طلبات التصحيح', personMerges: 'سجل دمج الأشخاص',
};
const CONFIRM_PHRASE = 'استبدال البيانات';
const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} ميجابايت` : `${Math.max(1, Math.round(n / 1024))} كيلوبايت`);
const fmtDate = (iso: string) => new Date(iso).toLocaleString('ar-EG');

function download(created: CreatedBackup): void {
  const url = URL.createObjectURL(created.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = created.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function Ok({ children }: { children: ReactNode }) {
  return <p role="status" className="mb-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">{children}</p>;
}

function CreatedInfo({ c }: { c: CreatedBackup }) {
  return (
    <div className="mb-3 text-sm leading-7">
      <div>الملف: <span dir="ltr">{c.fileName}</span> — {fmtSize(c.info.size)}</div>
      <div>تاريخ النسخة: {fmtDate(c.info.createdAt)} — إصدار قاعدة البيانات: v{c.info.schemaVersion} — تنسيق الملف: v{c.info.formatVersion} — المرفقات: {c.info.blobCount}</div>
    </div>
  );
}

function CreateSection() {
  const { backup } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreatedBackup | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ctx) return;
    setError(null); setCreated(null); setBusy(true);
    try {
      const c = await backup.createBackup(ctx.session, { password: pw, confirmPassword: pw2 });
      setCreated(c);
      download(c);
      setPw(''); setPw2('');
    } catch (err) { setError(reportError(err)); } finally { setBusy(false); }
  }
  return (
    <section className="mb-8">
      <h3 className="mb-2 font-bold">إنشاء نسخة احتياطية</h3>
      <p className="mb-3 text-sm leading-7">تشمل النسخة كل بيانات النظام والمرفقات وسجل التدقيق، مشفّرة (AES-256-GCM) بكلمة مرور تحددها أنت. {BACKUP_PASSWORD_RULES_TEXT}</p>
      <form onSubmit={submit}>
        <ErrorBox message={error} />
        <Field label="كلمة مرور التشفير"><input type="password" autoComplete="new-password" className={inputClass} value={pw} onChange={(e) => setPw(e.target.value)} required /></Field>
        <Field label="تأكيد كلمة المرور"><input type="password" autoComplete="new-password" className={inputClass} value={pw2} onChange={(e) => setPw2(e.target.value)} required /></Field>
        <button type="submit" disabled={busy} className="w-full rounded-md px-4 py-2 font-medium text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}>
          {busy ? 'جارٍ الإنشاء والتحقق من النسخة…' : 'إنشاء النسخة وتحميلها'}
        </button>
      </form>
      {created ? (
        <div className="mt-3">
          <Ok>أُنشئت النسخة وتم التحقق من قراءتها بالكامل. احتفظ بالملف وكلمة المرور في مكان آمن خارج هذا الجهاز.</Ok>
          <CreatedInfo c={created} />
          <button type="button" className="underline" onClick={() => download(created)}>إعادة تحميل الملف</button>
        </div>
      ) : null}
    </section>
  );
}

function RestoreSection() {
  const { backup } = useServices();
  const { reportError } = useAuth();
  const ctx = useSession();
  const [file, setFile] = useState<File | null>(null);
  const [filePw, setFilePw] = useState('');
  const [preview, setPreview] = useState<RestorePreview | null>(null);
  const [safety, setSafety] = useState<CreatedBackup | null>(null);
  const [spw, setSpw] = useState('');
  const [spw2, setSpw2] = useState('');
  const [ack, setAck] = useState(false);
  const [accPw, setAccPw] = useState('');
  const [phrase, setPhrase] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RestoreResult | null>(null);

  async function run(label: string, work: () => Promise<void>) {
    setError(null); setBusy(label);
    try { await work(); } catch (err) { setError(reportError(err)); } finally { setBusy(null); }
  }
  const prepare = (e: FormEvent) => { e.preventDefault(); if (!ctx || !file) return; void run('جارٍ فك التشفير والتحقق في قاعدة مرحلية معزولة…', async () => {
    setPreview(null); setSafety(null); setAck(false);
    setPreview(await backup.prepareRestore(ctx.session, blobByteSource(file), filePw));
    setFilePw('');
  }); };
  const makeSafety = (e: FormEvent) => { e.preventDefault(); if (!ctx) return; void run('جارٍ إنشاء نسخة الأمان والتحقق منها…', async () => {
    const c = await backup.createSafetyBackup(ctx.session, { password: spw, confirmPassword: spw2 });
    setSafety(c); download(c); setSpw(''); setSpw2('');
  }); };
  const commit = (e: FormEvent) => { e.preventDefault(); if (!ctx || !preview) return; void run('جارٍ الاستعادة والتحقق…', async () => {
    const r = await backup.commitRestore(ctx.session, { restoreId: preview.restoreId, accountPassword: accPw, confirmed: phrase.trim() === CONFIRM_PHRASE, safetyBackupAcknowledged: ack });
    setAccPw(''); setResult(r); setPreview(null);
  }); };
  async function cancel() {
    if (!ctx) return;
    await run('جارٍ الإلغاء…', async () => { await backup.cancelRestore(ctx.session); setPreview(null); setSafety(null); });
  }

  if (result) {
    return (
      <section>
        <Ok>اكتملت الاستعادة وتم التحقق من جميع المخازن والمرفقات. أُنهيت كل الجلسات؛ سجّل الدخول من جديد بحسابات النسخة المستعادة.</Ok>
        {!result.auditRecorded ? <ErrorBox message="تنبيه: تعذّر تسجيل حدث النجاح في سجل التدقيق (الاستعادة نفسها نجحت)." /> : null}
        {result.leftoverBlobs > 0 ? <p className="mb-3 text-sm">بقي {result.leftoverBlobs} مرفقًا قديمًا غير مرجعي سيُنظَّف تلقائيًا عند تحضير الاستعادة التالية.</p> : null}
        <button type="button" className="w-full rounded-md px-4 py-2 font-medium text-white" style={{ background: 'var(--accent)' }} onClick={() => window.location.reload()}>تسجيل الدخول من جديد</button>
      </section>
    );
  }
  return (
    <section>
      <h3 className="mb-2 font-bold">الاستعادة من نسخة احتياطية</h3>
      <p className="mb-3 text-sm leading-7">لا تمس الاستعادة بياناتك الحالية قبل اكتمال التحقق الكامل من الملف في قاعدة مرحلية معزولة، وقبل نسخة أمان مُتحقَّق منها وإعادة إدخال كلمة مرورك.</p>
      <ErrorBox message={error} />
      {busy ? <p role="status" className="mb-3 text-sm">{busy}</p> : null}
      {!preview ? (
        <form onSubmit={prepare}>
          <Field label={`ملف النسخة (${BACKUP_FILE_EXTENSION})`}><input type="file" accept={BACKUP_FILE_EXTENSION} className={inputClass} onChange={(e) => setFile(e.target.files?.[0] ?? null)} required /></Field>
          <Field label="كلمة مرور ملف النسخة"><input type="password" autoComplete="off" className={inputClass} value={filePw} onChange={(e) => setFilePw(e.target.value)} required /></Field>
          <button type="submit" disabled={busy !== null || !file} className="w-full rounded-md px-4 py-2 font-medium text-white disabled:opacity-60" style={{ background: 'var(--accent)' }}>فحص الملف وعرض الملخص</button>
        </form>
      ) : (
        <div>
          <div className="mb-3 rounded-md border px-3 py-2 text-sm leading-7" style={{ borderColor: 'var(--line)' }}>
            <div className="font-medium">ملخص النسخة (تم التحقق منها بالكامل)</div>
            <div>تاريخ النسخة: {fmtDate(preview.summary.createdAt)} — إصدار قاعدة البيانات: v{preview.summary.schemaVersion} — تنسيق الملف: v{preview.summary.formatVersion} — الحجم: {fmtSize(preview.summary.fileSize)}</div>
            <ul className="mt-1 list-disc pr-5">
              {TEXT_STORES.filter((s) => s !== 'fileMetadata').map((s) => <li key={s}>{STORE_LABELS[s] ?? s}: {preview.summary.storeCounts[s]}</li>)}
              <li>المرفقات: {preview.summary.blobCount} ({fmtSize(preview.summary.blobBytes)})</li>
            </ul>
          </div>
          <p role="alert" className="mb-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm leading-7 text-red-800">
            تحذير: ستُستبدل كل بيانات النظام الحالية (بما فيها الحسابات والمرفقات وسجل التدقيق) ببيانات هذه النسخة، وستنتهي كل الجلسات.
          </p>
          <form onSubmit={makeSafety} className="mb-4">
            <h4 className="mb-1 text-sm font-bold">الخطوة 1: نسخة أمان من الوضع الحالي (إلزامية)</h4>
            <p className="mb-2 text-xs opacity-80">{BACKUP_PASSWORD_RULES_TEXT}</p>
            <Field label="كلمة مرور نسخة الأمان"><input type="password" autoComplete="new-password" className={inputClass} value={spw} onChange={(e) => setSpw(e.target.value)} required={!safety} /></Field>
            <Field label="تأكيد كلمة المرور"><input type="password" autoComplete="new-password" className={inputClass} value={spw2} onChange={(e) => setSpw2(e.target.value)} required={!safety} /></Field>
            <button type="submit" disabled={busy !== null} className="w-full rounded-md border px-4 py-2 font-medium disabled:opacity-60" style={{ borderColor: 'var(--accent)' }}>{safety ? 'إنشاء نسخة أمان جديدة' : 'إنشاء نسخة الأمان وتحميلها'}</button>
            {safety ? <div className="mt-2"><Ok>أُنشئت نسخة الأمان وتم التحقق من قراءتها بالكامل.</Ok><CreatedInfo c={safety} /></div> : null}
          </form>
          <form onSubmit={commit}>
            <h4 className="mb-1 text-sm font-bold">الخطوة 2: الاعتماد النهائي</h4>
            <label className="mb-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} disabled={!safety} /> <span>حمّلت نسخة الأمان وحفظتها في مكان آمن.</span></label>
            <Field label="كلمة مرور حسابك الحالي"><input type="password" autoComplete="current-password" className={inputClass} value={accPw} onChange={(e) => setAccPw(e.target.value)} required /></Field>
            <Field label={`اكتب «${CONFIRM_PHRASE}» للتأكيد`}><input className={inputClass} value={phrase} onChange={(e) => setPhrase(e.target.value)} required /></Field>
            <button type="submit" disabled={busy !== null || !safety || !ack || phrase.trim() !== CONFIRM_PHRASE} className="w-full rounded-md bg-red-700 px-4 py-2 font-medium text-white disabled:opacity-50">اعتماد الاستعادة واستبدال البيانات</button>
          </form>
          <button type="button" className="mt-3 underline" onClick={() => void cancel()} disabled={busy !== null}>إلغاء الاستعادة</button>
        </div>
      )}
    </section>
  );
}

export function BackupPage() {
  return (
    <div>
      <h2 className="mb-3 text-lg font-bold">النسخ الاحتياطي والاستعادة</h2>
      <CreateSection />
      <RestoreSection />
    </div>
  );
}
