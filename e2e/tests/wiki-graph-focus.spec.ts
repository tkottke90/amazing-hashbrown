import { test, expect, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 112,
  name: 'Wiki Graph Focus Mode',
  description:
    'Verifies pinning graph nodes engages focus mode (pinned + one-hop neighbours), the pin ring and clear-focus button render, pins survive Graph↔Document switches, and pins clear on leaving the wiki view — feature coverage for issue #170',
  purpose:
    'Pins are session-only module state; this guards the focus subgraph selection, the persistence boundary (survive view switch, clear on unmount), and the pin/unpin hover action against regressions',
  tags: ['@smoke', '@user-workflow', '@functional'],
  steps: [
    {
      tags: ['@smoke'],
      action: 'Hover a node, click Pin, verify focus mode, then Unpin',
      expectedOutcome:
        'Focus engages on pin (fewer nodes, Clear-focus button) and the full graph returns on unpin',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Pin a node, switch to Document, switch back to Graph',
      expectedOutcome:
        'Focus mode is still active after the round trip — pins survive the view switch',
      test: () => {},
    },
    {
      tags: ['@functional'],
      action: 'Pin a node, navigate away from /wiki, return',
      expectedOutcome:
        'Pins are cleared by the unmount boundary — the full graph renders with no Clear-focus button',
      test: () => {},
    },
  ],
};

const DOMAIN_A = { id: 'domain-a', domain: 'Domain A', tags: [] };
const DOMAIN_B = { id: 'domain-b', domain: 'Domain B', tags: [] };

// Ids follow the real `${wikiId}:${pageStem}` namespacing the API produces.
// n4 is deliberately unconnected so focus mode has something to hide;
// n1 -> n3 is a derived_from edge (hidden in render, real for adjacency).
const mockFocusGraph = {
  nodes: [
    {
      id: 'domain-a:entities/n1',
      title: 'Node One',
      type: 'concept',
      tags: [],
      domainId: DOMAIN_A.id,
    },
    {
      id: 'domain-a:entities/n2',
      title: 'Node Two',
      type: 'concept',
      tags: [],
      domainId: DOMAIN_A.id,
    },
    {
      id: 'domain-b:entities/n3',
      title: 'Node Three',
      type: 'concept',
      tags: [],
      domainId: DOMAIN_B.id,
    },
    {
      id: 'domain-a:entities/n4',
      title: 'Node Four',
      type: 'concept',
      tags: [],
      domainId: DOMAIN_A.id,
    },
  ],
  edges: [
    {
      source: 'domain-a:entities/n1',
      target: 'domain-a:entities/n2',
      type: 'references',
      domainId: DOMAIN_A.id,
    },
    {
      source: 'domain-a:entities/n2',
      target: 'domain-b:entities/n3',
      type: 'references',
      domainId: DOMAIN_A.id,
    },
    {
      source: 'domain-a:entities/n1',
      target: 'domain-b:entities/n3',
      type: 'derived_from',
      domainId: DOMAIN_A.id,
    },
  ],
};

// 4 nodes render unfocused; pinning n1 keeps n1 + neighbours n2, n3 (n4 hidden).
const FULL_NODE_COUNT = 4;
const FOCUSED_NODE_COUNT = 3;

async function mockWikiApis(page: import('@playwright/test').Page) {
  await page.route('**/api/v1/wiki/domains', async (route: Route) => {
    await route.fulfill({ json: [DOMAIN_A, DOMAIN_B] });
  });
  await page.route('**/api/v1/wiki/graph', async (route: Route) => {
    await route.fulfill({ json: mockFocusGraph });
  });
}

test.describe(
  '@smoke @user-workflow @functional',
  {
    annotation: suiteAnnotations(suite),
  },
  () => {
    test('pinning a node engages focus mode and unpinning returns the full graph', async ({
      page,
    }, testInfo) => {
      await mockWikiApis(page);
      await page.goto('/wiki');

      const nodes = page.getByTestId('graph-nodes').locator('circle');
      await expect(nodes).toHaveCount(FULL_NODE_COUNT);
      await expect(page.getByRole('button', { name: 'Clear focus' })).toHaveCount(0);

      await pauseBeforeAction(page, testInfo);

      // Let the simulation settle so the node is stationary under the cursor.
      await page.waitForTimeout(1500);
      await nodes.first().hover();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();

      const clearFocus = page.getByRole('button', { name: 'Clear focus' });
      await expect(clearFocus).toBeVisible();
      await expect(nodes).toHaveCount(FOCUSED_NODE_COUNT);

      // Unpin from the same node's hover card.
      await page.waitForTimeout(1500);
      await nodes.first().hover();
      await page.getByRole('button', { name: 'Unpin', exact: true }).click();

      await expect(clearFocus).toHaveCount(0);
      await expect(nodes).toHaveCount(FULL_NODE_COUNT);
    });

    test('pin state survives the Graph↔Document round trip', async ({ page }, testInfo) => {
      await mockWikiApis(page);
      await page.goto('/wiki');

      const nodes = page.getByTestId('graph-nodes').locator('circle');
      await expect(nodes).toHaveCount(FULL_NODE_COUNT);

      await pauseBeforeAction(page, testInfo);

      await page.waitForTimeout(1500);
      await nodes.first().hover();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();

      await expect(page.getByRole('button', { name: 'Clear focus' })).toBeVisible();
      await expect(nodes).toHaveCount(FOCUSED_NODE_COUNT);

      // WikiView stays mounted across the view switch, so pins survive it.
      // Scope to the canvas: the sidebar queue widget renders this task's own
      // title ("...graph focus mode"), which would substring-match 'Graph'.
      const canvas = page.getByTestId('wiki-canvas');
      await canvas.getByRole('button', { name: 'Document' }).click();
      await canvas.getByRole('button', { name: 'Graph' }).click();

      await expect(page.getByRole('button', { name: 'Clear focus' })).toBeVisible();
      await expect(nodes).toHaveCount(FOCUSED_NODE_COUNT);
    });

    test('pins clear when leaving the wiki view', async ({ page }, testInfo) => {
      await mockWikiApis(page);
      await page.goto('/wiki');

      const nodes = page.getByTestId('graph-nodes').locator('circle');
      await expect(nodes).toHaveCount(FULL_NODE_COUNT);

      await pauseBeforeAction(page, testInfo);

      await page.waitForTimeout(1500);
      await nodes.first().hover();
      await page.getByRole('button', { name: 'Pin', exact: true }).click();

      await expect(page.getByRole('button', { name: 'Clear focus' })).toBeVisible();
      await expect(nodes).toHaveCount(FOCUSED_NODE_COUNT);

      // Leaving /wiki unmounts WikiView, whose cleanup clears pins.
      await page.goto('/');
      await page.goto('/wiki');

      await expect(nodes).toHaveCount(FULL_NODE_COUNT);
      await expect(page.getByRole('button', { name: 'Clear focus' })).toHaveCount(0);
    });
  },
);
