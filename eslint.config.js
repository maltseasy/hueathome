import js from '@eslint/js';
import globals from 'globals';

const unused = { argsIgnorePattern: '^_', caughtErrors: 'none', ignoreRestSiblings: true };

export default [
  { ignores: ['dist/**'] },
  js.configs.recommended,
  {
    rules: {
      eqeqeq: 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', unused],
      'no-console': 'error',
    },
  },
  { files: ['src/**', 'scripts/**', 'test/**', '*.js'], languageOptions: { globals: globals.node } },
  { files: ['scripts/**'], rules: { 'no-console': 'off' } },
  {
    // Without a React lint plugin a component used only in JSX reads as unused, so capitalised names pass.
    files: ['web/**/*.{js,jsx}'],
    languageOptions: { globals: globals.browser, parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: { 'no-unused-vars': ['error', { ...unused, varsIgnorePattern: '^[A-Z]' }] },
  },
];
