import type { AuditEvent } from '../../../../modules/audit/domain/auditEvent.ts';
import type { AuditRepository, AuditSearchCriteria } from '../../../../modules/audit/domain/auditRepository.ts';
import { mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { ChurchDatabase } from '../database.ts';

export class DexieAuditRepository implements AuditRepository {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }

  async append(event: AuditEvent): Promise<void> {
    try {
      await this.db.auditLogs.add(event); // add يفشل عند تكرار المعرّف: لا استبدال لتاريخ
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  async list(criteria: AuditSearchCriteria = {}): Promise<AuditEvent[]> {
    try {
      let rows = await this.db.auditLogs.orderBy('timestamp').reverse().toArray();
      rows = rows.filter(
        (e) =>
          (criteria.entityType === undefined || e.entityType === criteria.entityType) &&
          (criteria.entityId === undefined || e.entityId === criteria.entityId) &&
          (criteria.action === undefined || e.action === criteria.action),
      );
      return criteria.limit ? rows.slice(0, criteria.limit) : rows;
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  async count(): Promise<number> {
    try { return await this.db.auditLogs.count(); } catch (error) { throw mapStorageError(error); }
  }
}
