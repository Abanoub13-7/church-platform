import type {
  DeaconAttendance, DeaconClass, DeaconCode, DeaconEnrollment, DeaconLevel, DeaconLookupGuard, DeaconYear,
} from './deacons.ts';

/** مستودع عام بلا delete (حفظ التاريخ). الأحجام صغيرة فتُرشَّح القوائم في الخدمة. */
export interface DeaconCollection<T extends { id: string }> {
  getById(id: string): Promise<T | null>;
  listAll(): Promise<T[]>;
  add(row: T): Promise<void>;
  update(row: T): Promise<void>;
}

export interface DeaconsRepositories {
  levels: DeaconCollection<DeaconLevel>;
  classes: DeaconCollection<DeaconClass>;
  years: DeaconCollection<DeaconYear>;
  enrollments: DeaconCollection<DeaconEnrollment>;
  attendance: DeaconCollection<DeaconAttendance>;
  codes: DeaconCollection<DeaconCode>;
  guard: DeaconCollection<DeaconLookupGuard>;
}

export const DEACON_STORES = {
  levels: 'deaconLevels',
  classes: 'deaconClasses',
  years: 'deaconYears',
  enrollments: 'deaconEnrollments',
  attendance: 'deaconAttendance',
  codes: 'deaconCodes',
  guard: 'deaconLookupGuard',
} as const;
