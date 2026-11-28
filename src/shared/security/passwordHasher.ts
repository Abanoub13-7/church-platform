import type { AccountCredential } from '../../modules/identity/domain/account.ts';

export interface PasswordHasher {
  hash(password: string, nowIso: string, accountId: string): Promise<AccountCredential>;
  verify(password: string, credential: AccountCredential): Promise<boolean>;
}

const enc = new TextEncoder();

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** عدد التكرارات الموصى به لـ PBKDF2-HMAC-SHA256 (OWASP). لا يُخفَّض إلا في الاختبارات بحقنه صراحةً. */
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;

async function derive(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const key = await globalThis.crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export class Pbkdf2PasswordHasher implements PasswordHasher {
  private readonly iterations: number;
  constructor(iterations: number = DEFAULT_PBKDF2_ITERATIONS) {
    this.iterations = iterations;
  }

  async hash(password: string, nowIso: string, accountId: string): Promise<AccountCredential> {
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const hash = await derive(password, salt, this.iterations);
    return { accountId, algorithm: 'PBKDF2-SHA256', iterations: this.iterations, salt: toBase64(salt), hash: toBase64(hash), updatedAt: nowIso };
  }

  async verify(password: string, credential: AccountCredential): Promise<boolean> {
    const derived = await derive(password, fromBase64(credential.salt), credential.iterations);
    return constantTimeEqual(derived, fromBase64(credential.hash));
  }
}
