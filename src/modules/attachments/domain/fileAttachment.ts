export interface FileMetadata {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  ownerEntityType: string;
  ownerEntityId: string;
  uploadedBy: string | null;
  uploadedAt: string;
  /** المرحلة 1: active فقط. الحذف يتطلب نموذج صلاحيات (المرحلة 2) فهو مؤجل. */
  status: 'active';
}

export interface FileMetadataRepository {
  add(metadata: FileMetadata): Promise<void>;
  getById(id: string): Promise<FileMetadata | null>;
  listByOwner(ownerEntityType: string, ownerEntityId: string): Promise<FileMetadata[]>;
}

export interface FileBlobRepository {
  add(id: string, data: Uint8Array): Promise<void>;
  get(id: string): Promise<Uint8Array | null>;
}
