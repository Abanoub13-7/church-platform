import { nameSimilarity, normalizeEmail, type ContactKind, type ContactOwnerType, type Person, type PersonContact } from './person.ts';

export interface DuplicateCandidate {
  /** إن وُجد يُستثنى من المقارنة (فحص شخص قائم). */
  personId?: string;
  fullName: string;
  email?: string;
  contacts: { kind: ContactKind; normalizedValue: string; ownerType: ContactOwnerType }[];
}
export interface ExistingPersonView {
  person: Person;
  contacts: PersonContact[];
}
export type DuplicateReason =
  | 'EMAIL_MATCH'
  | 'SELF_PHONE_MATCH_SIMILAR_NAME'
  | 'SELF_PHONE_MATCH'
  | 'SHARED_CONTACT_SAME_NAME'
  | 'NAME_ONLY_NEAR_IDENTICAL';
export interface DuplicateMatch {
  personId: string;
  level: 'strong' | 'weak';
  score: number;
  reasons: DuplicateReason[];
}

/** عتبات تقنية قابلة للتعديل؛ الكشف تحذيري فقط ولا دمج تلقائي أبدًا (D13، Arch §9.1). */
export const THRESHOLDS = { selfPhoneName: 0.5, sharedContactName: 0.85, nameOnly: 0.95 } as const;

const isNumber = (k: ContactKind) => k === 'phone' || k === 'whatsapp';

/**
 * قواعد D13:
 * - قوية: تطابق بريد، أو رقم صاحبه self للطرفين مع تشابه اسم.
 * - ضعيفة: رقم مشترك صاحبه ولي أمر/مجهول مع تطابق شبه تام للاسم (الإخوة بنفس رقم ولي الأمر لا يُبلَّغون)،
 *   أو رقم self مشترك بلا تشابه اسم، أو تطابق شبه تام للاسم وحده.
 */
export function detectDuplicates(candidate: DuplicateCandidate, existing: readonly ExistingPersonView[]): DuplicateMatch[] {
  const results: DuplicateMatch[] = [];
  const candidateEmail = candidate.email ? normalizeEmail(candidate.email) : null;
  const candidateEmails = new Set<string>(candidateEmail ? [candidateEmail] : []);
  for (const c of candidate.contacts) if (c.kind === 'email') candidateEmails.add(c.normalizedValue);

  for (const { person, contacts } of existing) {
    if (person.status === 'merged' || person.id === candidate.personId) continue;
    const sim = nameSimilarity(candidate.fullName, person.fullName);
    const strong = new Set<DuplicateReason>();
    const weak = new Set<DuplicateReason>();

    const otherEmails = new Set<string>();
    const pe = person.email ? normalizeEmail(person.email) : null;
    if (pe) otherEmails.add(pe);
    for (const c of contacts) if (c.kind === 'email' && c.status === 'active') otherEmails.add(c.normalizedValue);
    for (const e of candidateEmails) if (otherEmails.has(e)) strong.add('EMAIL_MATCH');

    for (const mine of candidate.contacts) {
      if (!isNumber(mine.kind)) continue;
      for (const theirs of contacts) {
        if (theirs.status !== 'active' || !isNumber(theirs.kind) || theirs.normalizedValue !== mine.normalizedValue) continue;
        if (mine.ownerType === 'self' && theirs.ownerType === 'self') {
          if (sim >= THRESHOLDS.selfPhoneName) strong.add('SELF_PHONE_MATCH_SIMILAR_NAME');
          else weak.add('SELF_PHONE_MATCH');
        } else if (sim >= THRESHOLDS.sharedContactName) {
          weak.add('SHARED_CONTACT_SAME_NAME');
        }
      }
    }
    if (strong.size === 0 && weak.size === 0 && sim >= THRESHOLDS.nameOnly) weak.add('NAME_ONLY_NEAR_IDENTICAL');
    if (strong.size === 0 && weak.size === 0) continue;
    results.push({
      personId: person.id,
      level: strong.size > 0 ? 'strong' : 'weak',
      score: sim,
      reasons: [...strong, ...weak],
    });
  }
  return results.sort((a, b) => (a.level === b.level ? b.score - a.score : a.level === 'strong' ? -1 : 1));
}
