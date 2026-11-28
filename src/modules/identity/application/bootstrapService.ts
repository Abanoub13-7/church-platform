import type { ActorContext } from '../../../shared/application/actor.ts';
import { ConflictError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { AuditEventInput } from '../../audit/domain/auditEvent.ts';
import { SETTING_KEYS } from '../../platform-admin/domain/appSetting.ts';
import { normalizeUsername, validatePassword, type UserAccount } from '../domain/account.ts';
import { DEFAULT_CALLING_CODE, normalizeCallingCode, normalizePhone, validateFullName, type Person, type PersonContact } from '../domain/person.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import { ROLE_CODES, SERVICE_CODES } from '../domain/roles.ts';
import type { Service, ServiceRoleAssignment } from '../domain/service.ts';
import type { IdentityDeps } from './identityDeps.ts';

export interface BootstrapInput {
  fullName: string;
  username: string;
  password: string;
  phone?: string;
  /** N15: رمز البلد الافتراضي (مثال +20). الافتراضي لمصر +20. */
  callingCode?: string;
}

/** الخدمتان المعتمدتان في النطاق الحالي (Architecture §1). بيانات تعريف النظام وليست بيانات تجريبية. */
const SERVICE_SEED: readonly { code: string; name: string }[] = [
  { code: SERVICE_CODES.SUNDAY_SCHOOL, name: 'مدارس الأحد' },
  { code: SERVICE_CODES.DEACONS_SCHOOL, name: 'مدرسة الشمامسة' },
];

const SELF_PRIMARY_SETTING = SETTING_KEYS.bootstrapCompletedAt;

/** التهيئة الأولى للمدير العام: مرة واحدة، معاملة واحدة. تُغلق بعد نجاحها. قيد محلي لا حماية (راجع docs/03). */
export class BootstrapService {
  private readonly deps: IdentityDeps;
  constructor(deps: IdentityDeps) {
    this.deps = deps;
  }

  async isBootstrapNeeded(): Promise<boolean> {
    const { repos, settingsRepo } = this.deps;
    return (await repos.accounts.count()) === 0 && (await settingsRepo.get(SELF_PRIMARY_SETTING)) === null;
  }

  async bootstrap(input: BootstrapInput): Promise<{ personId: string; accountId: string }> {
    const { repos, settingsRepo, ids, clock, hasher } = this.deps;
    const fullName = validateFullName(input.fullName);
    const username = normalizeUsername(input.username);
    validatePassword(input.password);
    const callingCode = input.callingCode !== undefined && input.callingCode.trim() !== '' ? normalizeCallingCode(input.callingCode) : DEFAULT_CALLING_CODE;
    let phoneRaw: string | null = null;
    if (input.phone !== undefined && input.phone.trim() !== '') {
      if (normalizePhone(input.phone, callingCode) === null) throw new ValidationError('رقم الهاتف غير صالح (7 إلى 15 رقمًا).');
      phoneRaw = input.phone;
    }

    const now = clock.nowIso();
    const personId = ids.next();
    const accountId = ids.next();
    // التجزئة خارج المعاملة (عملية غير تابعة لـ IndexedDB).
    const credential = await hasher.hash(input.password, now, accountId);

    return runAudited(this.deps, [...Object.values<string>(IDENTITY_STORES), 'appSettings'], async () => {
      if ((await repos.accounts.count()) > 0 || (await settingsRepo.get(SELF_PRIMARY_SETTING)) !== null) {
        throw new ConflictError('تمت تهيئة النظام مسبقًا.');
      }
      const actor: ActorContext = { actorId: accountId, actorLabel: username, actorRole: ROLE_CODES.CHURCH_GENERAL_MANAGER, serviceId: null };
      const audit: AuditEventInput[] = [];

      const seeded: Service[] = [];
      for (const s of SERVICE_SEED) {
        const service: Service = { id: ids.next(), code: s.code, name: s.name, status: 'active', createdAt: now, updatedAt: now };
        await repos.services.add(service);
        seeded.push(service);
        audit.push({ action: 'create', entityType: 'service', entityId: service.id, actor, after: service });
      }

      const person: Person = {
        id: personId, fullName, status: 'active', createdAt: now, createdBy: accountId, updatedAt: now, updatedBy: accountId,
        ...(phoneRaw !== null ? { phone: phoneRaw } : {}),
      };
      await repos.persons.add(person);
      audit.push({ action: 'create', entityType: 'person', entityId: personId, actor, after: person });

      if (phoneRaw !== null) {
        const contact: PersonContact = {
          id: ids.next(), personId, kind: 'phone', rawValue: phoneRaw, normalizedValue: normalizePhone(phoneRaw, callingCode)!, ownerType: 'self',
          isPrimary: true, needsReview: false, status: 'active', createdAt: now, createdBy: accountId, updatedAt: now, updatedBy: accountId,
        };
        await repos.contacts.add(contact);
        audit.push({ action: 'create', entityType: 'personContact', entityId: contact.id, actor, after: contact });
      }

      const account: UserAccount = {
        id: accountId, personId, username, status: 'active', failedAttempts: 0, lockedUntil: null,
        createdAt: now, createdBy: accountId, updatedAt: now, updatedBy: accountId,
      };
      await repos.accounts.add(account);
      await repos.credentials.put(credential);
      audit.push({ action: 'create', entityType: 'userAccount', entityId: accountId, actor, after: account });

      const assignment: ServiceRoleAssignment = {
        id: ids.next(), personId, serviceId: null, roleCode: ROLE_CODES.CHURCH_GENERAL_MANAGER, scope: 'platform',
        startAt: now, endAt: null, status: 'active', createdAt: now, createdBy: accountId,
      };
      await repos.roleAssignments.add(assignment);
      audit.push({ action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: assignment.id, actor, after: assignment });

      await settingsRepo.put({ key: SETTING_KEYS.defaultCallingCode, value: `+${callingCode}`, updatedAt: now, updatedBy: accountId });
      await settingsRepo.put({ key: SELF_PRIMARY_SETTING, value: now, updatedAt: now, updatedBy: accountId });
      audit.push({ action: 'system', entityType: 'bootstrap', entityId: SELF_PRIMARY_SETTING, actor, after: { completedAt: now } });

      return { result: { personId, accountId }, audit };
    });
  }
}
