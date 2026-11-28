import { ConflictError, ValidationError } from '../../../shared/errors/appErrors.ts';

export type PersonStatus = 'active' | 'inactive' | 'merged';

export interface Person {
  id: string;
  fullName: string;
  /** الرقم الأساسي للعرض (منسوخ من جهة الاتصال الأساسية من نوع phone). لا يُعدَّل إلا عبر الخدمة. */
  phone?: string;
  email?: string;
  status: PersonStatus;
  mergedIntoPersonId?: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

/** D13 (البديل A): كل رقم/بريد سجل مستقل مرتبط بصاحبه وعلاقته. لا حذف ولا استبدال للقيمة الأصلية. */
export const CONTACT_KINDS = ['phone', 'whatsapp', 'email'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];
export const CONTACT_OWNER_TYPES = ['self', 'father', 'mother', 'guardian', 'sibling', 'other', 'unknown'] as const;
export type ContactOwnerType = (typeof CONTACT_OWNER_TYPES)[number];

export interface PersonContact {
  id: string;
  personId: string;
  kind: ContactKind;
  /** القيمة كما أُدخلت حرفيًا. لا تتغير أبدًا. */
  rawValue: string;
  /** للبحث والمقارنة فقط. */
  normalizedValue: string;
  ownerType: ContactOwnerType;
  ownerName?: string;
  relationNote?: string;
  notes?: string;
  /** واحد على الأكثر لكل (شخص، نوع) وبين السجلات النشطة. */
  isPrimary: boolean;
  needsReview: boolean;
  /** inactive بدل الحذف. */
  status: 'active' | 'inactive';
  legacyRef?: string;
  /** N10: عند الدمج تُنسخ القيم المغايرة إلى الشخص المحتفَظ به مع حفظ مصدرها؛ الأصل يبقى على الملف المدموج. */
  sourceContactId?: string;
  sourcePersonId?: string;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const PERSIAN = '۰۱۲۳۴۵۶۷۸۹';

export function toAsciiDigits(text: string): string {
  return [...text]
    .map((c) => {
      const a = ARABIC_INDIC.indexOf(c);
      if (a >= 0) return String(a);
      const p = PERSIAN.indexOf(c);
      return p >= 0 ? String(p) : c;
    })
    .join('');
}

/** N15 (معتمد): الافتراضي لمصر +20. يُخزَّن في appSettings ويغيّره المدير العام. */
export const DEFAULT_CALLING_CODE = '20';

/** يقبل "+20" أو "20" أو "0020" ويعيد الأرقام فقط (1–4 أرقام لا تبدأ بصفر). */
export function normalizeCallingCode(raw: string): string {
  let d = toAsciiDigits(raw.trim()).replace(/[\s()-]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  if (!/^[1-9]\d{0,3}$/.test(d)) throw new ValidationError('رمز البلد غير صالح (مثال: +20).');
  return d;
}

/**
 * تطبيع رقم للمقارنة فقط (القيمة الأصلية rawValue تُحفظ دائمًا كما هي). يعيد null إن لم يكن رقمًا صالحًا (7–15 رقمًا).
 * مع defaultCallingCode: الرقم المحلي (يبدأ بصفر) والدولي بدون + (يبدأ برمز البلد بطول معقول) والدولي بـ + أو 00
 * يُطبَّعون إلى الصيغة الدولية نفسها فيتطابقون.
 */
export function normalizePhone(raw: string, defaultCallingCode?: string): string | null {
  const s = toAsciiDigits(raw.trim());
  let plus = s.startsWith('+');
  let digits = s.replace(/\D/g, '');
  if (!plus && digits.startsWith('00')) {
    plus = true;
    digits = digits.slice(2);
  }
  if (digits.length < 7 || digits.length > 15) return null;
  if (plus) return `+${digits}`;
  if (defaultCallingCode) {
    const code = defaultCallingCode.replace(/\D/g, '');
    if (digits.startsWith('0')) {
      const full = `${code}${digits.slice(1)}`;
      return full.length > 15 ? null : `+${full}`;
    }
    if (digits.startsWith(code) && digits.length >= code.length + 8) return `+${digits}`;
  }
  return digits;
}

export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
}

export function normalizeContactValue(kind: ContactKind, raw: string, defaultCallingCode?: string): string {
  const n = kind === 'email' ? normalizeEmail(raw) : normalizePhone(raw, defaultCallingCode);
  if (n === null) {
    throw new ValidationError(kind === 'email' ? 'البريد الإلكتروني غير صالح.' : 'رقم الهاتف غير صالح (7 إلى 15 رقمًا).');
  }
  return n;
}

/** تطبيع الاسم العربي للمقارنة: إزالة التشكيل والتطويل وتوحيد الألف والياء والتاء المربوطة. */
export function normalizeName(name: string): string {
  return toAsciiDigits(name)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function nameSimilarity(a: string, b: string): number {
  const ta = new Set(normalizeName(a).split(' ').filter(Boolean));
  const tb = new Set(normalizeName(b).split(' ').filter(Boolean));
  if (ta.size === 0 || tb.size === 0) return 0;
  let common = 0;
  for (const t of ta) if (tb.has(t)) common += 1;
  return (2 * common) / (ta.size + tb.size);
}

export function validateFullName(name: string): string {
  const n = name.trim().replace(/\s+/g, ' ');
  if (n.length < 2) throw new ValidationError('الاسم الكامل مطلوب.');
  if (n.length > 200) throw new ValidationError('الاسم الكامل طويل جدًا.');
  return n;
}

/**
 * D13 على مستوى المستودع: لا تتغير القيمة الأصلية ولا هوية السجل. المسموح: normalizedValue (إعادة التطبيع N15) والوصف والحالة والأساسي.
 * تستدعيه كل محوّلات التخزين عند update حتى لا تعتمد الحماية على الخدمة وحدها.
 */
export function assertContactUpdateAllowed(previous: PersonContact, next: PersonContact): void {
  const immutable: (keyof PersonContact)[] = ['id', 'personId', 'kind', 'rawValue', 'createdAt', 'createdBy', 'sourceContactId', 'sourcePersonId', 'legacyRef'];
  for (const key of immutable) {
    if (previous[key] !== next[key]) {
      throw new ConflictError('القيمة الأصلية لوسيلة الاتصال وهويتها لا تُعدَّل (D13). عطّل السجل وأضف سجلًا جديدًا.', { details: { field: key } });
    }
  }
}
