import { ASSIGNED_SCOPE_PERMISSIONS, type Permission } from '../domain/roles.ts';
import { isAssignmentActive, isMembershipActive } from '../domain/service.ts';
import type { Clock } from '../../../shared/date-time/clock.ts';
import type { IdentityRepositories } from '../domain/repositories.ts';
import type { Grant } from './authorizer.ts';

/** نطاق الأشخاص المسموح بهم لعملية: كل الأشخاص (مركزي) أو مجموعة معرّفات محسوبة من العضويات والتكليفات الفعلية. */
export type PersonScope = { kind: 'all' } | { kind: 'ids'; ids: ReadonlySet<string> };

export function scopeHas(scope: PersonScope, personId: string): boolean {
  return scope.kind === 'all' || scope.ids.has(personId);
}

/**
 * يحسب النطاق الحقيقي (لا منع افتراضيًا بديلًا عنه) — N7/N11:
 * - دور مركزي (المدير العام): كل الأشخاص.
 * - دور خدمي بصلاحية عادية (أمين الخدمة): أشخاص لهم عضوية سارية في خدمة تكليفه.
 * - دور خدمي بصلاحية «Assigned» (الخادم): أشخاص عضويتهم السارية في خدمته ضمن الفصول المسندة إليه الآن فقط.
 * التقاطع بين الأدوار المتعددة اتحاد لما يمنحه كل دور لنفسه، لا وراثة بينها.
 */
export class PersonScopeResolver {
  private readonly repos: IdentityRepositories;
  private readonly clock: Clock;
  constructor(deps: { repos: IdentityRepositories; clock: Clock }) {
    this.repos = deps.repos;
    this.clock = deps.clock;
  }

  async resolve(grants: readonly Grant[], permissions: readonly Permission[]): Promise<PersonScope> {
    const ids = new Set<string>();
    const now = this.clock.nowIso();
    for (const g of grants) {
      const relevant = g.matched.filter((p) => permissions.includes(p));
      if (relevant.length === 0) continue;
      if (g.role.serviceCode === null) return { kind: 'all' };
      const serviceId = g.assignment.serviceId;
      if (serviceId === null) continue;
      const members = (await this.repos.memberships.listByService(serviceId)).filter((m) => isMembershipActive(m, now));
      if (relevant.some((p) => !ASSIGNED_SCOPE_PERMISSIONS.includes(p))) {
        for (const m of members) ids.add(m.personId);
      }
      if (relevant.some((p) => ASSIGNED_SCOPE_PERMISSIONS.includes(p))) {
        const units = new Set(
          (await this.repos.operationalAssignments.listByPerson(g.personId))
            .filter((a) => a.serviceId === serviceId && a.assignmentType === 'class' && isAssignmentActive(a, now))
            .map((a) => a.targetEntityId),
        );
        for (const m of members) {
          if (m.personId !== g.personId && m.unitId != null && units.has(m.unitId)) ids.add(m.personId);
        }
      }
    }
    return { kind: 'ids', ids };
  }
}
