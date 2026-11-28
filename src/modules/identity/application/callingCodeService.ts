import { runAudited } from '../../audit/application/auditedOperation.ts';
import { SETTING_KEYS } from '../../platform-admin/domain/appSetting.ts';
import { DEFAULT_CALLING_CODE, normalizeCallingCode, normalizePhone } from '../domain/person.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import type { Authorizer } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import type { Session } from './session.ts';

export interface CallingCodeChangeResult {
  previous: string;
  current: string;
  renormalized: number;
  /** سجلات تعذّر تطبيعها بالرمز الجديد (طول يتجاوز 15 رقمًا) فبقي normalizedValue كما هو. */
  skipped: number;
}

/** N15: رمز البلد الافتراضي (+20) في appSettings يغيّره المدير العام. التغيير يعيد حساب normalizedValue فقط ولا يمس rawValue. */
export class CallingCodeService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
  }

  /** بصيغة +20. الافتراضي لمصر إن لم يُضبط. */
  async get(): Promise<string> {
    const s = await this.deps.settingsRepo.get(SETTING_KEYS.defaultCallingCode);
    if (s && typeof s.value === 'string') {
      try { return `+${normalizeCallingCode(s.value)}`; } catch { /* قيمة تالفة ← الافتراضي */ }
    }
    return `+${DEFAULT_CALLING_CODE}`;
  }

  async change(session: Session | null, rawCode: string): Promise<CallingCodeChangeResult> {
    const actor = await this.auth.authorize(session, 'platform.settings.manage');
    const code = normalizeCallingCode(rawCode);
    const { repos, settingsRepo, clock } = this.deps;
    const previous = await this.get();
    return runAudited(this.deps, [IDENTITY_STORES.contacts, 'appSettings'], async () => {
      const now = clock.nowIso();
      let renormalized = 0;
      let skipped = 0;
      const changedIds: string[] = [];
      for (const c of await repos.contacts.listAll()) {
        if (c.kind === 'email') continue;
        const n = normalizePhone(c.rawValue, code);
        if (n === null) { skipped += 1; continue; }
        if (n === c.normalizedValue) continue;
        await repos.contacts.update({ ...c, normalizedValue: n });
        renormalized += 1;
        changedIds.push(c.id);
      }
      await settingsRepo.put({ key: SETTING_KEYS.defaultCallingCode, value: `+${code}`, updatedAt: now, updatedBy: actor.actorId });
      return {
        result: { previous, current: `+${code}`, renormalized, skipped },
        audit: { action: 'update', entityType: 'appSetting', entityId: SETTING_KEYS.defaultCallingCode, actor, before: { value: previous }, after: { value: `+${code}`, renormalized, skipped, changedContactIds: changedIds } },
      };
    });
  }
}
