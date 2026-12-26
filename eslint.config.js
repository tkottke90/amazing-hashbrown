// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/build/**',
      '**/node_modules/**',
      '**/coverage/**',
      'docs-site/_site/**',
      'docs-site/content/css/**',
      '.agents/**',
      'ds-bundle/**',
      'ds-bundle-css/**',
      '.ds-sync/**',
      '.design-sync/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  eslintConfigPrettier,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_' }],
    },
  },
  {
    // Plain-JS Node code that Eleventy loads directly (no build step, no `globals` package here).
    files: [
      'docs-site/.eleventy.js',
      'docs-site/src/**/*.js',
      'docs-site/content/_data/**/*.js',
      'docs-site/content/docs/*.11tydata.js',
    ],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
      },
    },
  },
  {
    files: ['docs-site/src/**/*.test.js'],
    languageOptions: {
      globals: { describe: 'readonly', it: 'readonly', Buffer: 'readonly' },
    },
  },
  {
    // The one client script the docs site ships to browsers.
    files: ['docs-site/content/js/**/*.js'],
    languageOptions: {
      globals: {
        document: 'readonly',
        navigator: 'readonly',
        fetch: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        localStorage: 'readonly',
      },
    },
  },
  {
    // Express 4 ignores a returned promise, so a bare async handler that throws
    // stops the process.
    files: ['api/src/routes/**/*.route.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.object.name=/Router$/] > :function[async=true]',
          message: 'Wrap async route handlers in asyncRoute() (routes/v1/async-route.ts).',
        },
      ],
    },
  },
);
