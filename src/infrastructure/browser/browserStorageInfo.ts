import type { StorageEstimate, StorageInfoProvider } from '../../modules/platform-admin/application/systemStatusService.ts';

export class BrowserStorageInfo implements StorageInfoProvider {
  async estimate(): Promise<StorageEstimate | null> {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
    const e = await navigator.storage.estimate();
    return { usageBytes: e.usage ?? null, quotaBytes: e.quota ?? null };
  }
}
