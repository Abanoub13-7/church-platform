import { toUserMessage } from '../../../shared/errors/appErrors.ts';
import type { AccountService } from '../../identity/application/accountService.ts';
import type { PersonService } from '../../identity/application/personService.ts';
import type { RoleAssignmentService } from '../../identity/application/roleAssignmentService.ts';
import type { Session } from '../../identity/application/session.ts';
import { APPROVED_ROLES, ROLE_CODES } from '../../identity/domain/roles.ts';
import type { DeaconRegistryService } from '../../deacons/application/deaconRegistryService.ts';
import type { SundaySchoolEnrollmentService } from '../../sunday-school/application/enrollmentService.ts';
import { matchClass, type ParsedRow } from '../domain/bulkParse.ts';
import { cryptoRandomBytes, generatePassword, nextUsername, type RandomBytes } from '../domain/credentials.ts';

/**
 * طبقة حالات الاستخدام للإضافة بالجملة والحسابات التلقائية. تنسّق الخدمات القائمة فقط؛ كل كتابة تمر بخدماتها
 * (تدقيق + صلاحيات) فلا قاعدة عمل جديدة هنا. لا بيانات في storage جديد ولا تغيير في schema.
 */
export type TargetKind = 'served' | 'servants' | 'deacons';
export type PreviewState = 'ok' | 'duplicate' | 'problem';
export interface PreviewRow { line: number; name: string; phone?: string; classId?: string; classLabel?: string; state: PreviewState; notes: string[] }
export interface ImportResultRow { line: number; name: string; status: 'created' | 'skipped' | 'failed'; message: string }
export interface CredentialRow { personName: string; roleLabel: string; username: string; password: string }
export interface ClassChoice { id: string; label: string }

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const SERVANT_PREFIX = 'khadem';
const STAFF_PREFIX: Record<string, string> = {
  [ROLE_CODES.SUNDAY_SCHOOL_SECRETARY]: 'amin',
  [ROLE_CODES.DEACONS_SCHOOL_MANAGER]: 'modeer',
  [ROLE_CODES.DEACONS_SCHOOL_DEPUTY]: 'naeb',
};

export class OnboardingService {
  private readonly persons: PersonService;
  private readonly accounts: AccountService;
  private readonly roles: RoleAssignmentService;
  private readonly enrollment: SundaySchoolEnrollmentService;
  private readonly deacons: DeaconRegistryService;
  private readonly random: RandomBytes;

  constructor(p: { persons: PersonService; accounts: AccountService; roles: RoleAssignmentService; enrollment: SundaySchoolEnrollmentService; deacons: DeaconRegistryService; random?: RandomBytes }) {
    this.persons = p.persons; this.accounts = p.accounts; this.roles = p.roles; this.enrollment = p.enrollment; this.deacons = p.deacons;
    this.random = p.random ?? cryptoRandomBytes;
  }

  /** معاينة بلا أي كتابة: يحسم الفصل لكل صف ويكشف الأسماء الموجودة. */
  async preview(session: Session | null, kind: TargetKind, rows: readonly ParsedRow[], opts: { classes: readonly ClassChoice[]; defaultClassId?: string }): Promise<PreviewRow[]> {
    const out: PreviewRow[] = [];
    const known = kind === 'deacons' ? new Set<string>() : await this.knownNames(session);
    for (const r of rows) {
      const notes = [...r.problems];
      let state: PreviewState = notes.length > 0 ? 'problem' : 'ok';
      let classId = opts.defaultClassId;
      let classLabel: string | undefined;
      if (r.className !== undefined) {
        const m = matchClass(r.className, opts.classes);
        if (m === 'none') { notes.push(`الفصل «${r.className}» غير موجود.`); state = 'problem'; }
        else if (m === 'ambiguous') { notes.push(`الفصل «${r.className}» ينطبق على أكثر من فصل، اكتب اسمه كاملًا.`); state = 'problem'; }
        else classId = m.id;
      }
      if (classId !== undefined) classLabel = opts.classes.find((c) => c.id === classId)?.label;
      else if (kind !== 'servants') { notes.push('اختر فصلًا.'); state = 'problem'; }
      if (state === 'ok' && known.has(norm(r.name))) { notes.push('الاسم موجود بالفعل، سيتخطاه الاستيراد.'); state = 'duplicate'; }
      if (r.birthdayIgnored) notes.push('تاريخ الميلاد لن يُحفظ.');
      out.push({ line: r.line, name: r.name, ...(r.phone !== undefined ? { phone: r.phone } : {}), ...(classId !== undefined ? { classId } : {}), ...(classLabel !== undefined ? { classLabel } : {}), state, notes });
    }
    return out;
  }

  private async knownNames(session: Session | null): Promise<Set<string>> {
    try {
      return new Set((await this.persons.searchPersons(session, { status: 'active' })).map((p) => norm(p.fullName)));
    } catch { return new Set(); }
  }

