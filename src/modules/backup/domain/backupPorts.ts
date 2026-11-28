import type { TextSnapshot, TextStoreName, TextStores } from './backupStores.ts';

export interface BackupSink {
  write(chunk: Uint8Array): Promise<void>;
}

export interface BackupByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

/** مستهلك محتوى النسخة أثناء القراءة (قاعدة مرحلية، أو عدّاد للتحقق فقط). */
export interface BackupConsumer {
  putRows(store: TextStoreName, rows: unknown[]): Promise<void>;
  putBlob(id: string, data: Uint8Array): Promise<void>;
}

/** قاعدة مؤقتة معزولة (مرحلية أو نسخة تراجع). لا علاقة لها بالقاعدة الحية، وحذفها هو الحذف الوحيد المسموح بهذه المرحلة. */
export interface TemporaryBackupStore extends BackupConsumer {
  /** يفرغها ويعيد تهيئتها. */
  reset(): Promise<void>;
  readStores(): Promise<TextSnapshot>;
  getBlob(id: string): Promise<Uint8Array | null>;
  discard(): Promise<void>;
}

export interface TemporaryStoreFactory {
  openStaging(): TemporaryBackupStore;
  openRollback(): TemporaryBackupStore;
}

/** وصول المرحلة الثالثة للقاعدة الحية. التنفيذ الوحيد الذي يعرف IndexedDB يقع في infrastructure/. */
export interface LiveBackupStorage {
  /** لقطة متسقة (معاملة قراءة واحدة) للمخازن النصية ومفاتيح المرفقات. المرفقات غير قابلة للتعديل فتتسق مع قراءتها لاحقًا. */
  readSnapshot(): Promise<TextSnapshot>;
  readBlob(id: string): Promise<Uint8Array | null>;
  /** يضيف المرفق إن لم يوجد (true) ولا يمس الموجود (false). */
  putBlobIfAbsent(id: string, data: Uint8Array): Promise<boolean>;
  deleteBlobs(ids: readonly string[]): Promise<void>;
  /** يحذف المرفقات الثنائية غير المرجعية فقط (بلا سجل fileMetadata). لا يمس مرفقًا مستخدمًا. يعيد العدد. */
  sweepOrphanBlobs(): Promise<number>;
  /**
   * استبدال ذري لكل المخازن النصية (بدون تشفير أو تجزئة داخلها): يفرغ كل مخزن ثم يكتب صفوفه، ويتأكد من وجود كل مرفق مطلوب
   * ومن مطابقة الأعداد والمفاتيح قبل الإتمام. أي فشل = تراجع كامل لما قبل الاستدعاء.
   */
  replaceTextStores(rows: TextStores, requiredBlobIds: readonly string[]): Promise<void>;
  /** قفل حصري بين التبويبات حيثما يتوفر؛ يرمي ConflictError إن كانت عملية أخرى جارية. */
  exclusive<T>(work: () => Promise<T>): Promise<T>;
}
