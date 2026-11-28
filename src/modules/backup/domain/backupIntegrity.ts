import { sha256Hex } from '../../../shared/security/backupCipher.ts';
import { TEXT_STORES, primaryKeyValue, type TextStoreName, type TextStores } from './backupStores.ts';

/** JSON قانوني: مفاتيح مرتبة وإسقاط undefined، فتتطابق التجزئة بعد الذهاب والإياب عبر JSON. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value));
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => canonicalize(v === undefined ? null : v));
  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined) out[k] = canonicalize(v);
    }
    return out;
  }
  return value;
}

/** تجزئة SHA-256 لمخزن (الصفوف مرتبة بمفتاحها الأساسي). تُحسب في الذاكرة لا داخل معاملة قاعدة البيانات. */
export async function hashStoreRows(store: TextStoreName, rows: readonly unknown[]): Promise<string> {
  const sorted = [...rows].sort((a, b) => (primaryKeyValue(store, a) ?? '').localeCompare(primaryKeyValue(store, b) ?? ''));
  return sha256Hex(new TextEncoder().encode(canonicalJson(sorted)));
}

export async function hashAllStores(stores: TextStores): Promise<Record<TextStoreName, string>> {
  const out = {} as Record<TextStoreName, string>;
  for (const s of TEXT_STORES) out[s] = await hashStoreRows(s, stores[s]);
  return out;
}
