import js from '@eslint/js';
import globals from 'globals';

/** The server reads the time and waits only through its clock (src/clock.js), so tests can drive time. */
const CLOCK_RULES = {
  'no-restricted-globals': [
    'error',
    ...['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'].map((name) => ({
      name,
      message: 'Use the injected clock (src/clock.js).',
    })),
  ],
  'no-restricted-syntax': [
    'error',
    {
      selector: "CallExpression[callee.object.name='Date'][callee.property.name='now']",
      message: 'Use clock.now() (src/clock.js).',
    },
    {
      selector: "NewExpression[callee.name='Date'][arguments.length=0]",
      message: 'Use clock.now() (src/clock.js).',
    },
  ],
};

export default [
  js.configs.recommended,
  {
    rules: {
      eqeqeq: 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      'no-console': 'error',
    },
  },
  { files: ['src/**', 'scripts/**', 'test/**', '*.js'], languageOptions: { globals: globals.node } },
  { files: ['public/**'], languageOptions: { globals: globals.browser } },
  { files: ['scripts/**'], rules: { 'no-console': 'off' } },
  {
    files: ['src/**'],
    // clock.js is the clock. logger.js stamps each line with the wall time, which a test never needs to move.
    // hue-client.js times out and retries sockets: real network waits, which a fake clock must not stall.
    ignores: ['src/clock.js', 'src/logger.js', 'src/drivers/hue/hue-client.js'],
    rules: CLOCK_RULES,
  },
];
