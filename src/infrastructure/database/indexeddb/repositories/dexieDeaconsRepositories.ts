import type { Table } from 'dexie';
import { ConflictError, mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { DeaconCollection, DeaconsRepositories } from '../../../../modules/deacons/domain/repositories.ts';
import type { ChurchDatabase } from '../database.ts';

async function guard<T>(work: () => Promise<T>, conflictMessage?: string): Promise<T> {
  try {
    return await work();
  } catch (e) {
    const name = (e as { name?: string })?.name;
    const inner = (e as { inner?: { name?: string } })?.inner?.name;
    if (conflictMessage && (name === 'ConstraintError' || inner === 'ConstraintError')) throw new ConflictError(conflictMessage, { cause: e });
    throw mapStorageError(e);
  }
}
function col<T extends { id: string }>(table: Table<T, string>): DeaconCollection<T> {
  return {
    getById: (id) => guard(async () => (await table.get(id)) ?? null),
    listAll: () => guard(() => table.toArray()),
    add: (row) => guard(async () => { await table.add(row); }, 'المعرّف مكرر.'),
    update: (row) => guard(async () => { await table.put(row); }),
  };
}

export function createDexieDeaconsRepositories(db: ChurchDatabase): DeaconsRepositories {
  return {
    levels: col(db.deaconLevels), classes: col(db.deaconClasses), years: col(db.deaconYears),
    enrollments: col(db.deaconEnrollments), attendance: col(db.deaconAttendance), codes: col(db.deaconCodes), guard: col(db.deaconLookupGuard),
  };
}
