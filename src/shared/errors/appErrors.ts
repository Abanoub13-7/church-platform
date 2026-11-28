export type AppErrorCode =
  | 'VALIDATION' | 'PERMISSION' | 'NOT_FOUND' | 'CONFLICT'
  | 'STORAGE_QUOTA' | 'STORAGE_FAILURE'
  | 'AUTHENTICATION' | 'BACKUP_FORMAT' | 'BACKUP_DECRYPTION' | 'INVALID_STATE_TRANSITION';

export interface AppErrorOptions {
  details?: unknown;
  cause?: unknown;
}

/** أساس أخطاء التطبيق. userMessage عربية وآمنة للعرض؛ التفاصيل التقنية في details/cause. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly userMessage: string;
  readonly details: unknown;

  constructor(code: AppErrorCode, userMessage: string, options: AppErrorOptions = {}) {
    super(userMessage, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = code;
    this.userMessage = userMessage;
    this.details = options.details;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'البيانات المدخلة غير صالحة.', options?: AppErrorOptions) { super('VALIDATION', message, options); }
}
export class PermissionError extends AppError {
  constructor(message = 'ليست لديك صلاحية تنفيذ هذه العملية.', options?: AppErrorOptions) { super('PERMISSION', message, options); }
}
export class NotFoundError extends AppError {
  constructor(message = 'السجل المطلوب غير موجود.', options?: AppErrorOptions) { super('NOT_FOUND', message, options); }
}
export class ConflictError extends AppError {
  constructor(message = 'تعارض مع بيانات موجودة.', options?: AppErrorOptions) { super('CONFLICT', message, options); }
}
export class AuthenticationError extends AppError {
  constructor(message = 'اسم المستخدم أو كلمة المرور غير صحيحة.', options?: AppErrorOptions) { super('AUTHENTICATION', message, options); }
}
/** انتهت الجلسة بالخمول (N3) أو أُنهيت. */
export class SessionExpiredError extends AuthenticationError {
  constructor(message = 'انتهت الجلسة بسبب عدم النشاط. سجّل الدخول من جديد.', options?: AppErrorOptions) { super(message, options); }
}
/** كلمة مرور مؤقتة: لا تُنفَّذ أي عملية قبل تغييرها (N2). */
export class PasswordChangeRequiredError extends AuthenticationError {
  constructor(message = 'يجب تغيير كلمة المرور المؤقتة قبل متابعة العمل.', options?: AppErrorOptions) { super(message, options); }
}
export class StorageQuotaError extends AppError {
  constructor(message = 'مساحة التخزين في المتصفح ممتلئة، ولم يُحفظ شيء. أفرغ مساحة ثم أعد المحاولة.', options?: AppErrorOptions) {
    super('STORAGE_QUOTA', message, options);
  }
}
export class StorageFailureError extends AppError {
  constructor(message = 'تعذّر حفظ البيانات في المتصفح، ولم يُحفظ شيء.', options?: AppErrorOptions) { super('STORAGE_FAILURE', message, options); }
}
export class BackupFormatError extends AppError {
  constructor(message = 'ملف النسخة الاحتياطية غير صالح.', options?: AppErrorOptions) { super('BACKUP_FORMAT', message, options); }
}
export class BackupDecryptionError extends AppError {
  constructor(message = 'تعذّر فك تشفير النسخة الاحتياطية. تأكد من كلمة المرور.', options?: AppErrorOptions) { super('BACKUP_DECRYPTION', message, options); }
}
export class InvalidStateTransitionError extends AppError {
  constructor(message = 'هذا الانتقال بين الحالات غير مسموح.', options?: AppErrorOptions) { super('INVALID_STATE_TRANSITION', message, options); }
}

/** رسالة عربية آمنة لأي خطأ، دون كشف تفاصيل داخلية. */
export function toUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.userMessage;
  return 'حدث خطأ غير متوقع. لم تُحفظ أي تغييرات.';
}

function errorName(e: unknown): string {
  if (typeof e === 'object' && e !== null && 'name' in e) return String((e as { name: unknown }).name);
  return '';
}

/** يحوّل أخطاء التخزين الخام إلى أخطاء التطبيق؛ أي خطأ مجهول يصبح StorageFailureError (لا إخفاء للفشل). */
export function mapStorageError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  const inner = typeof error === 'object' && error !== null && 'inner' in error ? (error as { inner: unknown }).inner : undefined;
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (errorName(error) === 'QuotaExceededError' || errorName(inner) === 'QuotaExceededError' || message.includes('quota')) {
    return new StorageQuotaError(undefined, { cause: error });
  }
  return new StorageFailureError(undefined, { cause: error });
}
