import type { ActorContext } from '../../../shared/application/actor.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { AuditEventInput } from '../../audit/domain/auditEvent.ts';
import type { UserAccount } from '../domain/account.ts';
import { normalizeEmail, type Person, type PersonContact } from '../domain/person.ts';
import type { PersonMergeRecord } from '../domain/personMerge.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import {
  isAssignmentActive, isMembershipActive, type OperationalAssignment, type ServiceMembership, type ServiceRoleAssignment,
} from '../domain/service.ts';
import type { Authorizer } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import type { Session } from './session.ts';

export interface MergeComparison {
  keep: { person: Person; contacts: PersonContact[] };
  merge: { person: Person; contacts: PersonContact[] };
  contactsToCopy: PersonContact[];
  contactsAlreadyPresent: PersonContact[];
  /** none: لا فرق | set: بريد الملف الأساسي فارغ فيُعبَّأ | addContact: بريد مغاير يُضاف كوسيلة اتصال. */
  emailAction: 'none' | 'set' | 'addContact';
  membershipsToCopy: ServiceMembership[];
  membershipsCovered: ServiceMembership[];
  roleAssignmentsToCopy: ServiceRoleAssignment[];
  roleAssignmentsCovered: ServiceRoleAssignment[];
  operationalToCopy: OperationalAssignment[];
  operationalCovered: OperationalAssignment[];
  accountsToMove: UserAccount[];
  /** أسباب تمنع الدمج. غير فارغة ← الدمج محجوب. */
  blockers: string[];
  /** بصمة لحالة الطرفين؛ يتطلب التنفيذ بصمة المقارنة التي رآها المدير العام. */
  fingerprint: string;
}

const MERGE_STORES = [
  IDENTITY_STORES.persons, IDENTITY_STORES.contacts, IDENTITY_STORES.memberships, IDENTITY_STORES.roleAssignments,
  IDENTITY_STORES.operationalAssignments, IDENTITY_STORES.accounts, IDENTITY_STORES.merges,
];

function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/**
 * N10: دمج الأشخاص (الاحتفاظ بالسجل الأساسي المختار):
 * - يدويًا فقط وبموافقة المدير العام بعد شاشة مقارنة (preview) وبصمتها؛ لا دمج تلقائي أبدًا.
 * - لا يُحذف شيء: القيم المغايرة تُنسخ إلى الأساسي مع مصدرها، والملف المدموج يبقى بحالة merged،
 *   وعضوياته وتكليفاته القديمة تُنهى (ended) بعد نسخ ما ليس موجودًا عند الأساسي.
 * - معاملة واحدة تشمل persons/personContacts/serviceMemberships/serviceRoleAssignments (+ التكليفات التشغيلية والحسابات وسجل الدمج)؛
 *   أي فشل يتراجع بالكامل (تراجع آمن) بما فيه التدقيق.
 * - محجوب (لا حلّ آمن مضمون): للطرفين حسابان.
 */
