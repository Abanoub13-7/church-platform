import type { ActorContext } from '../../../shared/application/actor.ts';
import { ConflictError, NotFoundError, PermissionError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { runAudited } from '../../audit/application/auditedOperation.ts';
import type { AuditEventInput } from '../../audit/domain/auditEvent.ts';
import { SETTING_KEYS } from '../../platform-admin/domain/appSetting.ts';
import { detectDuplicates, type DuplicateCandidate, type DuplicateMatch, type ExistingPersonView } from '../domain/duplicateDetection.ts';
import {
  CONTACT_KINDS, CONTACT_OWNER_TYPES, DEFAULT_CALLING_CODE, nameSimilarity, normalizeCallingCode, normalizeContactValue, normalizeEmail, normalizeName, validateFullName,
  type ContactKind, type ContactOwnerType, type Person, type PersonContact, type PersonStatus,
} from '../domain/person.ts';
import { IDENTITY_STORES } from '../domain/repositories.ts';
import type { Permission } from '../domain/roles.ts';
import type { ServiceMembership } from '../domain/service.ts';
import type { Authorizer, Grant } from './authorizer.ts';
import type { IdentityDeps } from './identityDeps.ts';
import { PersonScopeResolver, scopeHas, type PersonScope } from './personScopeResolver.ts';
import type { Session } from './session.ts';

export interface ContactInput {
  kind: ContactKind;
  rawValue: string;
  ownerType: ContactOwnerType;
  ownerName?: string;
  relationNote?: string;
  notes?: string;
  isPrimary?: boolean;
}
export interface CreatePersonInput {
  fullName: string;
  email?: string;
  contacts?: ContactInput[];
  /** مطلوب لأمين الخدمة (يُنشأ للشخص عضوية في الخدمة فيدخل نطاقه). اختياري للمدير العام. */
  serviceId?: string;
  membershipType?: string;
}
export interface ContactMetadataPatch {
  ownerType?: ContactOwnerType;
  ownerName?: string | null;
  relationNote?: string | null;
  notes?: string | null;
  needsReview?: boolean;
}

/** عرض الشخص: بيانات الاتصال (phone/email) تظهر فقط لمن يملك صلاحية رؤيتها ضمن النطاق (N11). */
export interface PersonView {
  id: string;
  fullName: string;
  status: PersonStatus;
  mergedIntoPersonId?: string | null;
  createdAt: string;
  updatedAt: string;
  phone?: string;
  email?: string;
  contactsVisible: boolean;
}
export interface ContactView {
  id: string;
  personId: string;
  kind: ContactKind;
  status: 'active' | 'inactive';
  isPrimary: boolean;
  ownerType: ContactOwnerType;
  needsReview: boolean;
  /** null عند الإخفاء (N11). */
  rawValue: string | null;
  normalizedValue: string | null;
  ownerName?: string;
  relationNote?: string;
  notes?: string;
  masked: boolean;
}
/** تقرير التكرار بأقل معلومات: ما خارج نطاق المستخدم يُعدّ فقط، بلا هوية ولا درجة ولا أسباب. */
export interface DuplicateReport {
  matches: DuplicateMatch[];
  hiddenCount: number;
}

const WRITE_STORES = [IDENTITY_STORES.persons, IDENTITY_STORES.contacts, IDENTITY_STORES.memberships];
const VIEW_PERMS: readonly Permission[] = ['person.view', 'person.viewAssigned'];
const CONTACT_VIEW_PERMS: readonly Permission[] = ['person.contacts.view', 'person.contactsAssigned.view'];

function optional<K extends string>(key: K, value: string | undefined | null): { [P in K]?: string } {
  const v = value?.trim();
  return v ? ({ [key]: v } as { [P in K]?: string }) : {};
}

/**
 * D13 (البديل A): كل رقم سجل مستقل؛ القيمة الأصلية لا تُعدَّل ولا تُحذف ولا تُستبدل (الإصلاح = سجل جديد + تعطيل القديم).
 * N7/N11: كل قراءة وكتابة تمر بنطاق الأشخاص (PersonScopeResolver): المدير العام الكل، الأمين خدمته، الخادم مخدومو فصله الحالي.
 * خارج النطاق = NotFoundError (لا فرق بين "غير موجود" و"خارج نطاقك" فلا تسريب).
 */
export class PersonService {
  private readonly deps: IdentityDeps;
  private readonly auth: Authorizer;
  private readonly resolver: PersonScopeResolver;

  constructor(deps: IdentityDeps, auth: Authorizer) {
    this.deps = deps;
    this.auth = auth;
    this.resolver = new PersonScopeResolver(deps);
  }

  async createPerson(session: Session | null, input: CreatePersonInput): Promise<{ person: PersonView; contacts: ContactView[]; duplicates: DuplicateReport }> {
    const grants = await this.auth.authorizeAny(session, ['person.create']);
    const { repos, ids, clock } = this.deps;
    const { grant, serviceId } = await this.resolveCreationService(grants, input.serviceId);
    const actor: ActorContext = { ...grant.actor, serviceId };
    const fullName = validateFullName(input.fullName);
    let email: string | undefined;
    if (input.email !== undefined && input.email.trim() !== '') {
      if (normalizeEmail(input.email) === null) throw new ValidationError('البريد الإلكتروني غير صالح.');
      email = input.email.trim();
    }
    const code = await this.callingCode();
    const now = clock.nowIso();
    const personId = ids.next();
    const contacts = (input.contacts ?? []).map((c) => this.buildContact(personId, c, actor, now, code));
    this.assertSinglePrimary(contacts);

    const found = await this.findDuplicates({
      fullName, ...(email !== undefined ? { email } : {}),
      contacts: contacts.map((c) => ({ kind: c.kind, normalizedValue: c.normalizedValue, ownerType: c.ownerType })),
    });

    const base: Person = { id: personId, fullName, status: 'active', createdAt: now, createdBy: actor.actorId, updatedAt: now, updatedBy: actor.actorId, ...(email !== undefined ? { email } : {}) };
    const person = this.withDerivedPhone(base, contacts);
    await runAudited(this.deps, WRITE_STORES, async () => {
      await repos.persons.add(person);
      const audit: AuditEventInput[] = [{ action: 'create', entityType: 'person', entityId: personId, actor, after: person }];
      for (const c of contacts) {
        await repos.contacts.add(c);
        audit.push({ action: 'create', entityType: 'personContact', entityId: c.id, actor, after: c });
      }
      if (serviceId !== null) {
        const membership: ServiceMembership = {
          id: ids.next(), personId, serviceId, membershipType: input.membershipType?.trim() || 'member', status: 'active',
          startDate: now, endDate: null, createdAt: now, updatedAt: now,
        };
        await repos.memberships.add(membership);
        audit.push({ action: 'create', entityType: 'serviceMembership', entityId: membership.id, actor, after: membership });
      }
      return { result: undefined, audit };
    });
    const scope = await this.resolver.resolve(grants, ['person.create']);
    return {
      person: this.toPersonView(person, true),
      contacts: contacts.map((c) => this.toContactView(c, true)),
      duplicates: this.report(found, scope),
    };
  }

  async addContact(session: Session | null, personId: string, input: ContactInput): Promise<ContactView> {
    const actor = await this.requireInScope(session, ['person.update'], personId);
    const { repos, clock } = this.deps;
    const code = await this.callingCode();
    const contact = await runAudited(this.deps, WRITE_STORES, async () => {
      const person = await this.requireEditablePerson(personId);
      const now = clock.nowIso();
      const created = this.buildContact(person.id, input, actor, now, code);
      const existing = await repos.contacts.listByPerson(person.id);
      const audit: AuditEventInput[] = [];
      let all = existing;
      if (created.isPrimary) {
        const { demoted, events } = this.demoteOthers(existing, created.kind, created.id, actor, now);
        for (const d of demoted) await repos.contacts.update(d);
        audit.push(...events);
        all = existing.map((c) => demoted.find((d) => d.id === c.id) ?? c);
      }
      await repos.contacts.add(created);
      audit.push({ action: 'create', entityType: 'personContact', entityId: created.id, actor, after: created });
      await this.syncPerson(person, [...all, created], actor, now, audit);
      return { result: created, audit };
    });
    return this.toContactView(contact, true);
  }

  /** تعديل بيانات الوصف فقط (صاحب الرقم وعلاقته وملاحظاته). القيمة الأصلية ثابتة (وتحميها المستودعات أيضًا). */
  async updateContactMetadata(session: Session | null, contactId: string, patch: ContactMetadataPatch): Promise<ContactView> {
    const { repos, clock } = this.deps;
    const actor = await this.requireInScopeOfContact(session, contactId);
    if (patch.ownerType !== undefined && !CONTACT_OWNER_TYPES.includes(patch.ownerType)) throw new ValidationError('نوع صاحب الرقم غير معروف.');
    const next = await runAudited(this.deps, WRITE_STORES, async () => {
      const current = await this.requireContact(contactId);
      const now = clock.nowIso();
      const updated: PersonContact = {
        ...current,
        ownerType: patch.ownerType ?? current.ownerType,
        needsReview: patch.needsReview ?? current.needsReview,
        updatedAt: now, updatedBy: actor.actorId,
      };
      for (const key of ['ownerName', 'relationNote', 'notes'] as const) {
        if (patch[key] === undefined) continue;
        delete updated[key];
        const v = patch[key]?.trim();
        if (v) updated[key] = v;
      }
      await repos.contacts.update(updated);
      return { result: updated, audit: { action: 'update', entityType: 'personContact', entityId: updated.id, actor, before: current, after: updated } };
    });
    return this.toContactView(next, true);
  }

  async setPrimaryContact(session: Session | null, contactId: string): Promise<ContactView> {
    const { repos, clock } = this.deps;
    const actor = await this.requireInScopeOfContact(session, contactId);
    const promoted = await runAudited(this.deps, WRITE_STORES, async () => {
      const current = await this.requireContact(contactId);
      if (current.status !== 'active') throw new ValidationError('لا يمكن جعل رقم معطَّل أساسيًا.');
      const person = await this.requireEditablePerson(current.personId);
      const now = clock.nowIso();
      const siblings = await repos.contacts.listByPerson(person.id);
      const { demoted, events } = this.demoteOthers(siblings, current.kind, current.id, actor, now);
      for (const d of demoted) await repos.contacts.update(d);
      const next: PersonContact = { ...current, isPrimary: true, updatedAt: now, updatedBy: actor.actorId };
      await repos.contacts.update(next);
      const audit: AuditEventInput[] = [...events, { action: 'update', entityType: 'personContact', entityId: next.id, actor, before: current, after: next }];
      const all = siblings.map((c) => (c.id === next.id ? next : demoted.find((d) => d.id === c.id) ?? c));
      await this.syncPerson(person, all, actor, now, audit);
      return { result: next, audit };
    });
    return this.toContactView(promoted, true);
  }

  /** التعطيل بدل الحذف (D13). الرقم المعطَّل يبقى محفوظًا ويفقد صفة الأساسي. */
  async deactivateContact(session: Session | null, contactId: string): Promise<ContactView> {
    return this.setContactStatus(session, contactId, 'inactive');
  }
  async reactivateContact(session: Session | null, contactId: string): Promise<ContactView> {
    return this.setContactStatus(session, contactId, 'active');
  }

  async updatePerson(session: Session | null, personId: string, patch: { fullName?: string; email?: string | null; status?: Extract<PersonStatus, 'active' | 'inactive'> }): Promise<PersonView> {
    const actor = await this.requireInScope(session, ['person.update'], personId);
    const { repos, clock } = this.deps;
    const next = await runAudited(this.deps, WRITE_STORES, async () => {
      const current = await this.requireEditablePerson(personId);
      const updated: Person = { ...current, updatedAt: clock.nowIso(), updatedBy: actor.actorId };
      if (patch.fullName !== undefined) updated.fullName = validateFullName(patch.fullName);
      if (patch.status !== undefined) updated.status = patch.status;
      if (patch.email !== undefined) {
        delete updated.email;
        if (patch.email !== null && patch.email.trim() !== '') {
          if (normalizeEmail(patch.email) === null) throw new ValidationError('البريد الإلكتروني غير صالح.');
          updated.email = patch.email.trim();
        }
      }
      await repos.persons.update(updated);
      return { result: updated, audit: { action: 'update', entityType: 'person', entityId: updated.id, actor, before: current, after: updated } };
    });
    return this.toPersonView(next, true);
  }

  /** N11: النطاق داخل الخدمة نفسها. خارج النطاق ← NotFoundError. بيانات الاتصال تُخفى (rawValue=null) دون صلاحية رؤيتها. */
  async getPerson(session: Session | null, personId: string): Promise<{ person: PersonView; contacts: ContactView[] }> {
    const grants = await this.auth.authorizeAny(session, VIEW_PERMS);
    const scope = await this.resolver.resolve(grants, VIEW_PERMS);
    if (!scopeHas(scope, personId)) throw new NotFoundError('الشخص غير موجود.');
    const person = await this.deps.repos.persons.getById(personId);
    if (!person) throw new NotFoundError('الشخص غير موجود.');
    const visible = await this.contactsVisibleFor(session, personId);
    const contacts = await this.deps.repos.contacts.listByPerson(personId);
    return { person: this.toPersonView(person, visible), contacts: contacts.map((c) => this.toContactView(c, visible)) };
  }

  async searchPersons(session: Session | null, criteria: { text?: string; status?: PersonStatus } = {}): Promise<PersonView[]> {
    const grants = await this.auth.authorizeAny(session, VIEW_PERMS);
    const scope = await this.resolver.resolve(grants, VIEW_PERMS);
    const contactGrants = await this.auth.grants(session, CONTACT_VIEW_PERMS);
    const contactScope = await this.resolver.resolve(contactGrants, CONTACT_VIEW_PERMS);
    const all = await this.deps.repos.persons.list(criteria.status ? { status: criteria.status } : {});
    const q = criteria.text ? normalizeName(criteria.text) : '';
    return all
      .filter((p) => scopeHas(scope, p.id))
      .filter((p) => !q || normalizeName(p.fullName).includes(q))
      .map((p) => this.toPersonView(p, scopeHas(contactScope, p.id)));
  }

  /** مراجعة التكرار المحتمل لشخص قائم: صلاحية المدير العام فقط. لا دمج تلقائي. */
  async reviewDuplicates(session: Session | null, personId: string): Promise<DuplicateMatch[]> {
    await this.auth.authorize(session, 'person.duplicate.review');
    const person = await this.deps.repos.persons.getById(personId);
    if (!person) throw new NotFoundError('الشخص غير موجود.');
    const contacts = await this.deps.repos.contacts.listByPerson(personId);
    return this.findDuplicates({
      personId, fullName: person.fullName, ...(person.email ? { email: person.email } : {}),
      contacts: contacts.filter((c) => c.status === 'active').map((c) => ({ kind: c.kind, normalizedValue: c.normalizedValue, ownerType: c.ownerType })),
    });
  }

  // ───── داخلي ─────
  private async callingCode(): Promise<string> {
    const s = await this.deps.settingsRepo.get(SETTING_KEYS.defaultCallingCode);
    if (!s || typeof s.value !== 'string') return DEFAULT_CALLING_CODE;
    try { return normalizeCallingCode(s.value); } catch { return DEFAULT_CALLING_CODE; }
  }

  private async resolveCreationService(grants: readonly Grant[], requested: string | undefined): Promise<{ grant: Grant; serviceId: string | null }> {
    const central = grants.find((g) => g.role.serviceCode === null);
    if (requested !== undefined) {
      const service = await this.deps.repos.services.getById(requested);
      if (!service) throw new NotFoundError('الخدمة غير موجودة.');
      const own = grants.find((g) => g.assignment.serviceId === requested);
      const grant = central ?? own;
      if (!grant) throw new PermissionError();
      return { grant, serviceId: requested };
    }
    if (central) return { grant: central, serviceId: null };
    const serviceIds = [...new Set(grants.map((g) => g.assignment.serviceId))];
    const only = serviceIds[0];
    if (serviceIds.length !== 1 || only == null) throw new ValidationError('حدّد الخدمة التي يُنشأ فيها الشخص.');
    return { grant: grants[0]!, serviceId: only };
  }

  /** تفويض + تحقق أن الشخص داخل نطاق الصلاحية. خارج النطاق ← NotFoundError. */
  private async requireInScope(session: Session | null, permissions: readonly Permission[], personId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, permissions);
    const scope = await this.resolver.resolve(grants, permissions);
    if (!scopeHas(scope, personId)) throw new NotFoundError('الشخص غير موجود.');
    const grant = grants.find((g) => g.role.serviceCode === null) ?? grants[0]!;
    return grant.actor;
  }

  private async requireInScopeOfContact(session: Session | null, contactId: string): Promise<ActorContext> {
    const grants = await this.auth.authorizeAny(session, ['person.update']);
    const contact = await this.requireContact(contactId);
    const scope = await this.resolver.resolve(grants, ['person.update']);
    if (!scopeHas(scope, contact.personId)) throw new NotFoundError('وسيلة الاتصال غير موجودة.');
    return (grants.find((g) => g.role.serviceCode === null) ?? grants[0]!).actor;
  }

  private async contactsVisibleFor(session: Session | null, personId: string): Promise<boolean> {
    const grants = await this.auth.grants(session, CONTACT_VIEW_PERMS);
    return scopeHas(await this.resolver.resolve(grants, CONTACT_VIEW_PERMS), personId);
  }

  private toPersonView(p: Person, contactsVisible: boolean): PersonView {
    return {
      id: p.id, fullName: p.fullName, status: p.status, createdAt: p.createdAt, updatedAt: p.updatedAt, contactsVisible,
      ...(p.mergedIntoPersonId !== undefined ? { mergedIntoPersonId: p.mergedIntoPersonId } : {}),
      ...(contactsVisible && p.phone !== undefined ? { phone: p.phone } : {}),
      ...(contactsVisible && p.email !== undefined ? { email: p.email } : {}),
    };
  }

  private toContactView(c: PersonContact, visible: boolean): ContactView {
    const base: ContactView = {
      id: c.id, personId: c.personId, kind: c.kind, status: c.status, isPrimary: c.isPrimary, ownerType: c.ownerType, needsReview: c.needsReview,
      rawValue: visible ? c.rawValue : null, normalizedValue: visible ? c.normalizedValue : null, masked: !visible,
    };
    if (!visible) return base;
    return { ...base, ...optional('ownerName', c.ownerName), ...optional('relationNote', c.relationNote), ...optional('notes', c.notes) };
  }

  private report(found: DuplicateMatch[], scope: PersonScope): DuplicateReport {
    const matches = found.filter((m) => scopeHas(scope, m.personId));
    return { matches, hiddenCount: found.length - matches.length };
  }

  private async findDuplicates(candidate: DuplicateCandidate): Promise<DuplicateMatch[]> {
    const persons = await this.deps.repos.persons.list();
    const views: ExistingPersonView[] = [];
    for (const person of persons) views.push({ person, contacts: await this.deps.repos.contacts.listByPerson(person.id) });
    return detectDuplicates(candidate, views);
  }

  private buildContact(personId: string, input: ContactInput, actor: ActorContext, now: string, callingCode: string): PersonContact {
    if (!CONTACT_KINDS.includes(input.kind)) throw new ValidationError('نوع وسيلة الاتصال غير معروف.');
    if (!CONTACT_OWNER_TYPES.includes(input.ownerType)) throw new ValidationError('نوع صاحب الرقم غير معروف.');
    if (input.rawValue.trim() === '') throw new ValidationError('قيمة وسيلة الاتصال مطلوبة.');
    return {
      id: this.deps.ids.next(), personId, kind: input.kind, rawValue: input.rawValue,
      normalizedValue: normalizeContactValue(input.kind, input.rawValue, callingCode),
      ownerType: input.ownerType, isPrimary: input.isPrimary === true, needsReview: false, status: 'active',
      ...optional('ownerName', input.ownerName), ...optional('relationNote', input.relationNote), ...optional('notes', input.notes),
      createdAt: now, createdBy: actor.actorId, updatedAt: now, updatedBy: actor.actorId,
    };
  }

  private assertSinglePrimary(contacts: PersonContact[]): void {
    for (const kind of CONTACT_KINDS) {
      if (contacts.filter((c) => c.kind === kind && c.isPrimary).length > 1) throw new ValidationError('لا يجوز أكثر من وسيلة اتصال أساسية واحدة من كل نوع.');
    }
  }

  private withDerivedPhone(person: Person, contacts: readonly PersonContact[]): Person {
    const primary = contacts.find((c) => c.kind === 'phone' && c.isPrimary && c.status === 'active');
    const next: Person = { ...person };
    delete next.phone;
    if (primary) next.phone = primary.rawValue;
    return next;
  }

  private demoteOthers(existing: readonly PersonContact[], kind: ContactKind, keepId: string, actor: ActorContext, now: string) {
    const demoted: PersonContact[] = [];
    const events: AuditEventInput[] = [];
    for (const c of existing) {
      if (c.kind === kind && c.isPrimary && c.id !== keepId) {
        const d: PersonContact = { ...c, isPrimary: false, updatedAt: now, updatedBy: actor.actorId };
        demoted.push(d);
        events.push({ action: 'update', entityType: 'personContact', entityId: c.id, actor, before: c, after: d });
      }
    }
    return { demoted, events };
  }

  private async syncPerson(person: Person, contacts: readonly PersonContact[], actor: ActorContext, now: string, audit: AuditEventInput[]): Promise<void> {
    const derived = this.withDerivedPhone(person, contacts);
    if (derived.phone === person.phone) return;
    const next: Person = { ...derived, updatedAt: now, updatedBy: actor.actorId };
    await this.deps.repos.persons.update(next);
    audit.push({ action: 'update', entityType: 'person', entityId: person.id, actor, before: person, after: next });
  }

  private async setContactStatus(session: Session | null, contactId: string, status: 'active' | 'inactive'): Promise<ContactView> {
    const { repos, clock } = this.deps;
    const actor = await this.requireInScopeOfContact(session, contactId);
    const next = await runAudited(this.deps, WRITE_STORES, async () => {
      const current = await this.requireContact(contactId);
      if (current.status === status) throw new ConflictError('الحالة الحالية مطابقة للمطلوب.');
      const person = await this.requireEditablePerson(current.personId);
      const now = clock.nowIso();
      const updated: PersonContact = { ...current, status, isPrimary: status === 'inactive' ? false : current.isPrimary, updatedAt: now, updatedBy: actor.actorId };
      await repos.contacts.update(updated);
      const audit: AuditEventInput[] = [{ action: status === 'inactive' ? 'suspend' : 'activate', entityType: 'personContact', entityId: updated.id, actor, before: current, after: updated }];
      const all = (await repos.contacts.listByPerson(person.id)).map((c) => (c.id === updated.id ? updated : c));
      await this.syncPerson(person, all, actor, now, audit);
      return { result: updated, audit };
    });
    return this.toContactView(next, true);
  }

  private async requireEditablePerson(personId: string): Promise<Person> {
    const person = await this.deps.repos.persons.getById(personId);
    if (!person) throw new NotFoundError('الشخص غير موجود.');
    if (person.status === 'merged') throw new ValidationError('لا يمكن تعديل سجل شخص مدموج.');
    return person;
  }

  private async requireContact(contactId: string): Promise<PersonContact> {
    const c = await this.deps.repos.contacts.getById(contactId);
    if (!c) throw new NotFoundError('وسيلة الاتصال غير موجودة.');
    return c;
  }
}

export { nameSimilarity };
