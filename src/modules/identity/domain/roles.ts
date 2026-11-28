/**
 * مصفوفة الأدوار والصلاحيات المعتمدة نصًّا فقط (قواعد مشروع + Architecture §3).
 * ما لم يُحدَّد صراحةً لا يُمنح (N7). لا وراثة بين الأدوار.
 */
export const SERVICE_CODES = { SUNDAY_SCHOOL: 'sunday-school', DEACONS_SCHOOL: 'deacons-school' } as const;

export const ROLE_CODES = {
  CHURCH_GENERAL_MANAGER: 'CHURCH_GENERAL_MANAGER',
  SUNDAY_SCHOOL_SECRETARY: 'SUNDAY_SCHOOL_SECRETARY',
  SUNDAY_SCHOOL_SERVANT: 'SUNDAY_SCHOOL_SERVANT',
  DEACONS_SCHOOL_MANAGER: 'DEACONS_SCHOOL_MANAGER',
  DEACONS_SCHOOL_DEPUTY: 'DEACONS_SCHOOL_DEPUTY',
  DEACONS_SCHOOL_SERVANT: 'DEACONS_SCHOOL_SERVANT',
} as const;

export const PERMISSIONS = [
  // المدير العام
  'service.catalog.manage', 'service.secretary.manage', 'account.manage', 'person.duplicate.review',
  'person.merge.approve', 'sundaySchool.year.reopen.approve', 'audit.local.view',
  // أمين مدارس الأحد
  'sundaySchool.meeting.reopen.decide', 'sundaySchool.servedPerson.moveRemove.approve', 'account.servantRequest.submit',
  // خادم مدارس الأحد (ضمن تكليفه)
  'sundaySchool.servedPerson.manage', 'sundaySchool.servedPerson.moveRemove.request', 'sundaySchool.meeting.reopen.request',
  // مدير مدرسة الشمامسة
  'deacons.year.manage', 'deacons.class.manage', 'deacons.servant.manage', 'deacons.curriculum.manage',
  'deacons.exam.manage', 'deacons.result.approve', 'deacons.rollover.execute', 'deacons.archive.manage', 'deacons.report.view',
  // مدرسة الشمامسة (قرارات مفوَّضة 2026-11-28): قيد الشمامسة وإصدار أكواد الدخول للمدير.
  'deacons.enrollment.manage', 'deacons.code.manage',
  // نائب المدير
  'deacons.attendance.manage', 'deacons.absence.manage', 'deacons.followUp.manage',
  // بيانات الأشخاص (N7/N11 المعتمدة): المدير العام على مستوى المنصة، أمين الخدمة ضمن خدمته.
  'person.create', 'person.update', 'person.view', 'person.contacts.view',
  // الخادم: لا person.* عامة؛ رؤية مقيَّدة بمخدومي فصوله الحالية فقط.
  'person.viewAssigned', 'person.contactsAssigned.view',
  // N15، N5، N16
  'platform.settings.manage', 'correction.submit', 'correction.approve.central', 'correction.approve.service', 'deacons.transfer.approve',
  // المرحلة 3: النسخ الاحتياطي المشفّر والاستعادة — للمدير العام وحده (قرار معتمد).
  'backup.manage',
  // المرحلة 4 (مدارس الأحد 1): السنة الدراسية للمدير العام وأمين الخدمة (قرار المستخدم 2026-11-27)،
  // الهيكل لهما، الفصول ينظمها الخادم والأمين (قرار المستخدم)، وتكليف الخدام بالفصول للأمين.
  'sundaySchool.year.manage', 'sundaySchool.structure.manage', 'sundaySchool.class.manage', 'sundaySchool.servant.assign',
  // مدارس الأحد 2 (قرارات المستخدم 2026-11-28): التوليد للأمين، الإنشاء اليدوي للخادم ضمن تكليفه،
  // رصد الحضور للخادم (فصوله) والأمين (خدمته). إعادة الفتح: طلب الخادم + قرار الأمين وحده (موجودتان أعلاه).
  'sundaySchool.meeting.generate', 'sundaySchool.meeting.create', 'sundaySchool.attendance.mark',
  // الافتقاد (قرارات مفوَّضة 2026-11-28): التسجيل للخادم المكلَّف والأمين؛ الاطلاع يضيف المدير العام.
  'sundaySchool.followup.record',
  // متابعة وإشراف بالاطلاع فقط بلا إدارة (قرار المستخدم 2026-11-28): نظرة عامة على الهيكل والاجتماعات والحضور وطلبات إعادة الفتح.
  'sundaySchool.overview.view',
] as const;

/** صلاحيات نطاقها «التكليفات الحالية» (الفصول) لا الخدمة كلها. أي صلاحية غيرها لدور خدمي نطاقها الخدمة؛ ولدور مركزي المنصة. */
export const ASSIGNED_SCOPE_PERMISSIONS: readonly Permission[] = ['person.viewAssigned', 'person.contactsAssigned.view'];
export type Permission = (typeof PERMISSIONS)[number];

export interface RoleDefinition {
  code: string;
  label: string;
  /** null = دور مركزي بنطاق المنصة. غير ذلك: كود الخدمة التي يصح فيها الدور. */
  serviceCode: string | null;
  permissions: readonly Permission[];
}

