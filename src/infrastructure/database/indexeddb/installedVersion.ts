import Dexie from 'dexie';
import { mapStorageError } from '../../../shared/errors/appErrors.ts';
import { SCHEMA_VERSIONS, adviseUpgrade, assertSafeDatabaseName, type UpgradeAdvice } from './schema.ts';

/** إصدار المخطط المثبّت فعليًا، أو null إن لم توجد القاعدة. يقرأ دون ترقية. */
export async function detectInstalledVersion(name: string): Promise<number | null> {
  assertSafeDatabaseName(name);
  try {
    if (!(await Dexie.exists(name))) return null;
    const probe = new Dexie(name);
    try {
      await probe.open();
      return Math.round(probe.verno);
    } finally {
      probe.close();
    }
  } catch (error) {
    throw mapStorageError(error);
  }
}

export async function checkUpgradeAdvice(name: string): Promise<UpgradeAdvice> {
  return adviseUpgrade(SCHEMA_VERSIONS, await detectInstalledVersion(name));
}
