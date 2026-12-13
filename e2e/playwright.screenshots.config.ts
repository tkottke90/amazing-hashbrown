import { defineConfig, devices } from '@playwright/test';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Generates the screenshots used by the documentation site (docs-site/content/img/docs).
// Run with `npm run docs:screenshots` from the repo root. It is NOT part of `npm run test:e2e*` or CI.
//
// It starts its own API and UI on the usual ports against a THROWAWAY config directory, and never
// reuses a running server, so it can't read or write your real threads, wiki or settings. Stop
// `npm run dev:api` / `dev:ui` first; Playwright will refuse to start if the ports are taken.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scratchConfigDir = path.join(os.tmpdir(), 'hashbrown-docs-screenshots');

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
    deviceScaleFactor: 1,
    launchOptions: { executablePath: process.env['PLAYWRIGHT_CHROMIUM_PATH'] },
  },
  webServer: [
    {
      // POSIX shell only (macOS/Linux/WSL). Starts from an empty config dir every run.
      command: `rm -rf "${scratchConfigDir}" && mkdir -p "${scratchConfigDir}" && npm run dev:api`,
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
