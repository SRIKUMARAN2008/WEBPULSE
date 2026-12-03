import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '.vercel/**',
      '**/dev-dist/**',
      '**/coverage/**',
      'docs/planning/plan.html',
      '**/node_modules/**',
      // Local-only output, gitignored: Playwright traces and agent worktrees.
      '**/test-results/**',
      '**/playwright-report/**',
      '.claude/**',
      // Demo-video tooling: one-off Node/browser scripts, not part of the app.
      'apps/web/video/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-empty': ['error', { allowEmptyCatch: false }],
    },
  },
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
);
