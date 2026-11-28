import type { Clock, IdGenerator } from '../../../shared/date-time/clock.ts';
import type { UnitOfWork } from '../../../shared/persistence/unitOfWork.ts';
import { validateAuditEvent, type AuditEventInput } from '../domain/auditEvent.ts';
import type { AuditRepository } from '../domain/auditRepository.ts';

export const AUDIT_STORE = 'auditLogs';

export interface AuditedDeps {
  uow: UnitOfWork;
  audit: AuditRepository;
  clock: Clock;
  ids: IdGenerator;
}

export interface AuditedOutcome<T> {
  result: T;
  /** null/[] = لا حدث تدقيق (عملية لم تغيّر شيئًا). */
  audit: AuditEventInput | AuditEventInput[] | null;
}

/**
 * نمط الكتابة الحرجة (Architecture §18): الكتابة وحدث التدقيق في معاملة واحدة.
 * إن فشلت إحداهما يتراجع الاثنان ولا يُرجَع نجاح.
 */
export async function runAudited<T>(
  deps: AuditedDeps,
  stores: readonly string[],
  operation: () => Promise<AuditedOutcome<T>>,
): Promise<T> {
  const scope = stores.includes(AUDIT_STORE) ? stores : [...stores, AUDIT_STORE];
  return deps.uow.run(scope, async () => {
    const { result, audit } = await operation();
    const inputs = audit === null ? [] : Array.isArray(audit) ? audit : [audit];
    for (const input of inputs) {
      const event = validateAuditEvent({
        id: deps.ids.next(),
        timestamp: deps.clock.nowIso(),
        actorId: input.actor.actorId,
        actorLabel: input.actor.actorLabel,
        actorRole: input.actor.actorRole,
        serviceId: input.actor.serviceId,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        ...(input.before !== undefined ? { before: input.before } : {}),
        ...(input.after !== undefined ? { after: input.after } : {}),
        ...(input.reason !== undefined ? { reason: input.reason } : {}),
      });
      await deps.audit.append(event);
    }
    return result;
  });
}
