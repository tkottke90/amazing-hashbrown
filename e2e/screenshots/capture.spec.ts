import { test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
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
  const res = await request.get('/api/v1/workspaces');
  const workspaces: unknown = await res.json();
  if (!res.ok() || !Array.isArray(workspaces) || workspaces.length > 0) {
    throw new Error(
      'The API at :3000 already has workspaces, so it is not the throwaway instance this script ' +
        'expects. Refusing to seed demo data into it. Stop other API servers and re-run.',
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
