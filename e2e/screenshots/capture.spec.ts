import { test } from '@playwright/test';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { SCRATCH_CONFIG_DIR } from './paths.js';
import { SHOTS } from './shots.js';

// Not a test of the app: this is the generator for the docs-site screenshots. See
// playwright.screenshots.config.ts for how to run it and why it uses a throwaway config directory.
const OUT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../docs-site/content/img/docs',
);
const THEME_KEY = 'hashbrown-theme'; // ui/src/hooks/use-theme.tsx

mkdirSync(OUT, { recursive: true });

// Safety net: seeding writes through the real API, so refuse to run unless this is a fresh,
// throwaway instance. A fresh install has no workspaces; yours probably does.
test.beforeAll(async ({ request }) => {
  // The API creates app.db in its CONFIG_DIR on boot. If it is not in the throwaway dir, the API
  // is running against some other config (probably your real one), whatever it answers below.
  if (!existsSync(path.join(SCRATCH_CONFIG_DIR, 'app.db'))) {
    throw new Error(
      `The API did not create app.db in the throwaway config dir ${SCRATCH_CONFIG_DIR}, so it is ` +
        'using a different CONFIG_DIR. Refusing to run.',
    );
  }
  const res = await request.get('/api/v1/workspaces');
  const body = await res.text();
  if (!res.ok()) {
    throw new Error(
      `GET /api/v1/workspaces answered ${res.status()}, not a list, so the API is not ready or ` +
        `the UI proxy points elsewhere. Body: ${body.slice(0, 300)}`,
    );
  }
  let workspaces: unknown;
  try {
    workspaces = JSON.parse(body);
  } catch {
    throw new Error(`GET /api/v1/workspaces did not return JSON: ${body.slice(0, 300)}`);
  }
  if (!Array.isArray(workspaces)) {
    throw new Error(
      `GET /api/v1/workspaces returned something other than a list: ${body.slice(0, 300)}`,
    );
  }
  if (workspaces.length > 0) {
    const names = workspaces.map((w) => (w as { name?: string }).name ?? '?').join(', ');
    throw new Error(
      `The API on :3000 already has ${workspaces.length} workspace(s) (${names}), so it is not the ` +
        'throwaway instance this script expects. Refusing to seed demo data into it. Stop other ' +
        'API servers (lsof -i :3000) and check that CONFIG_DIR is not overridden by your shell or .env.',
    );
  }
});

for (const shot of SHOTS) {
  test(`screenshot: ${shot.id}`, async ({ page, request }) => {
    if (shot.viewport) await page.setViewportSize(shot.viewport);
    const route = await shot.setup({ page, request });
    await page.goto(route);

    for (const theme of ['light', 'dark'] as const) {
      await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [THEME_KEY, theme]);
      await page.reload();
      await shot.ready(page);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: path.join(OUT, `${shot.id}-${theme}.png`),
        animations: 'disabled',
        caret: 'hide',
      });
    }
  });
}
