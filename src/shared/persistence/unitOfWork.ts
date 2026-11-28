/**
 * وحدة العمل: تغلّف أي عملية متعددة السجلات في معاملة واحدة.
 * أي فشل يتراجع عن كل ما كُتب داخلها ويُرفع كخطأ تطبيق (لا نجاح كاذب).
 * ملاحظة Dexie: داخل work لا يجوز انتظار وعود غير تابعة لـ IndexedDB.
 */
export interface UnitOfWork {
  run<T>(stores: readonly string[], work: () => Promise<T>): Promise<T>;
}
