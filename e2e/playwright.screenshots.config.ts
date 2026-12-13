import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCRATCH_CONFIG_DIR } from './screenshots/paths.js';

// Generates the screenshots used by the documentation site (docs-site/content/img/docs).
// Run with `npm run docs:screenshots` from the repo root. It is NOT part of `npm run test:e2e*` or CI.
//
// It starts its own API and UI on the usual ports against a THROWAWAY config directory, and never
// reuses a running server, so it can't read or write your real threads, wiki or settings. Stop
// `npm run dev:api` / `dev:ui` first; Playwright will refuse to start if the ports are taken.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratchConfigDir = SCRATCH_CONFIG_DIR;
// `temporary` workspaces are created under <tmpdir>/projects, outside the throwaway config dir.
// These are the directory names screenshots/seed.ts uses; clear them so a re-run doesn't collide.
const DEMO_WORKSPACE_DIRS = ['homelab-ops', 'garden-sensors', 'media-server'].map((name) =>
  path.join(os.tmpdir(), 'projects', name),
);

export default defineConfig({
  testDir: './screenshots',
  testMatch: ['**/capture.spec.ts'],
  // Seeded data lives in one shared API, so shots run one at a time.
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  timeout: 60_000,
  outputDir: 'test-results-screenshots',
  use: {
    baseURL: 'http://localhost:5173',
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 800 },
    // Fixed so the images (timestamps in chat, dates in lists) are identical on every machine.
    timezoneId: 'UTC',
    locale: 'en-US',
    deviceScaleFactor: 1,
    launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] },
  },
  webServer: [
    {
      // POSIX shell only (macOS/Linux/WSL). Starts from an empty config dir every run.
      // Deliberately not `npm run dev:api`: that script hard-codes CONFIG_DIR='../config', which
      // overrides the variable below and points the API at your real data. capture.spec.ts also
      // refuses to run against a non-empty instance, in case isolation ever breaks again.
      // The config.yaml is required: without a `database` section the API falls back to ./app.db
      // in its working directory (api/app.db), which survives between runs and holds old demo data.
      command: `rm -rf "${scratchConfigDir}" ${DEMO_WORKSPACE_DIRS.map((dir) => `"${dir}"`).join(' ')} && mkdir -p "${scratchConfigDir}" && printf 'database:\\n  path: app.db\\n' > "${scratchConfigDir}/config.yaml" && npm run build:libs && npm run dev --workspace api`,
      url: 'http://localhost:3000/api/v1/health',
      cwd: repoRoot,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { CONFIG_DIR: scratchConfigDir, E2E_NOOP_TASK_EXECUTOR: 'true' },
    },
    {
      command: 'npm run dev:ui',
      url: 'http://localhost:5173',
      cwd: repoRoot,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
