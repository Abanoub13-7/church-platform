import type { AuditAction, AuditEvent } from './auditEvent.ts';

export interface AuditSearchCriteria {
  entityType?: string;
  entityId?: string;
  action?: AuditAction;
  limit?: number;
}

/** سجل إلحاق فقط: لا تعديل ولا حذف (حفظ التاريخ). */
export interface AuditRepository {
  append(event: AuditEvent): Promise<void>;
  list(criteria?: AuditSearchCriteria): Promise<AuditEvent[]>;
  count(): Promise<number>;
}
