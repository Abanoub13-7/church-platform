import type { AuditRepository } from '../../audit/domain/auditRepository.ts';

export interface StorageEstimate {
  usageBytes: number | null;
  quotaBytes: number | null;
}
export interface StorageInfoProvider {
  estimate(): Promise<StorageEstimate | null>;
}
export interface SystemStatus {
  databaseName: string;
  schemaVersion: number;
  auditEventCount: number;
  storage: StorageEstimate | null;
}

export class SystemStatusService {
  private readonly audit: AuditRepository;
  private readonly storage: StorageInfoProvider;
  private readonly meta: { databaseName: string; schemaVersion: number };

  constructor(audit: AuditRepository, storage: StorageInfoProvider, meta: { databaseName: string; schemaVersion: number }) {
    this.audit = audit;
    this.storage = storage;
    this.meta = meta;
  }

  async getStatus(): Promise<SystemStatus> {
    return { ...this.meta, auditEventCount: await this.audit.count(), storage: await this.storage.estimate() };
  }
}
