import { mapStorageError } from '../../../shared/errors/appErrors.ts';
import type { UnitOfWork } from '../../../shared/persistence/unitOfWork.ts';
import type { ChurchDatabase } from './database.ts';

export class DexieUnitOfWork implements UnitOfWork {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }

  async run<T>(stores: readonly string[], work: () => Promise<T>): Promise<T> {
    try {
      return await this.db.transaction('rw', [...stores], work);
    } catch (error) {
      throw mapStorageError(error);
    }
  }
}
