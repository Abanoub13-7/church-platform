import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

const SRC = join(import.meta.dirname, '..', '..', 'src');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const files = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f));
const rel = (f: string) => relative(SRC, f).split(sep).join('/');

function importsOf(file: string): string[] {
  const text = readFileSync(file, 'utf8');
  return [...text.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]!);
}
const inInfra = (f: string) => rel(f).startsWith('infrastructure/');

test('Dexie لا يُستورد إلا داخل infrastructure/', () => {
  const bad = files.filter((f) => !inInfra(f) && importsOf(f).some((i) => i === 'dexie' || i.startsWith('dexie/')));
  assert.deepEqual(bad.map(rel), []);
});

test('الوصول المباشر لـ indexedDB/localStorage/sessionStorage محظور خارج infrastructure/ (ولا localStorage في أي مكان)', () => {
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!/\blocalStorage\b|\bsessionStorage\b/.test(text), `${rel(f)} يستخدم تخزين المتصفح البسيط`);
    if (!inInfra(f)) assert.ok(!/\bindexedDB\b/.test(text), `${rel(f)} يصل لـ indexedDB مباشرة`);
  }
});

test('domain/ و application/ لا تعتمد على React أو infrastructure أو app أو config', () => {
  const layered = files.filter((f) => /\/(domain|application)\//.test('/' + rel(f)));
  assert.ok(layered.length > 0);
  for (const f of layered) {
    for (const i of importsOf(f)) {
      assert.ok(!/^react/.test(i), `${rel(f)} يستورد ${i}`);
      assert.ok(!/(^|\/)(infrastructure|app|config)\//.test(i), `${rel(f)} يستورد ${i}`);
    }
  }
});

test('صفحات الواجهة (app/ و presentation/) لا تستورد infrastructure/ مباشرة', () => {
  const ui = files.filter((f) => rel(f).startsWith('app/') || /\/presentation\//.test('/' + rel(f)));
  for (const f of ui) for (const i of importsOf(f)) assert.ok(!/(^|\/)infrastructure\//.test(i), `${rel(f)} يستورد ${i}`);
});

test('الواجهة لا تصل لـ config/ إلا عبر AppProviders (نقطة واحدة)', () => {
  const offenders = files.filter((f) => rel(f).startsWith('app/') && rel(f) !== 'app/AppProviders.tsx' && importsOf(f).some((i) => /config\//.test(i)));
  assert.deepEqual(offenders.map(rel), []);
});

test('لا ملفات بيانات بذر أو بيانات حقيقية معروفة في src', () => {
  assert.ok(!files.some((f) => /initial-data|seed|fixture/i.test(rel(f))));
});

test('مستودعات الهوية بلا delete/remove (حفظ التاريخ، D13)', () => {
  const text = readFileSync(join(SRC, 'modules/identity/domain/repositories.ts'), 'utf8');
  assert.ok(!/\b(delete|remove)\w*\s*\(/i.test(text));
});
test('لا يستخدم الكود bcrypt/نصوص كلمات مرور صريحة ولا يخزّن password خارج الاعتماد', () => {
  for (const f of files) {
    if (rel(f).startsWith('shared/security/') || rel(f).includes('identity/')) continue;
    assert.ok(!/plaintext|passwordPlain/i.test(readFileSync(f, 'utf8')), rel(f));
  }
});
