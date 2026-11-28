import type { ActorContext } from '../../../shared/application/actor.ts';
import { StorageQuotaError, ValidationError } from '../../../shared/errors/appErrors.ts';
import { validateFileContent, validateFileDescriptor } from '../../../shared/files/fileValidation.ts';
import { runAudited, type AuditedDeps } from '../../audit/application/auditedOperation.ts';
import type { StorageInfoProvider } from '../../platform-admin/application/systemStatusService.ts';
import type { FileBlobRepository, FileMetadata, FileMetadataRepository } from '../domain/fileAttachment.ts';

export interface AttachFileInput {
  fileName: string;
  declaredMimeType?: string;
  bytes: Uint8Array;
  ownerEntityType: string;
  ownerEntityId: string;
}

export class FileAttachmentService {
  private readonly deps: AuditedDeps;
  private readonly meta: FileMetadataRepository;
  private readonly blobs: FileBlobRepository;
  private readonly storage: StorageInfoProvider | null;

  constructor(deps: AuditedDeps, meta: FileMetadataRepository, blobs: FileBlobRepository, storage: StorageInfoProvider | null = null) {
    this.deps = deps;
    this.meta = meta;
    this.blobs = blobs;
    this.storage = storage;
  }

  /** فحص الحجم والاسم والنوع قبل قراءة الملف (يمنع تحميل ملف كبير للذاكرة). */
  precheck(file: { fileName: string; size: number; declaredMimeType?: string }): void {
    validateFileDescriptor(file);
  }

  /** التحقق ← فحص المساحة ← (محتوى + بيانات وصفية + تدقيق) في معاملة واحدة. أي فشل = لا أثر. */
  async attach(input: AttachFileInput, actor: ActorContext): Promise<FileMetadata> {
    if (!input.ownerEntityType.trim() || !input.ownerEntityId.trim()) {
      throw new ValidationError('يجب ربط المرفق بسجل مالك.');
    }
    const validated = validateFileContent(
      { fileName: input.fileName, size: input.bytes.length, ...(input.declaredMimeType !== undefined ? { declaredMimeType: input.declaredMimeType } : {}) },
      input.bytes,
    );
    const estimate = this.storage ? await this.storage.estimate() : null;
    if (estimate?.quotaBytes != null && estimate.usageBytes != null && estimate.usageBytes + validated.size > estimate.quotaBytes) {
      throw new StorageQuotaError();
    }
    const id = this.deps.ids.next();
    const metadata: FileMetadata = {
      id,
      fileName: validated.fileName,
      mimeType: validated.mimeType,
      size: validated.size,
      ownerEntityType: input.ownerEntityType,
      ownerEntityId: input.ownerEntityId,
      uploadedBy: actor.actorId,
      uploadedAt: this.deps.clock.nowIso(),
      status: 'active',
    };
    return runAudited(this.deps, ['fileMetadata', 'fileBlobs'], async () => {
      await this.blobs.add(id, input.bytes);
      await this.meta.add(metadata);
      return {
        result: metadata,
        audit: { action: 'create', entityType: 'file', entityId: id, actor, after: metadata },
      };
    });
  }

  getMetadata(id: string): Promise<FileMetadata | null> {
    return this.meta.getById(id);
  }
  listByOwner(ownerEntityType: string, ownerEntityId: string): Promise<FileMetadata[]> {
    return this.meta.listByOwner(ownerEntityType, ownerEntityId);
  }
  getContent(id: string): Promise<Uint8Array | null> {
    return this.blobs.get(id);
  }
}
