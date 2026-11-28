/**
 * تحليل قوائم الإضافة بالجملة (نص ملصوق من إكسيل/CSV أو صفوف مقروءة من ملف xlsx). دوال نقية بلا أي اعتماد.
 * الأعمدة المعروفة: الاسم، الهاتف، الفصل، تاريخ الميلاد (يُقرأ ويُتجاهل بتنبيه: لا حقل له في النموذج الحالي).
 */
export interface ParsedRow {
  /** رقم السطر كما يراه المستخدم (يبدأ من 1 ويشمل سطر العنوان إن وُجد). */
  line: number;
  name: string;
  phone?: string;
  className?: string;
  birthdayIgnored: boolean;
  problems: string[];
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
/** هاتف مصري مكتوب في إكسيل كرقم يفقد الصفر الأول (1012345678): نعيده. */
export function fixPhone(v: string): string {
  const d = normalizeDigits(v).replace(/[\s()-]/g, '');
  return /^1[0-9]{9}$/.test(d) ? `0${d}` : d;
}
export function normalizeDigits(s: string): string {
  return s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

const NAME_HEAD = /^(الاسم|اسم|name|full ?name|الاسم الكامل)$/i;
const PHONE_HEAD = /^(الهاتف|هاتف|الموبايل|موبايل|التليفون|تليفون|رقم|رقم الهاتف|رقم الموبايل|phone|mobile|tel)$/i;
const CLASS_HEAD = /^(الفصل|فصل|class|الصف)$/i;
const BIRTH_HEAD = /(ميلاد|birth|dob)/i;

function splitLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (quoted) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else quoted = false; } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

function detectDelimiter(lines: string[]): string {
  const sample = lines.slice(0, 5).join('\n');
  if (sample.includes('\t')) return '\t';
  if (sample.includes(';')) return ';';
  if (sample.includes(',') || sample.includes('،')) return sample.includes(',') ? ',' : '،';
  return '\t';
}

function looksLikePhone(v: string): boolean {
  const d = normalizeDigits(v).replace(/[\s()+-]/g, '');
  return /^\d{7,15}$/.test(d);
}
function looksLikeDate(v: string): boolean {
  return /^\d{1,4}[/.-]\d{1,2}[/.-]\d{1,4}$/.test(normalizeDigits(v).trim());
}

/** يحلّل صفوفًا خامًا (مصفوفة خلايا) إلى صفوف مفهومة. */
export function parseTable(table: string[][]): { rows: ParsedRow[]; hadHeader: boolean } {
  const cells = table.map((r) => r.map((c) => (c ?? '').toString().trim()));
  const nonEmpty = cells.map((r, i) => ({ r, line: i + 1 })).filter((x) => x.r.some((c) => c !== ''));
  if (nonEmpty.length === 0) return { rows: [], hadHeader: false };
  const first = nonEmpty[0]!.r;
  const hadHeader = first.some((c) => NAME_HEAD.test(c));
  let nameCol = 0, phoneCol = -1, classCol = -1, birthCol = -1;
  if (hadHeader) {
    first.forEach((c, i) => {
      if (NAME_HEAD.test(c)) nameCol = i;
      else if (PHONE_HEAD.test(c)) phoneCol = i;
      else if (CLASS_HEAD.test(c)) classCol = i;
      else if (BIRTH_HEAD.test(c)) birthCol = i;
    });
  }
  const body = hadHeader ? nonEmpty.slice(1) : nonEmpty;
  const rows: ParsedRow[] = body.map(({ r, line }) => {
    const problems: string[] = [];
    const name = (r[nameCol] ?? '').replace(/\s+/g, ' ').trim();
    let phone: string | undefined;
    let className: string | undefined;
    let birthdayIgnored = false;
    if (hadHeader) {
      if (phoneCol >= 0 && r[phoneCol]) phone = fixPhone(r[phoneCol]!);
      if (classCol >= 0 && r[classCol]) className = r[classCol];
      if (birthCol >= 0 && r[birthCol]) birthdayIgnored = true;
    } else {
      for (const c of r.filter((_, i) => i !== nameCol)) {
        if (c === '') continue;
        if (looksLikeDate(c)) birthdayIgnored = true;
        else if (looksLikePhone(c) && phone === undefined) phone = fixPhone(c);
        else if (className === undefined) className = c;
      }
    }
    if (name.length < 2) problems.push('الاسم ناقص.');
    else if (/^\d+$/.test(normalizeDigits(name))) problems.push('الاسم أرقام فقط.');
    if (phone !== undefined && !looksLikePhone(phone)) problems.push('رقم الهاتف غير صالح.');
    return { line, name, ...(phone !== undefined ? { phone } : {}), ...(className !== undefined ? { className } : {}), birthdayIgnored, problems };
  });
  // تكرار داخل القائمة: نفس الاسم وهاتف متطابق أو غير مكتوب في أحدهما.
  const seen: ParsedRow[] = [];
  for (const row of rows) {
    if (row.problems.length > 0) continue;
    const prev = seen.find((x) => x.name === row.name && (x.phone === undefined || row.phone === undefined || x.phone === row.phone));
    if (prev) row.problems.push(`مكرر داخل القائمة (السطر ${prev.line}).`);
    else seen.push(row);
  }
  return { rows, hadHeader };
}

/** نص ملصوق (من إكسيل: تاب، أو CSV: فاصلة/فاصلة منقوطة). سطر لكل شخص. */
export function parseBulkText(text: string): { rows: ParsedRow[]; hadHeader: boolean } {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const delimiter = detectDelimiter(lines.filter((l) => l.trim() !== ''));
  return parseTable(lines.map((l) => splitLine(l, delimiter)));
}

/** مطابقة اسم الفصل المكتوب بالقائمة المتاحة. تعيد: المعرّف، أو 'none' أو 'ambiguous'. */
export function matchClass(typed: string, classes: readonly { id: string; label: string }[]): { id: string } | 'none' | 'ambiguous' {
  const norm = (s: string) => normalizeDigits(s).replace(/[—–-]/g, ' ').replace(/(^|\s)خدمة\s+/g, '$1').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const t = norm(typed);
  if (t === '') return 'none';
  const exact = classes.filter((c) => norm(c.label) === t);
  if (exact.length === 1) return { id: exact[0]!.id };
  const part = classes.filter((c) => norm(c.label).includes(t));
  if (part.length === 1) return { id: part[0]!.id };
  return part.length > 1 || exact.length > 1 ? 'ambiguous' : 'none';
}
