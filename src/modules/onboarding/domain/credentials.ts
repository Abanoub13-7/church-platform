/** توليد بيانات دخول مؤقتة: أسماء مستخدمين مقروءة وكلمات مرور عشوائية بلا حروف ملتبسة. لا كلمة افتراضية ثابتة. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
export type RandomBytes = (n: number) => Uint8Array;
export const cryptoRandomBytes: RandomBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

export function generatePassword(random: RandomBytes = cryptoRandomBytes, length = 12): string {
  let out = '';
  const limit = 256 - (256 % ALPHABET.length);
  while (out.length < length) {
    for (const b of random(length * 2)) {
      if (b < limit && out.length < length) out += ALPHABET[b % ALPHABET.length];
    }
  }
  return out;
}

/** prefix-01, prefix-02 … أول رقم غير مستخدم. */
export function nextUsername(prefix: string, taken: ReadonlySet<string>): string {
  for (let i = 1; i < 10000; i++) {
    const u = `${prefix}-${String(i).padStart(2, '0')}`;
    if (!taken.has(u)) return u;
  }
  throw new Error('تعذّر توليد اسم مستخدم.');
}
