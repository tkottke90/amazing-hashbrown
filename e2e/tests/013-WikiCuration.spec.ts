import { test, expect, type Page, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 113,
  name: 'Wiki Curation',
  description: 'Starting, reviewing and applying a curation run, with the API mocked',
  purpose:
    'Curation is the only way to work through lint findings by hand; a review page that loses a decision or applies without confirming would damage a wiki',
  tags: ['@smoke', '@user-workflow'],
  steps: [
    {
      tags: ['@smoke', '@user-workflow'],
      action: 'On the Wiki page, choose Curate wikis, keep the default model and start',
      expectedOutcome: 'A run starts and the review page lists the findings by wiki',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Accept the recommendation on one item and keep the other as is',
      expectedOutcome: 'Each decision is saved and the totals follow',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Apply and confirm',
      expectedOutcome: 'Apply is sent once and the results are shown',
      test: () => {},
    },
  ],
};

const RUN = { id: 'r1', status: 'ready', error: null, createdAt: '2026-01-01T00:00:00Z' };

function item(id: string, path: string, check: string, recommendation: unknown) {
  return {
    id,
    wikiId: 'homelab',
    targetKind: 'page',
    path,
    findings: [{ check, message: `${path} needs a look` }],
    recommendation,
    decision: null as unknown,
    result: null as unknown,
    note: null,
    analysedAt: '2026-01-01T00:00:00Z',
  };
}

async function mockCuration(page: Page): Promise<{ applied: number; started: number }> {
  const seen = { applied: 0, started: 0 };
  const items = [
    item('a', 'entities/old-nas.md', 'tombstone', [{ type: 'delete' }]),
    item('b', 'entities/lonely.md', 'orphans', null),
  ];
  let open = false;

  await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/wiki/graph', (route: Route) =>
    route.fulfill({ json: { nodes: [], edges: [] } }),
  );
  await page.route('**/api/v1/curation/**', (route: Route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
    if (path === '/runs/open') {
      return route.fulfill({ json: open ? { run: RUN, items } : { run: null, items: [] } });
    }
    if (path === '/runs') {
      seen.started++;
      open = true;
      return route.fulfill({ status: 201, json: RUN });
    }
    if (path === '/pages') return route.fulfill({ json: [] });
    if (path === '/apply') {
      seen.applied++;
      open = false;
      items[0]!.result = { status: 'applied' };
      return route.fulfill({ json: { run: { ...RUN, status: 'applied' }, items } });
    }
    const [, , id, decision] = path.split('/');
    const found = items.find((i) => i.id === id)!;
    if (decision) {
      found.decision = (route.request().postDataJSON() as { decision: unknown }).decision;
      return route.fulfill({ json: found });
    }
    return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
  });
  return seen;
}

test.describe(suite.name, { tag: suite.tags, annotation: suiteAnnotations(suite) }, () => {
  test('a user reviews findings and applies them', async ({ page }, testInfo) => {
    const seen = await mockCuration(page);
    await page.goto('/wiki');
    await page.getByRole('button', { name: 'Curate wikis' }).click();
    await page.getByRole('button', { name: 'Start curation' }).click();

    await expect(page).toHaveURL(/\/wiki\/curation$/);
    await expect(page.getByText('homelab · 2')).toBeVisible();
    await expect(page.getByText('2 undecided')).toBeVisible();

    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(page.getByText('1 accepted · 0 kept · 1 undecided')).toBeVisible();

    await page.getByRole('button', { name: /entities\/lonely\.md/ }).click();
    await page.getByRole('button', { name: 'Keep as is' }).click();
    await expect(page.getByText('1 accepted · 1 kept · 0 undecided')).toBeVisible();
    expect(seen.applied).toBe(0);

    await page.getByRole('button', { name: 'Apply & close' }).click();
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();

    await expect(page.getByText('1 applied, 0 skipped, 0 failed.')).toBeVisible();
    expect(seen).toEqual({ applied: 1, started: 1 });
  });
});
