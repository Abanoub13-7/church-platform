import type { Clock, IdGenerator } from '../../../shared/date-time/clock.ts';

/** N3 (معتمد): مهلة خمول 30 دقيقة. */
export const SESSION_IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export type SessionCheck = 'active' | 'expired' | 'unknown';

interface Entry {
  accountId: string;
  lastActivityMs: number;
}

/**
 * سجل الجلسات في الذاكرة — مصدر الحقيقة للنشاط والانتهاء. Authorizer يستشيره في كل عملية، فلا يكفي التلاعب بحالة الواجهة.
 * قيد المرحلة المحلية: السجل في ذاكرة الصفحة نفسها، فمن يملك أدوات المطوّر في المتصفح يستطيع العبث به (راجع docs/03).
 */
export class SessionRegistry {
  private readonly entries = new Map<string, Entry>();
  private readonly clock: Clock;
  private readonly ids: IdGenerator;
  private readonly timeoutMs: number;

  constructor(clock: Clock, ids: IdGenerator, timeoutMs: number = SESSION_IDLE_TIMEOUT_MS) {
    this.clock = clock;
    this.ids = ids;
    this.timeoutMs = timeoutMs;
  }

  open(accountId: string): string {
    const sessionId = this.ids.next();
    this.entries.set(sessionId, { accountId, lastActivityMs: Date.parse(this.clock.nowIso()) });
    return sessionId;
  }

  /** يفحص ويحدّث آخر نشاط إن كانت الجلسة سارية. الجلسة المنتهية تُزال ولا تُحيا بالتحديث. */
  check(sessionId: string, accountId: string): SessionCheck {
    const result = this.inspect(sessionId, accountId);
    if (result === 'active') this.entries.get(sessionId)!.lastActivityMs = Date.parse(this.clock.nowIso());
    if (result === 'expired') this.entries.delete(sessionId);
    return result;
  }

  /** فحص دون تحديث النشاط (لمؤقت الواجهة). */
  peek(sessionId: string, accountId: string): SessionCheck {
    return this.inspect(sessionId, accountId);
  }

  end(sessionId: string): void {
    this.entries.delete(sessionId);
  }

  /** ينهي كل الجلسات (بعد استعادة نسخة احتياطية: قد تختلف الحسابات والتكليفات). يعيد عدد الجلسات المنتهية. */
  endAll(): number {
    const n = this.entries.size;
    this.entries.clear();
    return n;
  }

  revokeAccount(accountId: string): number {
    let n = 0;
    for (const [id, e] of this.entries) {
      if (e.accountId === accountId) {
        this.entries.delete(id);
        n += 1;
      }
    }
    return n;
  }

  private inspect(sessionId: string, accountId: string): SessionCheck {
    const e = this.entries.get(sessionId);
    if (!e || e.accountId !== accountId) return 'unknown';
    return Date.parse(this.clock.nowIso()) - e.lastActivityMs >= this.timeoutMs ? 'expired' : 'active';
  }
}
