/** N2: طلب إنشاء حساب خادم. يقدّمه أمين الخدمة وينفّذه المدير العام (كلمة مرور مؤقتة يحددها المدير العام). */
export type AccountRequestStatus = 'pending' | 'executed' | 'rejected';

export interface AccountRequest {
  id: string;
  personId: string;
  serviceId: string;
  roleCode: string;
  reason: string;
  status: AccountRequestStatus;
  requestedBy: string;
  requestedByPersonId: string;
  requestedAt: string;
  decidedBy?: string;
  decidedAt?: string;
  /** إلزامي عند الرفض. */
  decisionReason?: string;
  createdAccountId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AccountRequestRepository {
  getById(id: string): Promise<AccountRequest | null>;
  list(criteria?: { serviceId?: string; status?: AccountRequestStatus; personId?: string }): Promise<AccountRequest[]>;
  add(request: AccountRequest): Promise<void>;
  update(request: AccountRequest): Promise<void>;
}
