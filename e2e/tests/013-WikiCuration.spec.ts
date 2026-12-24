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
    {
      tags: ['@user-workflow'],
      action: 'Add a page to the run, cut it in two in the split modal, rename one and save',
      expectedOutcome: 'The split is saved with every line in one of the two pages',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Scroll to the bottom of a long list of cards, then show the page text',
      expectedOutcome: 'The page name and decisions stay in view, and the text opens in a dialog',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Accept one card, defer another, reload, then change the accepted one',
      expectedOutcome: 'Both cards stay collapsed with their choice, and it can be changed',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Move a page to another wiki, keeping one of its tags and dropping one, then apply',
      expectedOutcome: 'The move is saved only on Move, settles the card and is applied',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Tick two suggested pages for an orphan, add the links, reload and apply',
      expectedOutcome: 'Both links are saved together, the card stays settled and is applied',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Give the agent an instruction, draft it, accept the draft and apply',
      expectedOutcome: 'No model is asked until Draft, and nothing is applied before Accept',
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
    if (path.endsWith('/move')) return route.fulfill({ json: { targets: [] } });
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

    await page.getByRole('button', { name: 'Accept recommendation' }).click();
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

  test('a user adds a page and splits it', async ({ page }) => {
    const added = { ...item('c', 'entities/nas.md', 'orphans', null), findings: [] as never[] };
    let inRun = false;
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      const body = () => route.request().postDataJSON() as Record<string, unknown>;
      if (path === '/runs/open') {
        return route.fulfill({ json: { run: RUN, items: inRun ? [added] : [] } });
      }
      if (path === '/pages') {
        const option = { wikiId: 'homelab', path: 'entities/nas.md', title: 'NAS' };
        return route.fulfill({ json: [option] });
      }
      if (path === '/items') {
        inRun = true;
        return route.fulfill({ status: 201, json: added });
      }
      if (path === '/items/c/decision') {
        added.decision = body().decision;
        return route.fulfill({ json: added });
      }
      return route.fulfill({
        json: {
          content: 'intro\n## Disks\nfour drives\n',
          frontmatter: { title: 'NAS', type: 'entity', tags: [] },
          taxonomy: ['storage'],
        },
      });
    });

    await page.goto('/wiki/curation');
    await page.getByLabel('Add page').selectOption({ index: 1 });
    await expect(page.getByText('Added by you')).toBeVisible();

    await page.getByRole('button', { name: 'Split page' }).click();
    const dialog = page.getByRole('dialog');
    // The editor needs the room: a narrow one cuts the lines off.
    const width = (await dialog.boundingBox())!.width;
    expect(width).toBeGreaterThan(page.viewportSize()!.width * 0.9);
    await dialog.getByRole('button', { name: 'Split at line 2' }).click();
    await dialog.getByRole('button', { name: 'Edit Disks' }).click();
    // Reachable without scrolling, though the form is taller than its column.
    await expect(dialog.getByRole('button', { name: 'Save', exact: true })).toBeInViewport({
      ratio: 1,
    });
    await dialog.getByLabel('Name').fill('Storage');
    await dialog.getByRole('checkbox', { name: 'storage' }).check();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save and accept' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByText('Decisions').click();
    await expect(page.getByTestId('curation-cards').getByText('Split into 2 pages')).toBeVisible();
    expect(added.decision).toMatchObject({
      actions: [
        {
          type: 'split',
          parts: [
            { start: 1, end: 1, title: 'NAS' },
            { start: 2, end: 3, title: 'Storage', tags: ['storage'] },
          ],
        },
      ],
    });
  });

  test('a user keeps the page in view while working down its cards', async ({ page }) => {
    const long = item('d', 'entities/nas.md', 'orphans', null);
    long.findings = Array.from({ length: 12 }, (_, i) => ({
      check: 'broken_links',
      message: `Broken link ${i + 1}`,
    }));
    const content = Array.from({ length: 200 }, (_, i) => `Line ${i + 1} of the NAS`).join('\n');
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      if (path === '/runs/open') return route.fulfill({ json: { run: RUN, items: [long] } });
      if (path === '/pages') return route.fulfill({ json: [] });
      return route.fulfill({ json: { content, frontmatter: {}, taxonomy: [] } });
    });

    // Narrow enough, with the app sidebar, for the header controls to collide.
    await page.setViewportSize({ width: 1100, height: 720 });
    long.recommendation = [{ type: 'add_to_index' }];
    await page.goto('/wiki/curation');
    const keep = page.getByRole('button', { name: 'Keep as is' });
    const before = (await keep.boundingBox())!.y;
    await page.getByText('Decisions').click();
    await expect(page.getByText('Not decided yet.')).toBeVisible();
    // Opening the block must not move the buttons out from under the pointer.
    expect((await keep.boundingBox())!.y).toBe(before);
    await expect(page.getByRole('heading', { name: /Broken link 12/ })).not.toBeInViewport();
    await page.getByRole('heading', { name: 'Other changes' }).scrollIntoViewIfNeeded();

    await expect(page.getByRole('heading', { name: 'entities/nas.md' })).toBeInViewport();

    // The header spans the panel; only the cards are held to a reading width.
    await page.setViewportSize({ width: 1920, height: 900 });
    const panel = (await page.getByTestId('curation-detail').boundingBox())!.width;
    const header = (await page.getByTestId('curation-detail').locator('header').boundingBox())!;
    expect(header.width).toBeGreaterThan(panel - 60);
    await expect(page.getByText('Decisions')).toBeInViewport();

    await page.getByRole('button', { name: 'Show text' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByText('Line 1 of the NAS', { exact: true })).toBeInViewport();
    await dialog.getByText('Line 200 of the NAS').scrollIntoViewIfNeeded();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeInViewport();
  });

  test('a user instructs the agent and reviews what it drafted', async ({ page }) => {
    const target = item('e', 'entities/nas.md', 'orphans', null);
    const seen = { drafts: 0, applied: 0 };
    type Instructed = { actions: unknown[]; instructions: { texts: string[]; draft?: unknown } };
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      const view = { run: RUN, items: [target], drafting: false };
      if (path === '/runs/open') return route.fulfill({ json: view });
      if (path === '/pages') return route.fulfill({ json: [] });
      if (path === '/draft') {
        seen.drafts++;
        (target.decision as Instructed).instructions.draft = {
          actions: [{ type: 'replace_content', body: 'Drafted by the agent' }],
          note: 'Removed the old schedule.',
        };
        return route.fulfill({ status: 202, json: view });
      }
      if (path === '/apply') {
        seen.applied++;
        return route.fulfill({ json: view });
      }
      if (path === '/items/e/decision') {
        target.decision = (route.request().postDataJSON() as { decision: unknown }).decision;
        return route.fulfill({ json: target });
      }
      return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
    });

    await page.goto('/wiki/curation');
    await page.getByText('Decisions').click();
    await page.getByLabel('Instruction for the agent').fill('remove the 2025 schedule');
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByText('Pending: “remove the 2025 schedule”')).toBeVisible();
    expect(seen.drafts).toBe(0);

    await page.getByRole('button', { name: 'Draft 1 instruction' }).click();
    await expect(page.getByText('Drafted by the agent')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Apply & close' })).toBeDisabled();

    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    await expect(page.getByText('1 accepted · 0 kept · 0 undecided')).toBeVisible();
    await page.getByRole('button', { name: 'Apply & close' }).click();
    await page.getByRole('button', { name: 'Apply', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'Curation applied' })).toBeVisible();
    expect(seen).toEqual({ drafts: 1, applied: 1 });
    expect(target.decision).toEqual({
      kind: 'accept',
      actions: [{ type: 'replace_content', body: 'Drafted by the agent' }],
    });
  });

  test('a user settles cards and can change their mind', async ({ page }) => {
    const target = item('s', 'entities/nas.md', 'index', null);
    target.findings.push({ check: 'tombstone', message: 'The page is empty' });
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      if (path === '/runs/open') return route.fulfill({ json: { run: RUN, items: [target] } });
      if (path === '/pages') return route.fulfill({ json: [] });
      if (path === '/items/s/decision') {
        target.decision = (route.request().postDataJSON() as { decision: unknown }).decision;
        return route.fulfill({ json: target });
      }
      return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
    });

    await page.goto('/wiki/curation');
    const cards = page.getByTestId('curation-cards');
    await cards.getByRole('button', { name: 'Add to index' }).click();
    await expect(cards.getByText(/^Accepted · /)).toBeVisible();
    // The index card is now closed, so the only Defer showing is the other one.
    await cards.getByRole('button', { name: 'Defer' }).click();
    await expect(cards.getByText('Leave as is for now')).toBeVisible();

    await page.reload();
    await expect(cards.getByText(/^Accepted · /)).toBeVisible();
    await expect(cards.getByText('Leave as is for now')).toBeVisible();
    await expect(cards.getByRole('button', { name: 'Add to index' })).toBeHidden();

    await cards.getByText(/^Accepted · /).click();
    await cards.getByRole('button', { name: 'Clear choice' }).click();
    await expect(cards.getByText(/^Accepted · /)).toBeHidden();
    await expect(cards.getByRole('button', { name: 'Add to index' })).toBeVisible();
    expect(target.decision).toEqual({
      kind: 'accept',
      actions: [],
      deferred: ['tombstone:The page is empty'],
    });
  });

  test('a user moves a page to another wiki', async ({ page }, testInfo) => {
    const target = item('m', 'entities/nas.md', 'index', null);
    let applied = 0;
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      if (path === '/runs/open') return route.fulfill({ json: { run: RUN, items: [target] } });
      if (path === '/pages') return route.fulfill({ json: [] });
      if (path === '/items/m/move') {
        return route.fulfill({
          json: { targets: [{ wikiId: 'work', unknownTags: ['nas', 'junk'], problem: null }] },
        });
      }
      if (path === '/items/m/decision') {
        target.decision = (route.request().postDataJSON() as { decision: unknown }).decision;
        return route.fulfill({ json: target });
      }
      if (path === '/apply') {
        applied++;
        target.result = { status: 'applied' };
        return route.fulfill({ json: { run: { ...RUN, status: 'applied' }, items: [target] } });
      }
      return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
    });

    await page.goto('/wiki/curation');
    await page.getByLabel('Move to wiki').selectOption('work');
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('checkbox', { name: 'junk' }).uncheck();
    expect(target.decision).toBeNull();
    await dialog.getByRole('button', { name: 'Move' }).click();

    const cards = page.getByTestId('curation-cards');
    await expect(cards.getByText('Move to work')).toBeVisible();
    expect(target.decision).toEqual({
      kind: 'accept',
      actions: [{ type: 'move', to: 'work', dropTags: ['junk'] }],
    });

    await page.getByRole('button', { name: 'Apply & close' }).click();
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByText('1 applied, 0 skipped, 0 failed.')).toBeVisible();
    expect(applied).toBe(1);
  });

  test('a user links an orphan from two suggested pages', async ({ page }, testInfo) => {
    const self = { wikiId: 'homelab', path: 'entities/ups.md' };
    const power = { wikiId: 'homelab', path: 'concepts/power.md' };
    const rack = { wikiId: 'homelab', path: 'entities/rack.md' };
    const target = {
      ...item('o', self.path, 'orphans', null),
      suggestions: [
        { from: power, role: 'hub', reason: 'Lists the power gear.', best: true },
        { from: rack, role: 'related', reason: 'The rack runs on it.', best: false },
      ],
    };
    let applied = 0;
    await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      if (path === '/runs/open') return route.fulfill({ json: { run: RUN, items: [target] } });
      if (path === '/pages') {
        return route.fulfill({
          json: [
            { ...power, title: 'Power' },
            { ...rack, title: 'Rack' },
          ],
        });
      }
      if (path === '/items/o/move') return route.fulfill({ json: { targets: [] } });
      if (path === '/items/o/decision') {
        target.decision = (route.request().postDataJSON() as { decision: unknown }).decision;
        return route.fulfill({ json: target });
      }
      if (path === '/apply') {
        applied++;
        target.result = { status: 'applied' };
        return route.fulfill({ json: { run: { ...RUN, status: 'applied' }, items: [target] } });
      }
      return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
    });

    await page.goto('/wiki/curation');
    const cards = page.getByTestId('curation-cards');
    await cards.getByRole('checkbox', { name: 'Power' }).check();
    await cards.getByRole('checkbox', { name: 'Rack' }).check();
    expect(target.decision).toBeNull();
    await cards.getByRole('button', { name: 'Add links' }).click();
    await expect(cards.getByText('Add 2 links')).toBeVisible();

    await page.reload();
    await expect(cards.getByText('Add 2 links')).toBeVisible();
    expect(target.decision).toEqual({
      kind: 'accept',
      actions: [
        { type: 'add_link', from: power, to: self },
        { type: 'add_link', from: rack, to: self },
      ],
    });

    await page.getByRole('button', { name: 'Apply & close' }).click();
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(page.getByText('1 applied, 0 skipped, 0 failed.')).toBeVisible();
    expect(applied).toBe(1);
  });

  test('a user sees how far a collecting run has got', async ({ page }) => {
    const made = '2026-01-01T00:00:00Z';
    const items = [
      { ...item('a', 'entities/first.md', 'orphans', null), createdAt: made },
      { ...item('b', 'entities/second.md', 'orphans', null), createdAt: made },
    ];
    items[0]!.analysedAt = '2026-01-01T00:01:00Z';
    (items[1] as { analysedAt: string | null }).analysedAt = null;
    await page.route('**/api/v1/curation/**', (route: Route) => {
      const path = new URL(route.request().url()).pathname.replace('/api/v1/curation', '');
      if (path === '/runs/open') {
        return route.fulfill({ json: { run: { ...RUN, status: 'collecting' }, items } });
      }
      if (path === '/pages') return route.fulfill({ json: [] });
      if (path.endsWith('/move')) return route.fulfill({ json: { targets: [] } });
      return route.fulfill({ json: { content: 'text', frontmatter: {}, taxonomy: [] } });
    });

    await page.goto('/wiki/curation');
    await expect(page.getByText('Asking the model: 1 of 2 pages')).toBeVisible();
    await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
    await expect(page.getByText('Working on homelab: entities/second.md')).toBeVisible();
    await expect(page).toHaveTitle('(1/2) Wiki curation');
  });
});
