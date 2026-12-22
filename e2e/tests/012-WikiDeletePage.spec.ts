import { test, expect, type Page, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 112,
  name: 'Wiki Delete Page',
  description:
    'Deleting a page from the wiki Document view, behind a confirmation dialog, with the API mocked',
  purpose:
    'Without a delete path, obsolete pages could only be emptied and kept cluttering search and context; the confirmation guards against deleting one by accident',
  tags: ['@smoke', '@user-workflow'],
  steps: [
    {
      tags: ['@smoke', '@user-workflow'],
      action: 'Open a wiki page, choose Delete page, then Cancel',
      expectedOutcome: 'No delete request is sent and the page stays open',
      test: () => {},
    },
    {
      tags: ['@smoke', '@user-workflow'],
      action: 'Choose Delete page again and confirm',
      expectedOutcome: 'The delete request is sent and the page leaves the list',
      test: () => {},
    },
  ],
};

const DOMAIN = { id: 'homelab', domain: 'infrastructure', tags: [] };
const PAGE = { filename: 'entities/old-nas.md', title: 'Old NAS', type: 'entity', tags: [] };

async function mockWiki(page: Page): Promise<{ deletes: string[] }> {
  const deletes: string[] = [];
  await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [DOMAIN] }));
  await page.route('**/api/v1/wiki/graph', (route: Route) =>
    route.fulfill({ json: { nodes: [], edges: [] } }),
  );
  await page.route('**/api/v1/wiki/domains/*/pages', (route: Route) =>
    route.fulfill({ json: deletes.length ? [] : [PAGE] }),
  );
  await page.route('**/api/v1/wiki/domains/*/pages/**', (route: Route) => {
    if (route.request().method() === 'DELETE') {
      deletes.push(new URL(route.request().url()).pathname);
      return route.fulfill({ json: { externalLinks: [] } });
    }
    return route.fulfill({ json: { ...PAGE, frontmatter: {}, content: 'A retired box.' } });
  });
  return { deletes };
}

test.describe(suite.name, { tag: suite.tags, annotation: suiteAnnotations(suite) }, () => {
  test('a user deletes a page only after confirming', async ({ page }, testInfo) => {
    const { deletes } = await mockWiki(page);
    await page.goto('/wiki?view=document&domain=homelab&page=entities%2Fold-nas.md');
    await expect(page.getByText('A retired box.')).toBeVisible();

    const trigger = page.getByRole('button', { name: 'Delete page' });
    const dialog = page.locator('dialog[open]');

    await trigger.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('A retired box.')).toBeVisible();
    expect(deletes).toEqual([]);

    await trigger.click();
    await pauseBeforeAction(page, testInfo);
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

    await expect(page.getByText('Page moved to trash.')).toBeVisible();
    await expect(page.getByRole('button', { name: PAGE.title })).toHaveCount(0);
    expect(deletes).toEqual(['/api/v1/wiki/domains/homelab/pages/entities/old-nas.md']);
  });
});
