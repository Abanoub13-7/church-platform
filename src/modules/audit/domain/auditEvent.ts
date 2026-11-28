import { isIsoTimestamp } from '../../../shared/date-time/clock.ts';
import { ValidationError } from '../../../shared/errors/appErrors.ts';
import type { ActorContext } from '../../../shared/application/actor.ts';

export const AUDIT_ACTIONS = [
  'create', 'update', 'soft_delete', 'activate', 'suspend', 'archive', 'close',
  'approve', 'reject', 'transfer', 'rollover', 'reopen',
  'import', 'export', 'backup', 'restore',
  'permission_change', 'assignment_change', 'login_failed', 'access_denied', 'system',
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

export interface AuditEvent {
  id: string;
  timestamp: string;
  actorId: string | null;
  actorLabel: string;
  actorRole: string | null;
  serviceId: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  /** وسم لأحداث مُرحَّلة من التطبيق القديم (مرحلة الترحيل). */
  legacy?: boolean;
}

export interface AuditEventInput {
  action: AuditAction;
  entityType: string;
  entityId: string;
  actor: ActorContext;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

export function validateAuditEvent(event: AuditEvent): AuditEvent {
  if (!event.id) throw new ValidationError('معرّف حدث التدقيق مطلوب.');
  if (!isIsoTimestamp(event.timestamp)) throw new ValidationError('طابع زمني غير صالح في حدث التدقيق.');
  if (!(AUDIT_ACTIONS as readonly string[]).includes(event.action)) throw new ValidationError('نوع إجراء غير معروف في سجل التدقيق.');
  if (!event.entityType.trim() || !event.entityId.trim()) throw new ValidationError('نوع الكيان ومعرّفه مطلوبان في سجل التدقيق.');
  if (!event.actorLabel.trim()) throw new ValidationError('هوية المنفّذ مطلوبة في سجل التدقيق.');
  return event;
}
