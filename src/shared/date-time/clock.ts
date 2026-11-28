export interface Clock {
  /** طابع زمني ISO 8601 للحظة الحالية. */
  nowIso(): string;
}
export const systemClock: Clock = { nowIso: () => new Date().toISOString() };

export interface IdGenerator {
  next(): string;
}
export const uuidGenerator: IdGenerator = { next: () => globalThis.crypto.randomUUID() };

export function isIsoTimestamp(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value)) return false;
  return !Number.isNaN(Date.parse(value));
}
