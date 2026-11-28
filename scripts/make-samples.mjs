// يولّد ملفات العينة (CSV) من src/modules/onboarding/domain/sampleData.ts. شغّله بـ: node scripts/make-samples.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { buildSampleRows, toCsv } from '../src/modules/onboarding/domain/sampleData.ts';
mkdirSync('public/samples', { recursive: true });
const names = { served: 'مخدومون-تجريبي', servants: 'خدام-تجريبي', deacons: 'شمامسة-تجريبي' };
const dump = {};
for (const k of Object.keys(names)) {
  const rows = buildSampleRows(k, []);
  writeFileSync(`public/samples/${names[k]}.csv`, toCsv(rows));
  dump[names[k]] = rows;
}
writeFileSync('/tmp/sample-rows.json', JSON.stringify(dump));