export const APPROVED_ROLES: readonly RoleDefinition[] = [
  {
    code: ROLE_CODES.CHURCH_GENERAL_MANAGER, label: 'مدير الكنيسة العام', serviceCode: null,
    permissions: [
      'service.catalog.manage', 'service.secretary.manage', 'account.manage', 'person.duplicate.review', 'person.merge.approve', 'sundaySchool.year.reopen.approve', 'audit.local.view',
      'person.create', 'person.update', 'person.view', 'person.contacts.view', 'platform.settings.manage', 'correction.approve.central',
      'backup.manage',
      'sundaySchool.year.manage', 'sundaySchool.structure.manage', 'sundaySchool.overview.view', 'deacons.report.view',
    ],
  },
  {
    code: ROLE_CODES.SUNDAY_SCHOOL_SECRETARY, label: 'أمين مدارس الأحد', serviceCode: SERVICE_CODES.SUNDAY_SCHOOL,
    permissions: [
      'sundaySchool.meeting.reopen.decide', 'sundaySchool.servedPerson.moveRemove.approve', 'account.servantRequest.submit',
      'person.create', 'person.update', 'person.view', 'person.contacts.view', 'correction.submit', 'correction.approve.service',
      'sundaySchool.year.manage', 'sundaySchool.structure.manage', 'sundaySchool.class.manage', 'sundaySchool.servant.assign', 'sundaySchool.servedPerson.manage',
      'sundaySchool.meeting.generate', 'sundaySchool.meeting.create', 'sundaySchool.attendance.mark', 'sundaySchool.followup.record', 'sundaySchool.overview.view',
    ],
  },
  {
    code: ROLE_CODES.SUNDAY_SCHOOL_SERVANT, label: 'خادم مدارس الأحد', serviceCode: SERVICE_CODES.SUNDAY_SCHOOL,
    permissions: ['sundaySchool.servedPerson.manage', 'sundaySchool.servedPerson.moveRemove.request', 'sundaySchool.meeting.reopen.request', 'person.viewAssigned', 'person.contactsAssigned.view', 'sundaySchool.class.manage', 'sundaySchool.meeting.create', 'sundaySchool.attendance.mark', 'sundaySchool.followup.record'],
  },
  {
    code: ROLE_CODES.DEACONS_SCHOOL_MANAGER, label: 'مدير مدرسة الشمامسة', serviceCode: SERVICE_CODES.DEACONS_SCHOOL,
    permissions: ['deacons.year.manage', 'deacons.class.manage', 'deacons.servant.manage', 'deacons.curriculum.manage', 'deacons.exam.manage', 'deacons.result.approve', 'deacons.rollover.execute', 'deacons.archive.manage', 'deacons.report.view', 'deacons.enrollment.manage', 'deacons.code.manage',
      // N5/N16: تكافؤ الاعتماد مع أمين الخدمة في التصحيح والنقل فقط، دون وراثة غيرها.
      'correction.submit', 'correction.approve.service', 'deacons.transfer.approve',
      // طلب حساب لخادم خدمته فقط (يدير خادمه)؛ التنفيذ للمدير العام.
      'account.servantRequest.submit',
    ],
  },
  {
    code: ROLE_CODES.DEACONS_SCHOOL_DEPUTY, label: 'نائب مدير مدرسة الشمامسة', serviceCode: SERVICE_CODES.DEACONS_SCHOOL,
    permissions: ['deacons.attendance.manage', 'deacons.absence.manage', 'deacons.followUp.manage'],
  },
  { code: ROLE_CODES.DEACONS_SCHOOL_SERVANT, label: 'خادم مدرسة الشمامسة', serviceCode: SERVICE_CODES.DEACONS_SCHOOL, permissions: ['person.viewAssigned', 'person.contactsAssigned.view'] },
];

/**
 * الأدوار التي يملك المدير العام تعيينها: أمين مدارس الأحد، ومدير مدرسة الشمامسة ونائبه
 * (N17 حُسم بقرار المستخدم 2026-11-27: «المدير العام» يعيّن المدير والنائب والخدام).
 * خدام الخدمتين تُنشأ حساباتهم بطلب مسؤول الخدمة وتنفيذ المدير العام (N2).
 */
export const GM_ASSIGNABLE_ROLE_CODES: readonly string[] = [ROLE_CODES.SUNDAY_SCHOOL_SECRETARY, ROLE_CODES.DEACONS_SCHOOL_MANAGER, ROLE_CODES.DEACONS_SCHOOL_DEPUTY];

/**
 * الأدوار التي يجوز لمسؤول الخدمة طلب إنشاء حساب لها (N2 + D3/D14): الخادم في خدمته فقط، والمدير العام ينفّذ.
 * الأساس: «مسؤول الخدمة يدير خدام خدمته» (قرارك) وArchitecture §8.4 (مدير المدرسة يدير الخدام).
 * يقتصر التقديم على الطلب؛ لا تنفيذ ولا تعيين ولا صلاحية على غير الخادم.
 */
export const REQUESTABLE_SERVANT_ROLES: Readonly<Record<string, string>> = {
  [SERVICE_CODES.SUNDAY_SCHOOL]: ROLE_CODES.SUNDAY_SCHOOL_SERVANT,
  [SERVICE_CODES.DEACONS_SCHOOL]: ROLE_CODES.DEACONS_SCHOOL_SERVANT,
};
