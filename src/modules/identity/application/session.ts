/**
 * جلسة في الذاكرة فقط. المعرّف sessionId مسجَّل في SessionRegistry؛ هو المرجع الوحيد لصلاحية الجلسة ونشاطها (N3).
 * أي كائن جلسة مُعدَّل أو مزوَّر من الواجهة لا يطابق السجل فيُرفض.
 */
export interface Session {
  sessionId: string;
  accountId: string;
  personId: string;
  username: string;
  startedAt: string;
  /** للعرض فقط. القرار الفعلي يُقرأ من الحساب في كل عملية. */
  mustChangePassword: boolean;
}
