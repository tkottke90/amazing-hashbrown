import type { Page, Route } from '@playwright/test';

// Mocked skills list, following the summary shape in e2e/tests/settings-skills-panel.spec.ts.

const skill = (name: string, description: string, enabled = true) => ({
  name,
  description,
  slashCommand: `/${name}`,
  enabled,
  largeDesc: false,
  hasScripts: false,
  hasReferences: false,
  hasEvals: false,
});

export async function mockSkillsList(page: Page): Promise<void> {
  await page.route('**/api/v1/skills**', async (route: Route) => {
    const url = new URL(route.request().url());
    if (route.request().method() !== 'GET' || !/^\/api\/v1\/skills\/?$/.test(url.pathname)) {
      return route.fallback();
    }
    return route.fulfill({
      json: {
        skills: [
          skill('backup-check', 'Check that last night’s backups ran and report any that failed.'),
          skill('weekly-summary', 'Write a short summary of what changed in the wiki this week.'),
          skill('plant-watering', 'Decide from the garden sensor readings whether to water today.'),
          skill('release-notes', 'Draft release notes from merged changes.', false),
        ],
      },
    });
  });
}
