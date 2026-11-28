import type { BackupByteSource, BackupSink } from '../../modules/backup/domain/backupPorts.ts';

/**
 * مجمّع مخرجات النسخة: يضم القطع المشفّرة تدريجيًا في Blob (كل ~8MB) بدل مصفوفة ضخمة في الذاكرة.
 * المتصفح يدير تخزين Blob الكبير، فلا يُحمَّل الملف كله كمصفوفة بايتات في JavaScript.
 */
export class BlobBackupSink implements BackupSink {
  private blob = new Blob([]);
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private total = 0;

  async write(chunk: Uint8Array): Promise<void> {
    this.pending.push(chunk);
    this.pendingBytes += chunk.length;
    this.total += chunk.length;
    if (this.pendingBytes >= 8 * 1024 * 1024) this.flush();
  }
  private flush(): void {
    this.blob = new Blob([this.blob, ...(this.pending as BlobPart[])]);
    this.pending = [];
    this.pendingBytes = 0;
  }
  get size(): number { return this.total; }
  toBlob(): Blob {
    this.flush();
    return new Blob([this.blob], { type: 'application/octet-stream' });
  }
}

/** قراءة ملف (File/Blob) على دفعات عبر slice دون تحميله كاملًا. */
export function blobByteSource(blob: Blob): BackupByteSource {
  return {
    size: blob.size,
    async read(offset: number, length: number): Promise<Uint8Array> {
      return new Uint8Array(await blob.slice(offset, offset + length).arrayBuffer());
    },
  };
}
