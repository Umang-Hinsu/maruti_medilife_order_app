import js from '@eslint/js';
import globals from 'globals';
import hooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default [
  { ignores: ['dist', '.npm-cache', 'test-results'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  { files: ['tests/*.mjs'], languageOptions: { globals: globals.node } },
  { files: ['worker/*.js'], languageOptions: { globals: globals.serviceworker } },
  {
    files: ['src/**/*.{ts,tsx}', 'tests/*.spec.ts', 'tests/ui-fixture.tsx'],
    languageOptions: { globals: globals.browser },
    plugins: { 'react-hooks': hooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
];
