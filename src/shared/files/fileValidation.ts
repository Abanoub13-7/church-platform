import { ValidationError } from '../errors/appErrors.ts';

/** 20 ميجابايت (20 × 1024 × 1024 بايت). الحد الأقصى المسموح بالتساوي. */
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;

export type FileKind = 'pdf' | 'word' | 'excel' | 'image';
export type FileValidationCode =
  | 'FILE_NAME_INVALID' | 'FILE_EMPTY' | 'FILE_TOO_LARGE' | 'FILE_EXECUTABLE'
  | 'FILE_TYPE_UNSUPPORTED' | 'FILE_MIME_MISMATCH' | 'FILE_SIGNATURE_MISMATCH' | 'FILE_SIZE_MISMATCH';

export interface FileDescriptor {
  fileName: string;
  size: number;
  /** النوع الذي أبلغ عنه المتصفح (File.type)، قد يكون فارغًا. */
  declaredMimeType?: string;
}
export interface ValidatedFile {
  fileName: string;
  extension: string;
  kind: FileKind;
  mimeType: string;
  size: number;
}

function fail(code: FileValidationCode, message: string): never {
  throw new ValidationError(message, { details: { code } });
}

function startsWith(bytes: Uint8Array, sig: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  return sig.every((b, i) => bytes[offset + i] === b);
}
function ascii(text: string): number[] {
  return [...text].map((c) => c.charCodeAt(0));
}
function containsAscii(bytes: Uint8Array, text: string): boolean {
  const needle = ascii(text);
  const first = needle[0]!;
  outer: for (let i = 0; i <= bytes.length - needle.length; i++) {
    if (bytes[i] !== first) continue;
    for (let j = 1; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}
const PK_LOCAL_HEADER = [0x50, 0x4b, 0x03, 0x04];
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

interface TypeRule {
  kind: FileKind;
  mime: string;
  matches: (bytes: Uint8Array) => boolean;
}

/**
 * الأنواع المدعومة (Architecture §12: PDF، Word، Excel، صور). اختيار الصيغ الدقيقة قرار تقني موثّق (T11):
 * SVG مستبعد لإمكان احتوائه سكربتات، وHEIC مستبعد لضعف دعم المتصفحات.
 */
const RULES: Record<string, TypeRule> = {
  pdf: { kind: 'pdf', mime: 'application/pdf', matches: (b) => { for (let i = 0; i <= Math.min(1024, b.length - 5); i++) if (startsWith(b, ascii('%PDF-'), i)) return true; return false; } },
  doc: { kind: 'word', mime: 'application/msword', matches: (b) => startsWith(b, OLE2) },
  docx: { kind: 'word', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', matches: (b) => startsWith(b, PK_LOCAL_HEADER) && containsAscii(b, 'word/') },
  xls: { kind: 'excel', mime: 'application/vnd.ms-excel', matches: (b) => startsWith(b, OLE2) },
  xlsx: { kind: 'excel', mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', matches: (b) => startsWith(b, PK_LOCAL_HEADER) && containsAscii(b, 'xl/') },
  png: { kind: 'image', mime: 'image/png', matches: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  jpg: { kind: 'image', mime: 'image/jpeg', matches: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  jpeg: { kind: 'image', mime: 'image/jpeg', matches: (b) => startsWith(b, [0xff, 0xd8, 0xff]) },
  gif: { kind: 'image', mime: 'image/gif', matches: (b) => startsWith(b, ascii('GIF87a')) || startsWith(b, ascii('GIF89a')) },
  webp: { kind: 'image', mime: 'image/webp', matches: (b) => startsWith(b, ascii('RIFF')) && startsWith(b, ascii('WEBP'), 8) },
};
export const SUPPORTED_EXTENSIONS: readonly string[] = Object.keys(RULES);

/** امتدادات تنفيذية تُرفض حتى لو ظهرت في منتصف الاسم (خدعة الامتداد المزدوج: a.exe.pdf). */
const EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'bat', 'cmd', 'msi', 'scr', 'dll', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'ps1', 'sh', 'jar', 'apk', 'dmg', 'lnk', 'reg', 'hta', 'cpl', 'msc', 'pif',
]);
const GENERIC_MIMES = new Set(['', 'application/octet-stream']);

function isExecutableContent(b: Uint8Array): boolean {
  return (
    startsWith(b, [0x4d, 0x5a]) || // MZ (Windows PE)
    startsWith(b, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    startsWith(b, [0x23, 0x21]) || // #! shebang
    startsWith(b, [0xfe, 0xed, 0xfa, 0xce]) || startsWith(b, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWith(b, [0xce, 0xfa, 0xed, 0xfe]) || startsWith(b, [0xcf, 0xfa, 0xed, 0xfe]) || // Mach-O
    startsWith(b, [0xca, 0xfe, 0xba, 0xbe]) // Mach-O fat / Java class
  );
}

function extensionOf(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i < 0 ? '' : fileName.slice(i + 1).toLowerCase();
}

/** فحص ما قبل القراءة: لا يحتاج محتوى الملف، فيرفض الكبير قبل تحميله للذاكرة. */
export function validateFileDescriptor(file: FileDescriptor): { extension: string; rule: TypeRule } {
  const name = file.fileName;
  if (!name.trim() || name.length > 255 || /[\\/\u0000-\u001f\u007f]/.test(name)) {
    fail('FILE_NAME_INVALID', 'اسم الملف غير صالح.');
  }
  if (!Number.isSafeInteger(file.size) || file.size < 0) fail('FILE_SIZE_MISMATCH', 'حجم الملف غير صالح.');
  if (file.size === 0) fail('FILE_EMPTY', 'الملف فارغ.');
  if (file.size > MAX_FILE_SIZE_BYTES) fail('FILE_TOO_LARGE', 'حجم الملف يتجاوز الحد الأقصى المسموح (20 ميجابايت).');

  const segments = name.toLowerCase().split('.');
  if (segments.slice(1).some((s) => EXECUTABLE_EXTENSIONS.has(s))) {
    fail('FILE_EXECUTABLE', 'الملفات التنفيذية غير مسموح برفعها.');
  }
  const extension = extensionOf(name);
  const rule = RULES[extension];
  if (!rule) fail('FILE_TYPE_UNSUPPORTED', 'نوع الملف غير مدعوم. المسموح: PDF وWord وExcel وصور (PNG, JPG, GIF, WEBP).');

  const declared = (file.declaredMimeType ?? '').split(';')[0]!.trim().toLowerCase();
  if (!GENERIC_MIMES.has(declared) && declared !== rule.mime) {
    fail('FILE_MIME_MISMATCH', 'نوع الملف المعلن لا يطابق امتداده.');
  }
  return { extension, rule };
}

/** فحص المحتوى الفعلي (توقيع الملف). فحص أول لا يغني عن فحص الفيروسات. */
export function validateFileContent(file: FileDescriptor, bytes: Uint8Array): ValidatedFile {
  const { extension, rule } = validateFileDescriptor(file);
  if (bytes.length !== file.size) fail('FILE_SIZE_MISMATCH', 'حجم الملف المقروء لا يطابق الحجم المعلن.');
  if (isExecutableContent(bytes)) fail('FILE_EXECUTABLE', 'الملفات التنفيذية غير مسموح برفعها.');
  if (!rule.matches(bytes)) fail('FILE_SIGNATURE_MISMATCH', 'محتوى الملف لا يطابق امتداده.');
  return { fileName: file.fileName, extension, kind: rule.kind, mimeType: rule.mime, size: file.size };
}
