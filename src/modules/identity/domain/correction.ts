/**
 * N5: طلب تصحيح. تقديم الطلب لا يغيّر السجل الأصلي. المنفَّذ الآن: سجلات الشخص المركزية (الاسم والبريد) ويعتمدها المدير العام.
 * تصحيح سجلات الخدمات يعتمده أمين الخدمة (ومدير الشمامسة بالتكافؤ، N16)، ويتطلب كيانات الخدمات (المرحلتان 5 و8) ويعتمد على D15.
 */
export const CORRECTABLE_PERSON_FIELDS = ['fullName', 'email'] as const;
export type CorrectablePersonField = (typeof CORRECTABLE_PERSON_FIELDS)[number];
export type CorrectionStatus = 'pending' | 'approved' | 'rejected';

export interface CorrectionRequest {
  id: string;
  entityType: 'person';
  entityId: string;
  /** الخدمة التي قُدِّم منها الطلب. */
  serviceId: string | null;
  field: CorrectablePersonField;
  oldValue: string | null;
  proposedValue: string | null;
  reason: string;
  requestedBy: string;
  requestedByPersonId: string;
  requestedAt: string;
  status: CorrectionStatus;
  decidedBy?: string;
  decidedByPersonId?: string;
  decidedAt?: string;
  decisionReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CorrectionRequestRepository {
  getById(id: string): Promise<CorrectionRequest | null>;
  list(criteria?: { status?: CorrectionStatus; serviceId?: string; entityId?: string }): Promise<CorrectionRequest[]>;
  add(request: CorrectionRequest): Promise<void>;
  update(request: CorrectionRequest): Promise<void>;
}
