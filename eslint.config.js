import tseslint from 'typescript-eslint';

const dexieBan = { group: ['dexie', 'dexie/*'], message: 'Dexie مسموح داخل src/infrastructure فقط.' };
const infraBan = { group: ['**/infrastructure/**'], message: 'الاستيراد من infrastructure مسموح لـ src/config فقط.' };
const configBan = { group: ['**/config/**'], message: 'الواجهة تصل للخدمات عبر AppProviders فقط.' };

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/infrastructure/**', 'src/config/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [dexieBan, infraBan] }] },
  },
  {
    files: ['src/app/**/*.{ts,tsx}', 'src/modules/*/presentation/**/*.{ts,tsx}'],
    ignores: ['src/app/AppProviders.tsx'],
    rules: { 'no-restricted-imports': ['error', { patterns: [dexieBan, infraBan, configBan] }] },
  },
  {
    files: ['src/modules/*/domain/**/*.ts', 'src/modules/*/application/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [dexieBan, infraBan, configBan, { group: ['react', 'react-dom', 'react-router-dom'], message: 'منطق العمل بلا React.' }] }],
    },
  },
);