export class PersonMergeService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
  }

  async preview(session: Session | null, keepPersonId: string, mergePersonId: string): Promise<MergeComparison> {
    const grant = await this.auth.authorizeGrant(session, 'person.merge.approve');
    return this.compare(keepPersonId, mergePersonId, grant.personId);
  }

  async execute(
    session: Session | null,
    input: { keepPersonId: string; mergePersonId: string; reason: string; fingerprint: string },
  ): Promise<PersonMergeRecord> {
    const grant = await this.auth.authorizeGrant(session, 'person.merge.approve');
    const { repos, ids, clock } = this.deps;
    const reason = input.reason?.trim() ?? '';
    if (reason.length < 3) throw new ValidationError('سبب الدمج إلزامي.');
    const actor: ActorContext = grant.actor;
    return runAudited(this.deps, MERGE_STORES, async () => {
      const cmp = await this.compare(input.keepPersonId, input.mergePersonId, grant.personId);
      if (cmp.blockers.length > 0) throw new ConflictError(`الدمج محجوب: ${cmp.blockers.join('؛ ')}`);
      if (cmp.fingerprint !== input.fingerprint) throw new ConflictError('تغيّرت بيانات الطرفين منذ عرض المقارنة. أعد عرض المقارنة ثم أكّد.');
      const now = clock.nowIso();
      const keep = cmp.keep.person;
      const merge = cmp.merge.person;
      const audit: AuditEventInput[] = [];

      // 1) وسائل الاتصال: نسخ المغاير (الأصل يبقى على الملف المدموج).
      const keepActive = cmp.keep.contacts.filter((c) => c.status === 'active');
      const copies: PersonContact[] = [];
      const primaryTaken = new Set(keepActive.filter((c) => c.isPrimary).map((c) => c.kind));
      for (const src of cmp.contactsToCopy) {
        const makePrimary = src.isPrimary && !primaryTaken.has(src.kind);
        if (makePrimary) primaryTaken.add(src.kind);
        const base: PersonContact = { ...src };
        delete base.legacyRef;
        const copy: PersonContact = {
          ...base, id: ids.next(), personId: keep.id, isPrimary: makePrimary, needsReview: false, status: 'active',
          sourceContactId: src.id, sourcePersonId: merge.id, createdAt: now, createdBy: actor.actorId, updatedAt: now, updatedBy: actor.actorId,
        };
        await repos.contacts.add(copy);
        copies.push(copy);
        audit.push({ action: 'create', entityType: 'personContact', entityId: copy.id, actor, after: copy });
      }
      let emailContact: PersonContact | null = null;
      if (cmp.emailAction === 'addContact' && merge.email) {
        const normalized = normalizeEmail(merge.email)!;
        emailContact = {
          id: ids.next(), personId: keep.id, kind: 'email', rawValue: merge.email, normalizedValue: normalized, ownerType: 'unknown',
          relationNote: 'مأخوذ من ملف مدموج', isPrimary: false, needsReview: true, status: 'active',
          sourcePersonId: merge.id, createdAt: now, createdBy: actor.actorId, updatedAt: now, updatedBy: actor.actorId,
        };
        await repos.contacts.add(emailContact);
        copies.push(emailContact);
        audit.push({ action: 'create', entityType: 'personContact', entityId: emailContact.id, actor, after: emailContact });
      }

      // 2) الشخص المحتفَظ به: الهاتف المشتق والبريد الفارغ.
      const allKeepContacts = [...cmp.keep.contacts, ...copies];
      const primaryPhone = allKeepContacts.find((c) => c.kind === 'phone' && c.isPrimary && c.status === 'active');
      const nextKeep: Person = { ...keep };
      delete nextKeep.phone;
      if (primaryPhone) nextKeep.phone = primaryPhone.rawValue;
      if (cmp.emailAction === 'set' && merge.email) nextKeep.email = merge.email;
      if (nextKeep.phone !== keep.phone || nextKeep.email !== keep.email) {
        const stamped: Person = { ...nextKeep, updatedAt: now, updatedBy: actor.actorId };
        await repos.persons.update(stamped);
        audit.push({ action: 'update', entityType: 'person', entityId: keep.id, actor, before: keep, after: stamped });
      }

      // 3) العضويات: نسخ غير المغطّى ثم إنهاء كل عضويات الملف المدموج السارية.
      const copiedMemberships: string[] = [];
      for (const m of cmp.membershipsToCopy) {
        const copy: ServiceMembership = {
          id: ids.next(), personId: keep.id, serviceId: m.serviceId, membershipType: m.membershipType, status: 'active',
          startDate: now, endDate: null, mergedFromMembershipId: m.id, createdAt: now, updatedAt: now,
          ...(m.unitId !== undefined ? { unitId: m.unitId } : {}),
        };
        await repos.memberships.add(copy);
        copiedMemberships.push(copy.id);
        audit.push({ action: 'create', entityType: 'serviceMembership', entityId: copy.id, actor: { ...actor, serviceId: m.serviceId }, after: copy });
      }
      const endedMemberships: string[] = [];
      for (const m of [...cmp.membershipsToCopy, ...cmp.membershipsCovered]) {
        const ended: ServiceMembership = { ...m, status: 'ended', endDate: now, updatedAt: now };
        await repos.memberships.update(ended);
        endedMemberships.push(m.id);
        audit.push({ action: 'update', entityType: 'serviceMembership', entityId: m.id, actor: { ...actor, serviceId: m.serviceId }, before: m, after: ended, reason: 'دمج ملف' });
      }

      // 4) تكليفات الأدوار.
      const copiedRoles: string[] = [];
      for (const a of cmp.roleAssignmentsToCopy) {
        const copy: ServiceRoleAssignment = {
          id: ids.next(), personId: keep.id, serviceId: a.serviceId, roleCode: a.roleCode, scope: a.scope, startAt: now, endAt: null, status: 'active',
          reason: 'منسوخ من ملف مدموج', mergedFromAssignmentId: a.id, createdAt: now, createdBy: actor.actorId,
        };
        await repos.roleAssignments.add(copy);
        copiedRoles.push(copy.id);
        audit.push({ action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: copy.id, actor: { ...actor, serviceId: a.serviceId }, after: copy });
      }
      const endedRoles: string[] = [];
      for (const a of [...cmp.roleAssignmentsToCopy, ...cmp.roleAssignmentsCovered]) {
        const ended: ServiceRoleAssignment = { ...a, status: 'ended', endAt: now, reason: 'دمج ملف' };
        await repos.roleAssignments.update(ended);
        endedRoles.push(a.id);
        audit.push({ action: 'assignment_change', entityType: 'serviceRoleAssignment', entityId: a.id, actor: { ...actor, serviceId: a.serviceId }, before: a, after: ended, reason: 'دمج ملف' });
      }

      // 5) التكليفات التشغيلية (الفصول).
      const copiedOps: string[] = [];
      for (const o of cmp.operationalToCopy) {
        const copy: OperationalAssignment = {
          id: ids.next(), personId: keep.id, serviceId: o.serviceId, assignmentType: o.assignmentType, targetEntityId: o.targetEntityId,
          startAt: now, endAt: null, status: 'active', reason: 'منسوخ من ملف مدموج', mergedFromAssignmentId: o.id, createdAt: now, createdBy: actor.actorId,
        };
        await repos.operationalAssignments.add(copy);
        copiedOps.push(copy.id);
        audit.push({ action: 'assignment_change', entityType: 'operationalAssignment', entityId: copy.id, actor: { ...actor, serviceId: o.serviceId }, after: copy });
      }
      const endedOps: string[] = [];
      for (const o of [...cmp.operationalToCopy, ...cmp.operationalCovered]) {
        const ended: OperationalAssignment = { ...o, status: 'ended', endAt: now, reason: 'دمج ملف' };
        await repos.operationalAssignments.update(ended);
        endedOps.push(o.id);
        audit.push({ action: 'assignment_change', entityType: 'operationalAssignment', entityId: o.id, actor: { ...actor, serviceId: o.serviceId }, before: o, after: ended, reason: 'دمج ملف' });
      }

      // 6) الحساب: ينتقل إلى الأساسي (لا حسابان للطرفين — محجوب سلفًا).
      const moved: string[] = [];
      for (const acc of cmp.accountsToMove) {
        const next: UserAccount = { ...acc, personId: keep.id, updatedAt: now, updatedBy: actor.actorId };
        await repos.accounts.update(next);
        moved.push(acc.id);
        audit.push({ action: 'update', entityType: 'userAccount', entityId: acc.id, actor, before: acc, after: next, reason: 'دمج ملف' });
      }

      // 7) الملف المدموج + سجل الدمج.
      const mergedPerson: Person = { ...merge, status: 'merged', mergedIntoPersonId: keep.id, updatedAt: now, updatedBy: actor.actorId };
      await repos.persons.update(mergedPerson);
      audit.push({ action: 'update', entityType: 'person', entityId: merge.id, actor, before: merge, after: mergedPerson, reason });
      const record: PersonMergeRecord = {
        id: ids.next(), keptPersonId: keep.id, mergedPersonId: merge.id, reason, mergedBy: actor.actorId!, mergedAt: now,
        mergedPersonSnapshot: { person: merge, contacts: cmp.merge.contacts }, copiedContactIds: copies.map((c) => c.id),
        copiedMembershipIds: copiedMemberships, copiedRoleAssignmentIds: copiedRoles, copiedOperationalAssignmentIds: copiedOps,
        endedMembershipIds: endedMemberships, endedRoleAssignmentIds: endedRoles, endedOperationalAssignmentIds: endedOps, movedAccountIds: moved, createdAt: now,
      };
      await repos.merges.add(record);
      audit.push({ action: 'update', entityType: 'personMerge', entityId: record.id, actor, after: record, reason });
      return { result: record, audit };
    });
  }

  private async compare(keepId: string, mergeId: string, actorPersonId: string): Promise<MergeComparison> {
    const { repos, clock } = this.deps;
    const keep = await repos.persons.getById(keepId);
    const merge = await repos.persons.getById(mergeId);
    if (!keep || !merge) throw new NotFoundError('أحد الملفين غير موجود.');
    const now = clock.nowIso();
    const blockers: string[] = [];
    if (keep.id === merge.id) blockers.push('لا يمكن دمج الشخص في نفسه');
    if (keep.status !== 'active') blockers.push('الملف المحتفَظ به غير نشط');
    if (merge.status === 'merged') blockers.push('الملف المراد دمجه مدموج مسبقًا');
    if (merge.id === actorPersonId) blockers.push('لا يجوز دمج ملفك الشخصي في ملف آخر');

    const keepContacts = await repos.contacts.listByPerson(keep.id);
    const mergeContacts = await repos.contacts.listByPerson(merge.id);
    const keepActive = keepContacts.filter((c) => c.status === 'active');
    const has = (list: readonly PersonContact[], c: PersonContact) => list.some((k) => k.kind === c.kind && k.normalizedValue === c.normalizedValue);
    const toCopy: PersonContact[] = [];
    const present: PersonContact[] = [];
    for (const c of mergeContacts.filter((x) => x.status === 'active')) {
      if (has(keepActive, c) || has(toCopy, c)) present.push(c);
      else toCopy.push(c);
    }
    let emailAction: MergeComparison['emailAction'] = 'none';
    const mergeEmail = merge.email ? normalizeEmail(merge.email) : null;
    if (mergeEmail) {
      const keepEmails = new Set<string>();
      const ke = keep.email ? normalizeEmail(keep.email) : null;
      if (ke) keepEmails.add(ke);
      for (const c of [...keepActive, ...toCopy]) if (c.kind === 'email') keepEmails.add(c.normalizedValue);
      if (!keepEmails.has(mergeEmail)) emailAction = keep.email ? 'addContact' : 'set';
    }

    const keepMemberships = await repos.memberships.listByPerson(keep.id);
    const mergeMemberships = (await repos.memberships.listByPerson(merge.id)).filter((m) => isMembershipActive(m, now));
    const membershipsToCopy = mergeMemberships.filter((m) => !keepMemberships.some((k) => k.serviceId === m.serviceId && isMembershipActive(k, now)));
    const membershipsCovered = mergeMemberships.filter((m) => !membershipsToCopy.includes(m));

    const keepRoles = await repos.roleAssignments.listByPerson(keep.id);
    const mergeRoles = (await repos.roleAssignments.listByPerson(merge.id)).filter((a) => isAssignmentActive(a, now));
    const rolesToCopy = mergeRoles.filter((a) => !keepRoles.some((k) => k.roleCode === a.roleCode && k.serviceId === a.serviceId && isAssignmentActive(k, now)));
    const rolesCovered = mergeRoles.filter((a) => !rolesToCopy.includes(a));

    const keepOps = await repos.operationalAssignments.listByPerson(keep.id);
    const mergeOps = (await repos.operationalAssignments.listByPerson(merge.id)).filter((a) => isAssignmentActive(a, now));
    const opsToCopy = mergeOps.filter((o) => !keepOps.some((k) => k.serviceId === o.serviceId && k.assignmentType === o.assignmentType && k.targetEntityId === o.targetEntityId && isAssignmentActive(k, now)));
    const opsCovered = mergeOps.filter((o) => !opsToCopy.includes(o));

    const keepAccounts = await repos.accounts.getByPersonId(keep.id);
    const mergeAccounts = await repos.accounts.getByPersonId(merge.id);
    if (keepAccounts.length > 0 && mergeAccounts.length > 0) blockers.push('لكلا الملفين حساب دخول؛ لا يوجد دمج آمن مضمون لحسابين');

    const fingerprint = fnv1a(JSON.stringify([
      keep.id, keep.updatedAt, keep.status, merge.id, merge.updatedAt, merge.status,
      keepContacts.map((c) => [c.id, c.updatedAt, c.status]), mergeContacts.map((c) => [c.id, c.updatedAt, c.status]),
      keepMemberships.map((m) => [m.id, m.updatedAt]), mergeMemberships.map((m) => [m.id, m.updatedAt]),
      keepRoles.map((a) => [a.id, a.status, a.endAt]), mergeRoles.map((a) => [a.id, a.status, a.endAt]),
      keepOps.map((a) => [a.id, a.status]), mergeOps.map((a) => [a.id, a.status]),
      keepAccounts.map((a) => [a.id, a.updatedAt]), mergeAccounts.map((a) => [a.id, a.updatedAt]),
    ]));

    return {
      keep: { person: keep, contacts: keepContacts }, merge: { person: merge, contacts: mergeContacts },
      contactsToCopy: toCopy, contactsAlreadyPresent: present, emailAction,
      membershipsToCopy, membershipsCovered, roleAssignmentsToCopy: rolesToCopy, roleAssignmentsCovered: rolesCovered,
      operationalToCopy: opsToCopy, operationalCovered: opsCovered,
      accountsToMove: keepAccounts.length === 0 ? mergeAccounts : [],
      blockers, fingerprint,
    };
  }
}
