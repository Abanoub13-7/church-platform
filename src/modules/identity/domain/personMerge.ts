/** N10: سجل دمج الأشخاص (تاريخ قابل للتتبع). الدمج لا يحذف شيئًا: الملف المدموج يبقى بحالة merged. */
export interface PersonMergeRecord {
  id: string;
  keptPersonId: string;
  mergedPersonId: string;
  reason: string;
  mergedBy: string;
  mergedAt: string;
  /** لقطة الملف المدموج قبل الدمج. */
  mergedPersonSnapshot: unknown;
  copiedContactIds: string[];
  copiedMembershipIds: string[];
  copiedRoleAssignmentIds: string[];
  copiedOperationalAssignmentIds: string[];
  endedMembershipIds: string[];
  endedRoleAssignmentIds: string[];
  endedOperationalAssignmentIds: string[];
  movedAccountIds: string[];
  createdAt: string;
}

export interface PersonMergeRepository {
  getById(id: string): Promise<PersonMergeRecord | null>;
  list(criteria?: { personId?: string }): Promise<PersonMergeRecord[]>;
  add(record: PersonMergeRecord): Promise<void>;
}
