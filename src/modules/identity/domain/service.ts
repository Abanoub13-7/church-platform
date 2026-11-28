export interface Service {
  id: string;
  code: string;
  name: string;
  status: 'active' | 'suspended';
  createdAt: string;
  updatedAt: string;
}

export interface ServiceMembership {
  id: string;
  personId: string;
  serviceId: string;
  membershipType: string;
  /** الوحدة (الفصل) التي ينتمي إليها المخدوم في الخدمة. مصدر نطاق الخادم (N11)؛ من المرحلة 4 يشير إلى sundaySchoolClasses. */
  unitId?: string | null;
  /** السنة الدراسية للقيد (D1: سجل عضوية مستقل لكل سنة وفصل). */
  yearId?: string | null;
  status: 'active' | 'ended' | 'suspended';
  startDate: string;
  endDate: string | null;
  /** N10: العضوية المنسوخة من ملف مدموج. */
  mergedFromMembershipId?: string;
  createdAt: string;
  updatedAt: string;
}

export function isMembershipActive(m: Pick<ServiceMembership, 'status' | 'startDate' | 'endDate'>, nowIso: string): boolean {
  const now = Date.parse(nowIso);
  return m.status === 'active' && Date.parse(m.startDate) <= now && (m.endDate === null || Date.parse(m.endDate) > now);
}

/** تكليف تشغيلي مؤرَّخ داخل خدمة (فصل/مهمة) — Architecture §6.1. لا يُستبدل القديم عند بدء جديد. */
export interface OperationalAssignment {
  id: string;
  personId: string;
  serviceId: string;
  assignmentType: 'class';
  targetEntityId: string;
  startAt: string;
  endAt: string | null;
  status: 'active' | 'ended';
  reason?: string;
  mergedFromAssignmentId?: string;
  createdAt: string;
  createdBy: string | null;
}

/** تكليف دور مؤرَّخ. لا يُستبدل القديم عند بدء جديد؛ يُنهى بحالة ended. serviceId=null للأدوار المركزية. */
export interface ServiceRoleAssignment {
  id: string;
  personId: string;
  serviceId: string | null;
  roleCode: string;
  scope: 'platform' | 'service';
  startAt: string;
  endAt: string | null;
  status: 'active' | 'ended';
  reason?: string;
  mergedFromAssignmentId?: string;
  createdAt: string;
  createdBy: string | null;
}

export function isAssignmentActive(a: Pick<ServiceRoleAssignment, 'status' | 'startAt' | 'endAt'>, nowIso: string): boolean {
  const now = Date.parse(nowIso);
  return a.status === 'active' && Date.parse(a.startAt) <= now && (a.endAt === null || Date.parse(a.endAt) > now);
}
