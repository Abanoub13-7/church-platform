import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { Authorizer } from '../../identity/application/authorizer.ts';
import type { IdentityDeps } from '../../identity/application/identityDeps.ts';
import type { Session } from '../../identity/application/session.ts';
import { SERVICE_CODES } from '../../identity/domain/roles.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';
import { NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { CODE_LOCK_MINUTES, GUARD_ID, MAX_CODE_FAILURES, type DeaconCode, type DeaconLookupGuard } from '../domain/deacons.ts';
import { DEACON_STORES, type DeaconsRepositories } from '../domain/repositories.ts';

export interface DeaconSelfView {
  fullName: string; className: string | null; levelName: string | null; yearLabel: string | null;
  present: number; absent: number; apologized: number;
  /** النتيجة تظهر بعد الاعتماد فقط. */
  result: { score: number | null; outcome: 'passed' | 'failed' } | null;
}

const LOOKUP_ACTOR: ActorContext = { actorId: null, actorLabel: 'deacon-code-lookup', actorRole: null, serviceId: null };

function randomDigits(n: number): string {
  const a = new Uint32Array(n); crypto.getRandomValues(a);
  return Array.from(a, (x) => String(x % 10)).join('');
}
function randomToken(): string {
  const a = new Uint8Array(16); crypto.getRandomValues(a);
  return Array.from(a, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** كود الشماس: يُصدره المدير، ويدخل به الشماس (بلا حساب) ليرى بياناته هو فقط. قفل بعد محاولات خاطئة. */
export class DeaconCodeService {
  private readonly deps: IdentityDeps;
  private readonly repos: DeaconsRepositories;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, repos: DeaconsRepositories, auth: Authorizer) { this.deps = deps; this.repos = repos; this.auth = auth; }

  /** إصدار كود جديد يلغي القديم. يرجع الكود ورمز QR (يُعرضان للطباعة للمدير). */
  async issueCode(session: Session | null, personId: string): Promise<{ code: string; qrToken: string }> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.DEACONS_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدرسة الشمامسة غير موجودة.');
    const actor = await this.auth.authorize(session, 'deacons.code.manage', { serviceId: svc.id });
    const enrolled = (await this.repos.enrollments.listAll()).some((e) => e.personId === personId);
    if (!enrolled) throw new NotFoundError('الشماس غير مقيد.');
    const all = await this.repos.codes.listAll();
    let code = randomDigits(8);
    while (all.some((c) => c.code === code)) code = randomDigits(8);
    const now = this.deps.clock.nowIso();
    const row: DeaconCode = { id: this.deps.ids.next(), serviceId: svc.id, personId, code, qrToken: randomToken(), status: 'active', createdAt: now };
    return runAudited(this.deps, [DEACON_STORES.codes], async () => {
      for (const c of all.filter((x) => x.personId === personId && x.status === 'active')) { c.status = 'revoked'; await this.repos.codes.update(c); }
      await this.repos.codes.add(row);
      return { result: { code: row.code, qrToken: row.qrToken }, audit: { action: 'create', entityType: 'deaconCode', entityId: row.id, actor, after: { personId } } };
    });
  }

  /** الكود الفعّال لشماس (للمدير، لإعادة طباعة البطاقة). */
  async getActiveCode(session: Session | null, personId: string): Promise<{ code: string; qrToken: string } | null> {
    const svc = await this.deps.repos.services.getByCode(SERVICE_CODES.DEACONS_SCHOOL);
    if (!svc) throw new NotFoundError('خدمة مدرسة الشمامسة غير موجودة.');
    await this.auth.authorize(session, 'deacons.code.manage', { serviceId: svc.id });
    const c = (await this.repos.codes.listAll()).find((x) => x.personId === personId && x.status === 'active');
    return c ? { code: c.code, qrToken: c.qrToken } : null;
  }

  /** دخول الشماس بالكود (8 أرقام) أو برمز QR. بلا جلسة؛ يرجع بياناته هو فقط. */
  async lookup(credential: string): Promise<DeaconSelfView> {
    const now = this.deps.clock.nowIso();
    const guard = (await this.repos.guard.getById(GUARD_ID)) ?? null;
    if (guard?.lockedUntil && guard.lockedUntil > now) throw new PermissionError(`تم قفل الدخول مؤقتًا. حاول بعد ${CODE_LOCK_MINUTES} دقيقة.`);
    const cred = credential.trim();
    const match = cred === '' ? undefined : (await this.repos.codes.listAll()).find((c) => c.status === 'active' && (c.code === cred || c.qrToken === cred));
    if (!match) {
      await this.recordFailure(guard, now);
      throw new PermissionError('الكود غير صحيح.');
    }
    if (guard && (guard.failures > 0 || guard.lockedUntil)) {
      await runAudited(this.deps, [DEACON_STORES.guard], async () => {
        guard.failures = 0; guard.lockedUntil = null;
        await this.repos.guard.update(guard);
        return { result: undefined, audit: null };
      });
    }
    return this.viewFor(match.personId);
  }

  private async recordFailure(guard: DeaconLookupGuard | null, now: string): Promise<void> {
    await runAudited(this.deps, [DEACON_STORES.guard], async () => {
      const g: DeaconLookupGuard = guard ?? { id: GUARD_ID, failures: 0, lockedUntil: null };
      g.failures = (g.lockedUntil && g.lockedUntil <= now ? 0 : g.failures) + 1;
      g.lockedUntil = null;
      let locked = false;
      if (g.failures >= MAX_CODE_FAILURES) {
        g.lockedUntil = new Date(new Date(now).getTime() + CODE_LOCK_MINUTES * 60_000).toISOString();
        g.failures = 0; locked = true;
      }
      if (guard) await this.repos.guard.update(g); else await this.repos.guard.add(g);
      return { result: undefined, audit: { action: 'update', entityType: 'deaconCodeGuard', entityId: GUARD_ID, actor: LOOKUP_ACTOR, after: { failures: g.failures, locked } } };
    });
  }

  private async viewFor(personId: string): Promise<DeaconSelfView> {
    const person = await this.deps.repos.persons.getById(personId);
    if (!person) throw new ValidationError('الشماس غير موجود.');
    const years = await this.repos.years.listAll();
    const enrollments = (await this.repos.enrollments.listAll()).filter((e) => e.personId === personId);
    const current = enrollments.map((e) => ({ e, y: years.find((y) => y.id === e.yearId)! })).sort((a, b) => b.y.startDate.localeCompare(a.y.startDate))[0];
    if (!current) return { fullName: person.fullName, className: null, levelName: null, yearLabel: null, present: 0, absent: 0, apologized: 0, result: null };
    const cls = await this.repos.classes.getById(current.e.classId);
    const level = await this.repos.levels.getById(current.e.levelId);
    const att = (await this.repos.attendance.listAll()).filter((a) => a.personId === personId && a.yearId === current.e.yearId);
    return {
      fullName: person.fullName, className: cls?.name ?? null, levelName: level?.name ?? null, yearLabel: current.y.label,
      present: att.filter((a) => a.state === 'present').length, absent: att.filter((a) => a.state === 'absent').length, apologized: att.filter((a) => a.state === 'apologized').length,
      result: current.e.approved && current.e.outcome !== 'pending' ? { score: current.e.score, outcome: current.e.outcome } : null,
    };
  }
}
