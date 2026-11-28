import { ConflictError } from '../../shared/errors/appErrors.ts';
import { DEACON_STORES, type DeaconCollection, type DeaconsRepositories } from '../../modules/deacons/domain/repositories.ts';
import type { InMemoryDatabase } from './inMemoryDatabase.ts';

/** مستودعات الشمامسة على محاكي الذاكرة (للاختبار فقط). */
export function createInMemoryDeaconsRepositories(db: InMemoryDatabase): DeaconsRepositories {
  const col = <T extends { id: string }>(store: string): DeaconCollection<T> => ({
    getById: async (id) => ((db.read(store, id) as T | undefined) ?? null),
    listAll: async () => db.all(store) as T[],
    add: async (row) => {
      if (db.table(store).has(row.id)) throw new ConflictError('المعرّف مكرر.');
      db.write(store, row.id, row);
    },
    update: async (row) => {
      if (!db.table(store).has(row.id)) throw new Error(`NotFoundError: ${store}/${row.id}`);
      db.write(store, row.id, row);
    },
  });
  return {
    levels: col(DEACON_STORES.levels), classes: col(DEACON_STORES.classes), years: col(DEACON_STORES.years),
    enrollments: col(DEACON_STORES.enrollments), attendance: col(DEACON_STORES.attendance),
    codes: col(DEACON_STORES.codes), guard: col(DEACON_STORES.guard),
  };
}
