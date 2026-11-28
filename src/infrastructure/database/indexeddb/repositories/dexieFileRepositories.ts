import type { FileBlobRepository, FileMetadata, FileMetadataRepository } from '../../../../modules/attachments/domain/fileAttachment.ts';
import { mapStorageError } from '../../../../shared/errors/appErrors.ts';
import type { ChurchDatabase } from '../database.ts';

export class DexieFileMetadataRepository implements FileMetadataRepository {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }
  async add(metadata: FileMetadata): Promise<void> {
    try { await this.db.fileMetadata.add(metadata); } catch (e) { throw mapStorageError(e); }
  }
  async getById(id: string): Promise<FileMetadata | null> {
    try { return (await this.db.fileMetadata.get(id)) ?? null; } catch (e) { throw mapStorageError(e); }
  }
  async listByOwner(ownerEntityType: string, ownerEntityId: string): Promise<FileMetadata[]> {
    try {
      return await this.db.fileMetadata.where('[ownerEntityType+ownerEntityId]').equals([ownerEntityType, ownerEntityId]).toArray();
    } catch (e) { throw mapStorageError(e); }
  }
}

export class DexieFileBlobRepository implements FileBlobRepository {
  private readonly db: ChurchDatabase;
  constructor(db: ChurchDatabase) { this.db = db; }
  async add(id: string, data: Uint8Array): Promise<void> {
    try { await this.db.fileBlobs.add({ id, data }); } catch (e) { throw mapStorageError(e); }
  }
  async get(id: string): Promise<Uint8Array | null> {
    try { return (await this.db.fileBlobs.get(id))?.data ?? null; } catch (e) { throw mapStorageError(e); }
  }
}
