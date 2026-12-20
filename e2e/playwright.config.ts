import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Runs only in the `docs-site` project below, against the docs site's own server.
const DOCS_SITE_SPEC = '**/011-DocsSite.spec.ts';

// Runs only in the `eval-editor` project below, against tools/eval-editor on its own port and data folder.
const EVAL_EDITOR_SPEC = '**/eval-editor*.spec.ts';
// The run spec has its own tool instance and data folder, so it can run alongside the others.
const EVAL_EDITOR_RUN_SPEC = '**/eval-editor-run.spec.ts';
const EVAL_EDITOR_RUN_PORT = 4313;
const EVAL_EDITOR_RUN_DATA_DIR = path.join(repoRoot, 'tools/eval-editor/.cache/e2e-run-data');
const EVAL_EDITOR_PORT = 4311;
const EVAL_EDITOR_DATA_DIR = path.join(repoRoot, 'tools/eval-editor/.cache/e2e-data');
const EVAL_EDITOR_CACHE_DIR = path.join(repoRoot, 'tools/eval-editor/.cache/e2e-cache');
// A stand-in for the harness threads API, so the import page is tested without a real server.
const STUB_THREADS_PORT = 4312;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 2 : 0,
  workers: process.env['CI'] ? 1 : undefined,
  reporter: process.env['CI']
    ? [['github'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : [['list'], ['html', { outputFolder: 'playwright-report', open: 'on-failure' }]],
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    launchOptions: {
      executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'],
    },
  },
  outputDir: 'test-results',

  webServer: [
    {
      // dev:api builds libs then starts the API in watch mode
      command: 'npm run dev:api',
      url: 'http://localhost:3000/api/v1/health',
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 120_000,
      // E2E_NOOP_TASK_EXECUTOR swaps in a task executor that never resolves
      // (see api/src/index.ts) — e2e CI has no LLM provider configured
      // anywhere, and task-queue-widget.spec.ts's enqueue/cancel/take-over
      // tests need a dequeued task to stay "running" for the length of the
      // test rather than actually execute.
      env: { E2E_NOOP_TASK_EXECUTOR: 'true' },
    },
    {
      // The public documentation site, built from the fake releases fixture (no network).
      command: 'npm run serve:fixture --workspace docs-site',
      url: 'http://localhost:8080',
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 120_000,
    },
    {
      command: 'npx tsx e2e/lib/stub-threads-api.ts',
      url: `http://127.0.0.1:${STUB_THREADS_PORT}/api/v1/threads?type=all`,
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 60_000,
      env: { STUB_THREADS_PORT: String(STUB_THREADS_PORT) },
    },
    {
      // The eval editor developer tool, with a throwaway data folder so tests never touch real evals.
      command: 'npm run tool:eval',
      url: `http://127.0.0.1:${EVAL_EDITOR_PORT}/capabilities`,
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 120_000,
      env: {
        EVAL_EDITOR_PORT: String(EVAL_EDITOR_PORT),
        EVAL_EDITOR_DATA_DIR,
        EVAL_EDITOR_CACHE_DIR,
      },
    },
    {
      command: 'npm run tool:eval',
      url: `http://127.0.0.1:${EVAL_EDITOR_RUN_PORT}/capabilities`,
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 120_000,
      env: {
        EVAL_EDITOR_PORT: String(EVAL_EDITOR_RUN_PORT),
        EVAL_EDITOR_DATA_DIR: EVAL_EDITOR_RUN_DATA_DIR,
        EVAL_EDITOR_CACHE_DIR: path.join(repoRoot, 'tools/eval-editor/.cache/e2e-run-cache'),
        // A stand-in runner (no model) that speaks the same protocol as bin/eval-run.ts.
        EVAL_EDITOR_RUNNER: 'node --import tsx e2e/lib/stub-eval-run.ts',
      },
    },
    {
      command: 'npm run dev:ui',
      url: 'http://localhost:5173',
      cwd: repoRoot,
      reuseExistingServer: !process.env['CI'],
      timeout: 60_000,
    },
  ],

  projects: [
    {
      // Everything NOT tagged @user-workflow (e.g. @functional health checks) —
      // default asset capture (screenshot only on failure, no video) is enough.
      // Settings specs are excluded here; they run in chromium-settings instead.
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      grepInvert: /@user-workflow/,
      testIgnore: ['**/settings-*.spec.ts', DOCS_SITE_SPEC, EVAL_EDITOR_SPEC],
    },
    {
      // @user-workflow specs simulate a real user completing a task, so a
      // screenshot and a video are captured for every run (pass or fail) —
      // reviewers can see the actual flow, not just debug a failure.
      // Settings specs are excluded here; they run in chromium-settings instead.
      name: 'chromium-user-workflow',
      use: {
        ...devices['Desktop Chrome'],
        screenshot: 'on',
        video: 'on',
      },
      grep: /@user-workflow/,
      testIgnore: ['**/settings-*.spec.ts', DOCS_SITE_SPEC, EVAL_EDITOR_SPEC],
    },
    {
      // All settings specs — both @smoke and @user-workflow — are run here with
      // screenshots and video on every run (pass or fail) so reviewers can see
      // the complete settings UI flow without waiting for a failure to capture.
      name: 'chromium-settings',
      use: {
        ...devices['Desktop Chrome'],
        screenshot: 'on',
        video: 'on',
      },
      testMatch: ['**/settings-*.spec.ts'],
    },
    {
      // The documentation site has its own server and base URL; none of the app's projects run it.
      name: 'docs-site',
      use: { ...devices['Desktop Chrome'], baseURL: 'http://localhost:8080' },
      testMatch: [DOCS_SITE_SPEC],
    },
    {
      // The eval editor developer tool has its own server and base URL, like the docs site.
      name: 'eval-editor',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://127.0.0.1:${EVAL_EDITOR_PORT}`,
        screenshot: 'on',
        video: 'on',
      },
      testMatch: [EVAL_EDITOR_SPEC],
      testIgnore: [EVAL_EDITOR_RUN_SPEC],
    },
    {
      name: 'eval-editor-run',
      use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://127.0.0.1:${EVAL_EDITOR_RUN_PORT}`,
        screenshot: 'on',
        video: 'on',
      },
      testMatch: [EVAL_EDITOR_RUN_SPEC],
    },
  ],
});
