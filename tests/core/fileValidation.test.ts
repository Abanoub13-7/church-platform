import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FILE_SIZE_BYTES, validateFileContent, validateFileDescriptor } from '../../src/shared/files/fileValidation.ts';
import { ValidationError } from '../../src/shared/errors/appErrors.ts';
import * as S from '../support/fileSamples.ts';

const ok = (fileName: string, b: Uint8Array, mime?: string) =>
  validateFileContent({ fileName, size: b.length, ...(mime !== undefined ? { declaredMimeType: mime } : {}) }, b);
const code = (fn: () => unknown) => {
  try { fn(); } catch (e) { return (e as ValidationError).details as { code: string }; }
  return assert.fail('لم يُرفض');
};

test('يقبل كل الأنواع المدعومة بتوقيع صحيح', () => {
  assert.equal(ok('a.pdf', S.PDF(), 'application/pdf').kind, 'pdf');
  assert.equal(ok('a.docx', S.DOCX()).kind, 'word');
  assert.equal(ok('a.doc', S.OLE()).kind, 'word');
  assert.equal(ok('a.xlsx', S.XLSX()).kind, 'excel');
  assert.equal(ok('a.xls', S.OLE()).kind, 'excel');
  for (const [n, b] of [['a.png', S.PNG()], ['a.jpg', S.JPG()], ['a.jpeg', S.JPG()], ['a.gif', S.GIF()], ['a.webp', S.WEBP()]] as const) {
    assert.equal(ok(n, b).kind, 'image', n);
  }
});

test('الامتداد غير حساس لحالة الأحرف ويقبل أسماء عربية', () => {
  assert.equal(ok('تقرير الاجتماع.PDF', S.PDF()).extension, 'pdf');
});

test('الحد الأقصى 20MB: يقبل المساوي ويرفض ما زاد بايتًا واحدًا', () => {
  const exact = new Uint8Array(MAX_FILE_SIZE_BYTES);
  exact.set(S.PDF(), 0);
  assert.equal(ok('big.pdf', exact).size, 20 * 1024 * 1024);
  assert.equal(code(() => validateFileDescriptor({ fileName: 'big.pdf', size: MAX_FILE_SIZE_BYTES + 1 })).code, 'FILE_TOO_LARGE');
});

test('الفحص المسبق يرفض الكبير دون الحاجة لمحتوى', () => {
  assert.equal(code(() => validateFileDescriptor({ fileName: 'x.png', size: 21 * 1024 * 1024 })).code, 'FILE_TOO_LARGE');
});

test('يرفض الفارغ وحجمًا غير صالح وعدم تطابق الحجم المعلن', () => {
  assert.equal(code(() => validateFileDescriptor({ fileName: 'a.pdf', size: 0 })).code, 'FILE_EMPTY');
  assert.equal(code(() => validateFileDescriptor({ fileName: 'a.pdf', size: -1 })).code, 'FILE_SIZE_MISMATCH');
  assert.equal(code(() => validateFileDescriptor({ fileName: 'a.pdf', size: 1.5 })).code, 'FILE_SIZE_MISMATCH');
  assert.equal(code(() => validateFileContent({ fileName: 'a.pdf', size: 10 }, S.PDF())).code, 'FILE_SIZE_MISMATCH');
});

test('يرفض أنواعًا غير مدعومة (txt, svg, html, بلا امتداد)', () => {
  for (const n of ['a.txt', 'a.svg', 'a.html', 'noext', 'a.zip', 'a.heic']) {
    assert.equal(code(() => ok(n, S.PDF())).code, 'FILE_TYPE_UNSUPPORTED', n);
  }
});

test('يرفض التنفيذيات بالامتداد وبالامتداد المزدوج', () => {
  for (const n of ['setup.exe', 'run.bat', 'a.exe.pdf', 'x.js.png', 'inst.msi', 'tool.sh']) {
    assert.equal(code(() => ok(n, S.PDF())).code, 'FILE_EXECUTABLE', n);
  }
  assert.equal(ok('example.com.pdf', S.PDF()).extension, 'pdf'); // لا إنذار كاذب لاسم موقع
});

test('يرفض التنفيذيات بالمحتوى حتى لو الامتداد سليم', () => {
  assert.equal(code(() => ok('a.pdf', S.EXE())).code, 'FILE_EXECUTABLE');
  assert.equal(code(() => ok('a.png', S.ELF())).code, 'FILE_EXECUTABLE');
  assert.equal(code(() => ok('a.docx', S.SCRIPT())).code, 'FILE_EXECUTABLE');
});

test('يرفض عدم تطابق التوقيع مع الامتداد', () => {
  assert.equal(code(() => ok('a.pdf', S.PNG())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.png', S.JPG())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.docx', S.XLSX())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.xlsx', S.DOCX())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.docx', S.ZIP_OTHER())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.webp', S.PNG())).code, 'FILE_SIGNATURE_MISMATCH');
  assert.equal(code(() => ok('a.gif', S.PDF())).code, 'FILE_SIGNATURE_MISMATCH');
});

test('يقبل PDF بترويسة داخل أول 1024 بايت ويرفضها بعدها', () => {
  const early = new Uint8Array(2048); early.set(S.ascii('%PDF-'), 500);
  const late = new Uint8Array(2048); late.set(S.ascii('%PDF-'), 1500);
  assert.equal(ok('a.pdf', early).kind, 'pdf');
  assert.equal(code(() => ok('a.pdf', late)).code, 'FILE_SIGNATURE_MISMATCH');
});

test('يفحص النوع المعلن (MIME): المخالف مرفوض، والفارغ والعام مقبولان', () => {
  assert.equal(code(() => ok('a.pdf', S.PDF(), 'image/png')).code, 'FILE_MIME_MISMATCH');
  assert.equal(ok('a.pdf', S.PDF(), '').mimeType, 'application/pdf');
  assert.equal(ok('a.pdf', S.PDF(), 'application/octet-stream').mimeType, 'application/pdf');
  assert.equal(ok('a.png', S.PNG(), 'IMAGE/PNG; charset=binary').mimeType, 'image/png');
});

test('يرفض أسماء غير صالحة (مسارات، تحكم، طويلة، فارغة)', () => {
  for (const n of ['', '   ', '../a.pdf', 'a/b.pdf', 'a\\b.pdf', 'a\u0000.pdf', 'x'.repeat(252) + '.pdf']) {
    assert.equal(code(() => ok(n, S.PDF())).code, 'FILE_NAME_INVALID', JSON.stringify(n));
  }
});

test('الأخطاء من نوع ValidationError برسالة عربية', () => {
  try { ok('a.txt', S.PDF()); assert.fail(); } catch (e) {
    assert.ok(e instanceof ValidationError);
    assert.match((e as ValidationError).userMessage, /[\u0600-\u06FF]/);
  }
});