  /** ينفّذ الصفوف السليمة فقط (ok). المكرر يُتخطى والمشكل يُبلَّغ. كل صف مستقل: فشل صف لا يوقف الباقي. */
  async importPeople(session: Session | null, kind: TargetKind, preview: readonly PreviewRow[], opts: { yearId?: string; skipDuplicates?: boolean }): Promise<ImportResultRow[]> {
    const results: ImportResultRow[] = [];
    for (const p of preview) {
      if (p.state === 'problem') { results.push({ line: p.line, name: p.name, status: 'failed', message: p.notes.join(' ') }); continue; }
      if (p.state === 'duplicate' && opts.skipDuplicates !== false) { results.push({ line: p.line, name: p.name, status: 'skipped', message: 'موجود بالفعل.' }); continue; }
      let personAdded = false;
      try {
        if (kind === 'deacons') {
          if (!p.classId || !opts.yearId) throw new Error('الفصل والسنة مطلوبان.');
          await this.deacons.addDeacon(session, { fullName: p.name, classId: p.classId, yearId: opts.yearId });
        } else {
          const created = await this.persons.createPerson(session, {
            fullName: p.name,
            ...(p.phone ? { contacts: [{ kind: 'phone' as const, rawValue: p.phone, ownerType: 'self' as const, isPrimary: true }] } : {}),
          });
          personAdded = true;
          if (kind === 'served') {
            if (!p.classId || !opts.yearId) throw new Error('الفصل والسنة مطلوبان.');
            await this.enrollment.enrollServedPerson(session, { personId: created.person.id, classId: p.classId, yearId: opts.yearId });
          } else {
            await this.accounts.submitRequest(session, { personId: created.person.id, reason: 'إضافة خدام بالقائمة' });
            if (p.classId) await this.enrollment.assignServantToClass(session, { personId: created.person.id, classId: p.classId, reason: 'إضافة بالقائمة' });
          }
        }
        results.push({ line: p.line, name: p.name, status: 'created', message: 'تمت الإضافة.' });
      } catch (e) {
        const note = personAdded ? 'أُضيف الشخص لكن الخطوة التالية فشلت، أكملها يدويًا من صفحة الأشخاص: ' : '';
        results.push({ line: p.line, name: p.name, status: 'failed', message: note + toUserMessage(e) });
      }
    }
    return results;
  }

  /** المدير العام: ينفّذ كل طلبات الحسابات المعلّقة بأسماء مستخدمين وكلمات عشوائية. تُعاد الكلمات هنا فقط ولا تُحفظ. */
  async executeAllRequests(session: Session | null): Promise<{ sheet: CredentialRow[]; failed: { personName: string; message: string }[] }> {
    const pending = await this.accounts.listRequests(session, { status: 'pending' });
    const taken = new Set((await this.accounts.listAccounts(session)).map((a) => a.username));
    const sheet: CredentialRow[] = [];
    const failed: { personName: string; message: string }[] = [];
    for (const req of pending.slice().reverse()) {
      const username = nextUsername(SERVANT_PREFIX, taken);
      const password = generatePassword(this.random);
      try {
        await this.accounts.executeRequest(session, req.id, { username, temporaryPassword: password });
        taken.add(username);
        sheet.push({ personName: req.personName, roleLabel: req.roleLabel, username, password });
      } catch (e) { failed.push({ personName: req.personName, message: toUserMessage(e) }); }
    }
    return { sheet, failed };
  }

  /** المدير العام: أمين مدارس الأحد / مدير ونائب الشمامسة. شخص + دور + حساب مؤقت في خطوة واحدة. */
  async createStaff(session: Session | null, staff: readonly { name: string; roleCode: string }[]): Promise<{ sheet: CredentialRow[]; failed: { personName: string; message: string }[] }> {
    const options = await this.roles.getAssignableOptions(session);
    const taken = new Set((await this.accounts.listAccounts(session)).map((a) => a.username));
    const sheet: CredentialRow[] = [];
    const failed: { personName: string; message: string }[] = [];
    for (const s of staff) {
      try {
        const role = APPROVED_ROLES.find((r) => r.code === s.roleCode);
        const service = options.services.find((x) => x.code === role?.serviceCode);
        const prefix = STAFF_PREFIX[s.roleCode];
        if (!role || !service || !prefix) throw new Error('دور غير مدعوم.');
        const username = nextUsername(prefix, taken);
        const password = generatePassword(this.random);
        const created = await this.persons.createPerson(session, { fullName: s.name });
        await this.roles.assignServiceRole(session, { personId: created.person.id, serviceId: service.id, roleCode: role.code, reason: 'إعداد أولي' });
        await this.accounts.createAccount(session, { personId: created.person.id, username, temporaryPassword: password });
        taken.add(username);
        sheet.push({ personName: created.person.fullName, roleLabel: role.label, username, password });
      } catch (e) { failed.push({ personName: s.name, message: toUserMessage(e) }); }
    }
    return { sheet, failed };
  }

  /** المدير العام: حساب لشخص موجود بلا حساب (إعادة كلمة مؤقتة لحساب قائم تتم عبر resetPassword). */
  async resetWithRandomPassword(session: Session | null, accountId: string, username: string, personName: string, roleLabel: string): Promise<CredentialRow> {
    const password = generatePassword(this.random);
    await this.accounts.resetPassword(session, accountId, password);
    return { personName, roleLabel, username, password };
  }
}
