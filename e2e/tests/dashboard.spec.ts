import { test, expect, type Page, type Locator, type APIRequestContext } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';
import { expectPinnedFooter } from '../lib/dialog.js';

// CM6's `.cm-content` is a real contenteditable root, not a form control —
// there's no `<label>`/`value` for `.fill()`/`getByLabel()` to use. Select
// all then insertText fires a real input event and replaces the whole
// selection in one shot, matching CodeMirror's own input pipeline more
// reliably than a keystroke-by-keystroke `.type()`.
async function setRawEditorContent(page: Page, dialog: Locator, text: string) {
  const content = dialog.locator('[data-testid="widget-drawer-raw-editor"] .cm-content');
  await content.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(text);
}

async function setCsvEditorContent(page: Page, dialog: Locator, text: string) {
  const content = dialog.locator('[data-testid="widget-drawer-csv-editor"] .cm-content');
  await content.click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(text);
}

// Radix Select's popover content renders through a portal attached to
// <body>, not inside the drawer's own DOM subtree — so the option is
// queried page-wide, same as the trigger click is scoped to the drawer.
async function selectWidgetType(page: Page, dialog: Locator, label: string) {
  await dialog.getByTestId('widget-type-picker').click();
  await page.getByRole('option', { name: label }).click();
}

const suite: TestSuite = {
  id: 53,
  name: 'Dashboard',
  description:
    'Verifies the dashboard renders as the app landing page with a responsive widget grid',
  purpose: 'Catch regressions in the dashboard landing page and its grid responsiveness',
  tags: ['@smoke', '@user-workflow'],
  steps: [
    {
      tags: ['@smoke'],
      action: 'Load /',
      expectedOutcome:
        'Dashboard renders with at least one markdown widget showing title, subtitle, and rendered content',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'From Wiki, click the sidebar Dashboard link',
      expectedOutcome: 'Navigates to / with widgets visible',
      test: () => {},
    },
    {
      tags: ['@smoke'],
      action: 'Resize to mobile/tablet/desktop widths',
      expectedOutcome: 'Grid column count changes per breakpoint with no horizontal overflow',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'On a short viewport, open Dashboard settings and scroll its form',
      expectedOutcome:
        'Cancel/Save stay pinned on-screen at the bottom of the drawer, reachable without scrolling',
      test: () => {},
    },
  ],
};

// Persistence suite (#178) — mutates real dashboard widget files on disk,
// so these run under @user-workflow only, never @smoke (which must not
// make any changes per e2e/AGENTS.md's tag table).
const persistenceSuite: TestSuite = {
  id: 54,
  name: 'Dashboard widget persistence',
  description: 'Verifies widget CRUD round-trips to disk and a broken file is recoverable',
  purpose:
    'Catch regressions in issue #178 — widgets must survive a reload, and a malformed file must stay recoverable rather than breaking the whole dashboard',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Add a widget, reload, delete it, reload again',
      expectedOutcome: 'The widget persists across the first reload and is gone after the second',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Corrupt a widget file via the raw API, reload, fix it through "Edit raw file"',
      expectedOutcome:
        'The dashboard shows an error card instead of failing to load; its drawer opens straight onto the Raw tab, and the widget renders normally once the fixed text is validated and saved',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open a healthy widget, switch to Raw, edit it directly, validate, save',
      expectedOutcome: 'Validate passes and Save persists the edit across a reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open a healthy widget, switch to Raw, break the frontmatter, validate',
      expectedOutcome:
        'An inline error appears and the Form tab stays unreachable until the text is fixed',
      test: () => {},
    },
  ],
};

async function gridColumnCount(page: Page): Promise<number> {
  const value = await page.locator('[data-testid="dashboard-grid"]').evaluate((el) => {
    return getComputedStyle(el).gridTemplateColumns;
  });
  return value.trim().split(/\s+/).length;
}

test.describe(
  '@smoke @user-workflow',
  {
    annotation: suiteAnnotations(suite),
  },
  () => {
    test('dashboard renders with widget content', async ({ page }, testInfo) => {
      await page.goto('/');
      await pauseBeforeAction(page, testInfo);

      await expect(page.getByTestId('dashboard-grid')).toBeVisible();

      const firstCard = page.getByTestId('widget-card').first();
      await expect(firstCard).toBeVisible();
      // level: 2 disambiguates the widget's own <h2> title from the
      // markdown content's <h1> heading just below it, whose text
      // ("Welcome to Amazing Hashbrown") also contains "Welcome".
      await expect(
        firstCard.getByRole('heading', { level: 2, name: 'Welcome', exact: true }),
      ).toBeVisible();
      await expect(firstCard.getByText('Your AI Workspace')).toBeVisible();
      await expect(
        firstCard.getByRole('heading', { name: 'Welcome to Amazing Hashbrown' }),
      ).toBeVisible();
    });

    test('sidebar Dashboard link navigates home', async ({ page }, testInfo) => {
      await page.goto('/wiki');
      await pauseBeforeAction(page, testInfo);

      await page.getByRole('link', { name: 'Dashboard' }).click();

      await expect(page).toHaveURL('/');
      await expect(page.getByTestId('dashboard-grid')).toBeVisible();
    });

    test.describe('Mobile viewport (<640px)', () => {
      test.use({ viewport: { width: 375, height: 812 } });

      test('grid renders a single column with no horizontal overflow', async ({
        page,
      }, testInfo) => {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        expect(await gridColumnCount(page)).toBe(1);

        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth).toBeLessThanOrEqual(375 + 1);
      });
    });

    // Below 1024px there's only one state — a single-column stack by order,
    // w/h ignored entirely (#314's design spec §4.1) — the 2-column tablet
    // tier this used to assert no longer exists.
    test.describe('Sub-desktop viewport (640-1023px)', () => {
      test.use({ viewport: { width: 800, height: 900 } });

      test('grid renders a single column with no horizontal overflow', async ({
        page,
      }, testInfo) => {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        expect(await gridColumnCount(page)).toBe(1);

        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth).toBeLessThanOrEqual(800 + 1);
      });
    });

    // At/above 1024px the grid is a fixed 12-column track (#314) — every
    // widget spans `grid-column: span w`, not a responsive 1/2/3-column
    // stack.
    test.describe('Desktop viewport (>=1024px)', () => {
      test.use({ viewport: { width: 1280, height: 900 } });

      test('grid renders a 12-column fixed track with no horizontal overflow', async ({
        page,
      }, testInfo) => {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        expect(await gridColumnCount(page)).toBe(12);

        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(scrollWidth).toBeLessThanOrEqual(1280 + 1);
      });
    });

    // Regression: the settings form used to have no scroll region, so on a
    // short viewport the <dialog>'s overflow-hidden clipped Cancel/Save and
    // they couldn't be reached at all. Read-only — exits via Cancel.
    test.describe('Short viewport', () => {
      test.use({ viewport: { width: 1280, height: 420 } });

      test('Dashboard settings keeps Cancel/Save pinned on-screen while the form scrolls', async ({
        page,
      }, testInfo) => {
        await page.goto('/');
        await page.getByTestId('dashboard-settings-trigger').click();
        // Closed drawers are aria-hidden, so this matches only the open one
        // even though every widget's drawer is mounted on the page.
        const dialog = page.getByRole('dialog', { name: 'Dashboard settings' });
        await expect(dialog).toBeVisible();
        await pauseBeforeAction(page, testInfo);

        await expectPinnedFooter(page, dialog);

        await dialog.getByRole('button', { name: 'Cancel' }).click();
        await expect(dialog).toBeHidden();
      });
    });
  },
);

async function deleteWidgetIfExists(request: APIRequestContext, id: string) {
  await request.delete(`/api/v1/dashboards/default/widgets/${id}`).catch(() => {});
}

// Chart widget types suite (#313) — mutates real dashboard widget files on
// disk, so @user-workflow only, same reasoning as the persistence suite above.
const chartWidgetsSuite: TestSuite = {
  id: 55,
  name: 'Dashboard chart widget types',
  description:
    'Verifies Big Number, Line Graph, and Pie Graph widgets can be added, rendered, validated, and deleted',
  purpose:
    'Catch regressions in issue #313 — the three new widget types must persist and render like Markdown already does, and bad CSV/color input must block the save with an inline error',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Add a Big Number widget with no value',
      expectedOutcome: 'Renders "N/A" and persists across a reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add a Line Graph widget with valid CSV data',
      expectedOutcome:
        'Validate passes, the widget is created, an svg line renders, persists across a reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add a Pie Graph widget with valid CSV data',
      expectedOutcome:
        'Validate passes, the widget is created, an svg pie and a matching legend render, persists across a reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: "Hover a Pie Graph widget's legend row",
      expectedOutcome: "The tooltip appears showing that row's label (linked legend/slice hover)",
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Attempt to save a Line Graph widget whose CSV is missing its header',
      expectedOutcome: 'An inline validation error appears and no widget is created',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Seed one widget of each of the 5 types via the API, load the dashboard',
      expectedOutcome: 'All five render without error',
      test: () => {},
    },
  ],
};

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(chartWidgetsSuite),
  },
  () => {
    test('add a big-number widget with no value — renders N/A and persists', async ({
      page,
    }, testInfo) => {
      const title = `E2E big number ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await page.getByTestId('dashboard-add-widget').click();
        const addDrawer = page.locator('dialog[open]');
        await selectWidgetType(page, addDrawer, 'Big Number');
        await addDrawer.getByLabel('Title', { exact: true }).fill(title);
        await addDrawer.getByRole('button', { name: 'Save' }).click();

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        await expect(card.getByText('N/A')).toBeVisible();

        const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
        const body = (await widgets.json()) as Array<{
          status: string;
          widget?: { id: string; title: string };
        }>;
        widgetId =
          body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;

        await page.reload();
        await expect(
          page.getByTestId('widget-card').filter({ hasText: title }).getByText('N/A'),
        ).toBeVisible();
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('add a line-graph widget with valid CSV — renders a line and persists', async ({
      page,
    }, testInfo) => {
      const title = `E2E line graph ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await page.getByTestId('dashboard-add-widget').click();
        const addDrawer = page.locator('dialog[open]');
        await selectWidgetType(page, addDrawer, 'Line Graph');
        await addDrawer.getByLabel('Title', { exact: true }).fill(title);
        await setCsvEditorContent(page, addDrawer, 'label,value\n09:00,120\n09:05,135');
        await addDrawer.getByTestId('widget-drawer-validate').click();
        await addDrawer.getByRole('button', { name: 'Save' }).click();

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        await expect(card.getByTestId('line-graph-widget').locator('svg path')).toHaveCount(1);

        const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
        const body = (await widgets.json()) as Array<{
          status: string;
          widget?: { id: string; title: string };
        }>;
        widgetId =
          body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;

        await page.reload();
        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toBeVisible();
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('add a pie-graph widget with valid CSV — renders segments and persists', async ({
      page,
    }, testInfo) => {
      const title = `E2E pie graph ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await page.getByTestId('dashboard-add-widget').click();
        const addDrawer = page.locator('dialog[open]');
        await selectWidgetType(page, addDrawer, 'Pie Graph');
        await addDrawer.getByLabel('Title', { exact: true }).fill(title);
        await setCsvEditorContent(page, addDrawer, 'label,value\nQuery,30\nAnalysis,25');
        await addDrawer.getByTestId('widget-drawer-validate').click();
        await addDrawer.getByRole('button', { name: 'Save' }).click();

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        await expect(card.getByTestId('pie-graph-widget').locator('svg path')).toHaveCount(2);
        await expect(card.getByTestId('pie-chart-legend-row')).toHaveCount(2);

        const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
        const body = (await widgets.json()) as Array<{
          status: string;
          widget?: { id: string; title: string };
        }>;
        widgetId =
          body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;

        await page.reload();
        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toBeVisible();
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('hovering a pie-graph legend row shows the tooltip with its label (linked hover)', async ({
      page,
    }, testInfo) => {
      const title = `E2E pie hover ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await page.getByTestId('dashboard-add-widget').click();
        const addDrawer = page.locator('dialog[open]');
        await selectWidgetType(page, addDrawer, 'Pie Graph');
        await addDrawer.getByLabel('Title', { exact: true }).fill(title);
        await setCsvEditorContent(page, addDrawer, 'label,value\nQuery,30\nAnalysis,25');
        await addDrawer.getByTestId('widget-drawer-validate').click();
        await addDrawer.getByRole('button', { name: 'Save' }).click();

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        await card.getByTestId('pie-chart-legend-row').filter({ hasText: 'Query' }).hover();
        await expect(card.getByTestId('pie-chart-tooltip')).toBeVisible();
        await expect(card.getByTestId('pie-chart-tooltip')).toContainText('Query');

        const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
        const body = (await widgets.json()) as Array<{
          status: string;
          widget?: { id: string; title: string };
        }>;
        widgetId =
          body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('an invalid line-graph CSV blocks save with an inline error, no widget created', async ({
      page,
    }, testInfo) => {
      await page.goto('/');
      await pauseBeforeAction(page, testInfo);

      await page.getByTestId('dashboard-add-widget').click();
      const addDrawer = page.locator('dialog[open]');
      await selectWidgetType(page, addDrawer, 'Line Graph');
      const title = `E2E invalid csv ${testInfo.testId}`;
      await addDrawer.getByLabel('Title', { exact: true }).fill(title);
      // Missing the required "label,value" header row.
      await setCsvEditorContent(page, addDrawer, '09:00,120\n09:05,135');
      await addDrawer.getByRole('button', { name: 'Save' }).click();

      await expect(addDrawer.getByTestId('widget-drawer-raw-error')).toBeVisible();
      await expect(page.getByTestId('widget-card').filter({ hasText: title })).toHaveCount(0);
    });

    test('a dashboard seeded with one of each widget type renders all without error', async ({
      page,
    }, testInfo) => {
      const createdIds: string[] = [];
      const titles = {
        markdown: `E2E all-types md ${testInfo.testId}`,
        bigNumber: `E2E all-types num ${testInfo.testId}`,
        line: `E2E all-types line ${testInfo.testId}`,
        pie: `E2E all-types pie ${testInfo.testId}`,
        svg: `E2E all-types svg ${testInfo.testId}`,
      };

      async function seed(data: Record<string, unknown>) {
        const res = await page.request.post('/api/v1/dashboards/default/widgets', { data });
        createdIds.push(((await res.json()) as { id: string }).id);
      }

      try {
        await seed({ type: 'markdown', title: titles.markdown, content: 'hi' });
        await seed({ type: 'big-number', title: titles.bigNumber, value: 1 });
        await seed({ type: 'line-graph', title: titles.line, data: 'label,value\nA,1' });
        await seed({ type: 'pie-graph', title: titles.pie, data: 'label,value\nA,1' });
        await seed({ type: 'svg', title: titles.svg, content: '<svg viewBox="0 0 1 1"></svg>' });

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        for (const title of Object.values(titles)) {
          await expect(page.getByTestId('widget-card').filter({ hasText: title })).toBeVisible();
        }
      } finally {
        for (const id of createdIds) await deleteWidgetIfExists(page.request, id);
      }
    });
  },
);

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(persistenceSuite),
  },
  () => {
    test('add, reload, delete, reload — real backend, no mocking', async ({ page }, testInfo) => {
      const title = `E2E widget ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        // Every widget drawer (add + one per existing widget) stays mounted
        // in the DOM simultaneously (a native <dialog> per instance) — only
        // the one with the `open` attribute is the one just opened, so
        // every field/button interaction below is scoped to it rather than
        // an unscoped getByLabel/getByRole, which would match all of them.
        await page.getByTestId('dashboard-add-widget').click();
        const addDrawer = page.locator('dialog[open]');
        // exact:true — "Subtitle" is also a label text here, and Playwright's
        // getByLabel does a case-insensitive substring match by default.
        await addDrawer.getByLabel('Title', { exact: true }).fill(title);
        await addDrawer.getByLabel('Content (Markdown)').fill('Added by an E2E test.');
        await addDrawer.getByRole('button', { name: 'Save' }).click();

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();

        // Capture the id so cleanup works even if a later assertion fails.
        const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
        const body = (await widgets.json()) as Array<{
          status: string;
          widget?: { id: string; title: string };
        }>;
        widgetId =
          body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;

        await page.reload();
        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toBeVisible();

        page.once('dialog', (dialog) => dialog.accept());
        await page
          .getByTestId('widget-card')
          .filter({ hasText: title })
          .getByTestId('widget-delete-button')
          .click();

        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toHaveCount(0);
        await page.reload();
        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toHaveCount(0);
        widgetId = null; // already deleted through the UI
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('a malformed widget file surfaces an error card and is recoverable via "Edit raw file"', async ({
      page,
    }, testInfo) => {
      const title = `E2E broken widget ${testInfo.testId}`;
      const created = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'markdown', title, content: 'original content' },
      });
      const widget = (await created.json()) as { id: string };

      try {
        // Corrupt the file directly through the raw endpoint — no UI
        // action produces this state, so it's seeded via the API per
        // e2e/AGENTS.md's "mock/seed the state, not the live interaction".
        await page.request.put(`/api/v1/dashboards/default/widgets/${widget.id}/raw`, {
          data: { raw: '---\ntitle: [unterminated\n---\nBody' },
        });

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        const errorCard = page.getByTestId('widget-error-card');
        await expect(errorCard).toBeVisible();
        await expect(errorCard.getByText('Unable to load this widget')).toBeVisible();

        await errorCard.getByTestId('widget-edit-raw-button').click();
        const rawDrawer = page.locator('dialog[open]');
        // Lands straight on Raw — Form has nothing valid to show for a file
        // that never parsed.
        await expect(rawDrawer.getByTestId('widget-drawer-raw-editor')).toBeVisible();

        await setRawEditorContent(
          page,
          rawDrawer,
          '---\ntitle: Fixed widget\ntype: markdown\norder: 0\n---\nFixed content',
        );
        await rawDrawer.getByTestId('widget-drawer-validate').click();
        await rawDrawer.getByRole('button', { name: 'Save' }).click();

        await page.reload();
        await expect(page.getByTestId('widget-error-card')).toHaveCount(0);
        await expect(
          page.getByTestId('widget-card').filter({ hasText: 'Fixed widget' }),
        ).toBeVisible();
      } finally {
        await deleteWidgetIfExists(page.request, widget.id);
      }
    });

    test('editing a healthy widget directly in Raw persists after validate + save', async ({
      page,
    }, testInfo) => {
      const title = `E2E raw-edit widget ${testInfo.testId}`;
      const created = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'markdown', title, content: 'original content' },
      });
      const widget = (await created.json()) as { id: string };

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await card.getByTestId('widget-edit-button').click();
        const drawer = page.locator('dialog[open]');

        await drawer.getByTestId('widget-drawer-tab-raw').click();
        await setRawEditorContent(
          page,
          drawer,
          `---\ntitle: "${title}"\ntype: "markdown"\norder: 0\n---\n\nEdited directly in Raw.`,
        );

        await drawer.getByTestId('widget-drawer-validate').click();
        await drawer.getByRole('button', { name: 'Save' }).click();

        // Confirm the dialog actually closed (the save went through) before
        // reloading — but don't assert on the card's text pre-reload: the
        // dialog (and its CodeMirror content, which has the same text) is a
        // DOM descendant of the widget-card element and stays mounted even
        // once closed, so a `card.getByText(...)` here would ambiguously
        // match both the real rendered content and the editor's own line.
        await expect(page.locator('dialog[open]')).toHaveCount(0);
        await page.reload();
        await expect(
          page
            .getByTestId('widget-card')
            .filter({ hasText: title })
            .getByText('Edited directly in Raw.'),
        ).toBeVisible();
      } finally {
        await deleteWidgetIfExists(page.request, widget.id);
      }
    });

    test('breaking the frontmatter in Raw shows an inline error and blocks the Form tab', async ({
      page,
    }, testInfo) => {
      const title = `E2E raw-break widget ${testInfo.testId}`;
      const created = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'markdown', title, content: 'original content' },
      });
      const widget = (await created.json()) as { id: string };

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await card.getByTestId('widget-edit-button').click();
        const drawer = page.locator('dialog[open]');

        await drawer.getByTestId('widget-drawer-tab-raw').click();
        await setRawEditorContent(page, drawer, '---\ntitle: [unterminated\n---\nBroken');
        await drawer.getByTestId('widget-drawer-validate').click();

        await expect(drawer.getByTestId('widget-drawer-raw-error')).toBeVisible();
        await drawer.getByTestId('widget-drawer-tab-form').click();
        // Still on Raw — the Form tab click itself re-checks and stays put.
        await expect(drawer.getByTestId('widget-drawer-raw-editor')).toBeVisible();
      } finally {
        await deleteWidgetIfExists(page.request, widget.id);
      }
    });
  },
);

// Drag reorder + resize suite (#314) — mutates real dashboard widget files
// on disk and needs the full 12-column desktop grid, so @user-workflow
// only, same reasoning as the other mutating suites above.
const layoutSuite: TestSuite = {
  id: 56,
  name: 'Dashboard widget layout',
  description: 'Verifies drag-reorder and resize persist to disk and broadcast live',
  purpose:
    "Catch regressions in issue #314 — a drag or resize must survive a reload, and another open tab must pick up the change over SSE without a manual refresh, since that's the whole point of the feature over #179's non-persistent foundation",
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Enter Edit Mode, drag one widget onto another, reload',
      expectedOutcome:
        "The dragged widget lands at the target's former slot and the new order survives the reload",
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: "Enter Edit Mode, drag a widget's corner resize handle, reload",
      expectedOutcome:
        'The widget grows beyond its original span and the new size survives the reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open a second tab on the same dashboard, reorder in the first tab',
      expectedOutcome: "The second tab's widget order updates live, with no manual refresh",
      test: () => {},
    },
  ],
};

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(layoutSuite),
  },
  () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    async function seedMarkdown(page: Page, title: string, content = 'x'): Promise<string> {
      const res = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'markdown', title, content },
      });
      return ((await res.json()) as { id: string }).id;
    }

    // :visible excludes each card's own (closed, but still in the DOM)
    // "Edit widget" drawer heading — also an <h2>, nested inside the card.
    async function cardTitles(page: Page): Promise<string[]> {
      return page.getByTestId('widget-card').locator('h2:visible').allTextContents();
    }

    test('drag-reordering a widget onto another persists across reload', async ({
      page,
    }, testInfo) => {
      const titleA = `E2E layout A ${testInfo.testId}`;
      const titleB = `E2E layout B ${testInfo.testId}`;
      const createdIds: string[] = [];

      try {
        createdIds.push(await seedMarkdown(page, titleA));
        createdIds.push(await seedMarkdown(page, titleB));

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);
        await expect(page.getByTestId('widget-card').filter({ hasText: titleB })).toBeVisible();

        await page.getByTestId('dashboard-edit-mode-toggle').click();

        const cardA = page.getByTestId('widget-card').filter({ hasText: titleA });
        const cardB = page.getByTestId('widget-card').filter({ hasText: titleB });
        // B was created after A, so A already sits immediately before B —
        // dragging A onto B would be a no-op under "insert before target"
        // semantics (ADR-0008). Drag B onto A instead, a genuine move.
        const handleB = cardB.getByTestId('widget-drag-handle');

        const handleBox = await handleB.boundingBox();
        const targetBox = await cardA.boundingBox();
        if (!handleBox || !targetBox) throw new Error('could not measure drag elements');

        await page.mouse.move(
          handleBox.x + handleBox.width / 2,
          handleBox.y + handleBox.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          targetBox.x + targetBox.width / 2,
          targetBox.y + targetBox.height / 2,
          { steps: 10 },
        );
        await page.mouse.up();

        await expect(async () => {
          const titles = await cardTitles(page);
          expect(titles.indexOf(titleB)).toBeLessThan(titles.indexOf(titleA));
        }).toPass();

        await page.reload();
        await pauseBeforeAction(page, testInfo);
        const titlesAfterReload = await cardTitles(page);
        expect(titlesAfterReload.indexOf(titleB)).toBeLessThan(titlesAfterReload.indexOf(titleA));
      } finally {
        for (const id of createdIds) await deleteWidgetIfExists(page.request, id);
      }
    });

    test('resizing a widget via its corner handle persists across reload', async ({
      page,
    }, testInfo) => {
      const title = `E2E layout resize ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        widgetId = await seedMarkdown(page, title);

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);
        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        const originalBox = await card.boundingBox();
        if (!originalBox) throw new Error('could not measure widget card');

        await page.getByTestId('dashboard-edit-mode-toggle').click();
        const handle = card.getByTestId('widget-resize-handle');
        const handleBox = await handle.boundingBox();
        if (!handleBox) throw new Error('could not measure resize handle');

        await page.mouse.move(
          handleBox.x + handleBox.width / 2,
          handleBox.y + handleBox.height / 2,
        );
        await page.mouse.down();
        // Drag well past the markdown minimum (3×2) in both directions —
        // several columns and rows, not a fine-grained pixel target, so the
        // assertion below only needs "grew", not an exact w/h.
        await page.mouse.move(
          handleBox.x + handleBox.width / 2 + 400,
          handleBox.y + handleBox.height / 2 + 300,
          { steps: 10 },
        );
        await page.mouse.up();

        await expect(async () => {
          const box = await card.boundingBox();
          expect(box).not.toBeNull();
          expect(box!.width).toBeGreaterThan(originalBox.width);
          expect(box!.height).toBeGreaterThan(originalBox.height);
        }).toPass();

        await page.reload();
        await pauseBeforeAction(page, testInfo);
        const boxAfterReload = await page
          .getByTestId('widget-card')
          .filter({ hasText: title })
          .boundingBox();
        expect(boxAfterReload).not.toBeNull();
        expect(boxAfterReload!.width).toBeGreaterThan(originalBox.width);
        expect(boxAfterReload!.height).toBeGreaterThan(originalBox.height);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('a second tab picks up a reorder live over SSE, with no manual refresh', async ({
      page,
      context,
    }, testInfo) => {
      const titleA = `E2E layout live A ${testInfo.testId}`;
      const titleB = `E2E layout live B ${testInfo.testId}`;
      const createdIds: string[] = [];

      try {
        createdIds.push(await seedMarkdown(page, titleA));
        createdIds.push(await seedMarkdown(page, titleB));

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);
        await expect(page.getByTestId('widget-card').filter({ hasText: titleB })).toBeVisible();

        const secondTab = await context.newPage();
        await secondTab.goto('/');
        await expect(
          secondTab.getByTestId('widget-card').filter({ hasText: titleB }),
        ).toBeVisible();

        await page.getByTestId('dashboard-edit-mode-toggle').click();
        const cardA = page.getByTestId('widget-card').filter({ hasText: titleA });
        const cardB = page.getByTestId('widget-card').filter({ hasText: titleB });
        // B was created after A, so A already sits immediately before B —
        // dragging A onto B would be a no-op under "insert before target"
        // semantics (ADR-0008). Drag B onto A instead, a genuine move.
        const handleB = cardB.getByTestId('widget-drag-handle');

        const handleBox = await handleB.boundingBox();
        const targetBox = await cardA.boundingBox();
        if (!handleBox || !targetBox) throw new Error('could not measure drag elements');

        await page.mouse.move(
          handleBox.x + handleBox.width / 2,
          handleBox.y + handleBox.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          targetBox.x + targetBox.width / 2,
          targetBox.y + targetBox.height / 2,
          { steps: 10 },
        );
        await page.mouse.up();

        // No reload or refresh on secondTab — the reorder must arrive over
        // the standing SSE channel (dashboard_reordered) on its own.
        await expect(async () => {
          const titles = await secondTab
            .getByTestId('widget-card')
            .locator('h2:visible')
            .allTextContents();
          expect(titles.indexOf(titleB)).toBeLessThan(titles.indexOf(titleA));
        }).toPass();

        await secondTab.close();
      } finally {
        for (const id of createdIds) await deleteWidgetIfExists(page.request, id);
      }
    });
  },
);

// Spacer Widget / Ghost Cell / card overflow fix suite — mutates real
// dashboard widget files on disk and needs the full desktop grid, so
// @user-workflow only, same reasoning as the other mutating suites above.
const whitespaceSuite: TestSuite = {
  id: 57,
  name: 'Dashboard whitespace controls',
  description: 'Verifies the Spacer Widget, Ghost Cell overlay, and the widget card overflow fix',
  purpose:
    "Catch regressions from the Spacer/Ghost Cell/card-layout design — a Spacer must stay invisible outside Edit Mode yet behave like a real reorderable widget inside it, Ghost Cells must only ever appear in Edit Mode, and a widget whose content overflows its card must keep its footer visible instead of pushing it out of the card's bounds",
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action:
        'Add a Spacer widget, toggle Edit Mode off/on, drag-reorder it among real widgets, reload',
      expectedOutcome:
        'No card renders for it outside Edit Mode; inside Edit Mode it shows a labeled, draggable, deletable placeholder; its new order survives the reload',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Toggle Edit Mode on a dashboard with real widgets',
      expectedOutcome:
        'Dashed Ghost Cell overlays appear over empty grid cells and disappear again once Edit Mode is turned back off',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add a Markdown widget with content long enough to overflow its card',
      expectedOutcome:
        "The card's footer (provenance badge/timestamp) stays within the card's own bottom edge while its content region scrolls independently",
      test: () => {},
    },
  ],
};

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(whitespaceSuite),
  },
  () => {
    test.use({ viewport: { width: 1280, height: 900 } });

    async function seedMarkdown(page: Page, title: string, content = 'x'): Promise<string> {
      const res = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'markdown', title, content },
      });
      return ((await res.json()) as { id: string }).id;
    }

    async function seedSpacer(page: Page): Promise<string> {
      const res = await page.request.post('/api/v1/dashboards/default/widgets', {
        data: { type: 'spacer' },
      });
      return ((await res.json()) as { id: string }).id;
    }

    test('a Spacer widget is invisible outside Edit Mode, a real draggable placeholder inside it, and its position persists', async ({
      page,
    }, testInfo) => {
      // Deliberately avoids the word "spacer" — Playwright's `hasText`
      // string filter is case-insensitive, so a title containing it would
      // also match the `hasText: 'Spacer'` filter used below for the
      // Spacer widget's own card, defeating the "no card renders outside
      // Edit Mode" assertion.
      const titleA = `E2E whitespace-anchor-widget ${testInfo.testId}`;
      const createdIds: string[] = [];

      try {
        const anchorId = await seedMarkdown(page, titleA);
        createdIds.push(anchorId);
        const spacerId = await seedSpacer(page);
        createdIds.push(spacerId);

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);
        await expect(page.getByTestId('widget-card').filter({ hasText: titleA })).toBeVisible();

        // No card at all for the spacer outside Edit Mode — it's blank
        // grid space, not a hidden-but-present card.
        await expect(page.getByTestId('widget-card').filter({ hasText: 'Spacer' })).toHaveCount(0);

        await page.getByTestId('dashboard-edit-mode-toggle').click();

        const spacerCard = page.getByTestId('widget-card').filter({ hasText: 'Spacer' });
        await expect(spacerCard).toBeVisible();
        await expect(spacerCard.getByTestId('widget-drag-handle')).toBeVisible();
        await expect(spacerCard.getByTestId('widget-delete-button')).toBeVisible();

        // Drag it onto the real widget to reorder, the same gesture the
        // layout suite above uses.
        const handle = spacerCard.getByTestId('widget-drag-handle');
        const targetCard = page.getByTestId('widget-card').filter({ hasText: titleA });
        const handleBox = await handle.boundingBox();
        const targetBox = await targetCard.boundingBox();
        if (!handleBox || !targetBox) throw new Error('could not measure drag elements');

        await page.mouse.move(
          handleBox.x + handleBox.width / 2,
          handleBox.y + handleBox.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          targetBox.x + targetBox.width / 2,
          targetBox.y + targetBox.height / 2,
          { steps: 10 },
        );
        await page.mouse.up();

        await expect(async () => {
          const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
          const body = (await widgets.json()) as Array<{
            status: string;
            widget?: { id: string; order: number };
          }>;
          const spacerOrder = body.find((r) => r.status === 'ok' && r.widget?.id === spacerId)
            ?.widget?.order;
          const anchorOrder = body.find((r) => r.status === 'ok' && r.widget?.id === anchorId)
            ?.widget?.order;
          expect(spacerOrder).toBeLessThan(anchorOrder!);
        }).toPass();

        await page.reload();
        await pauseBeforeAction(page, testInfo);
        await page.getByTestId('dashboard-edit-mode-toggle').click();
        await expect(page.getByTestId('widget-card').filter({ hasText: 'Spacer' })).toBeVisible();
      } finally {
        for (const id of createdIds) await deleteWidgetIfExists(page.request, id);
      }
    });

    test('Ghost Cells appear only in Edit Mode', async ({ page }, testInfo) => {
      const title = `E2E ghost cells ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        widgetId = await seedMarkdown(page, title);

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);
        await expect(page.getByTestId('widget-card').filter({ hasText: title })).toBeVisible();

        await expect(page.getByTestId('ghost-cell')).toHaveCount(0);

        await page.getByTestId('dashboard-edit-mode-toggle').click();
        await expect(async () => {
          expect(await page.getByTestId('ghost-cell').count()).toBeGreaterThan(0);
        }).toPass();

        await page.getByTestId('dashboard-edit-mode-toggle').click();
        await expect(page.getByTestId('ghost-cell')).toHaveCount(0);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('a long Markdown widget keeps its footer within the card bottom while only its content scrolls', async ({
      page,
    }, testInfo) => {
      const title = `E2E overflow fix ${testInfo.testId}`;
      const longContent = Array.from(
        { length: 80 },
        (_, i) => `Line ${i + 1} of overflowing content.`,
      ).join('\n\n');
      let widgetId: string | null = null;

      try {
        const created = await page.request.post('/api/v1/dashboards/default/widgets', {
          data: { type: 'markdown', title, content: longContent },
        });
        widgetId = ((await created.json()) as { id: string }).id;

        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();

        const footer = card.getByTestId('widget-card-provenance');
        await expect(footer).toBeVisible();

        const cardBox = await card.boundingBox();
        const footerBox = await footer.boundingBox();
        if (!cardBox || !footerBox) throw new Error('could not measure card/footer');

        // The regression this guards against: the footer rendering below
        // the card's own bottom edge. Its bottom must stay within the
        // card's bounds (+1px rounding allowance).
        expect(footerBox.y + footerBox.height).toBeLessThanOrEqual(cardBox.y + cardBox.height + 1);

        const content = card.getByTestId('widget-content');
        await expect(content).toBeVisible();
        const scrollHeight = await content.evaluate((el) => el.scrollHeight);
        const clientHeight = await content.evaluate((el) => el.clientHeight);
        // Confirms the content region itself is the one that overflows and
        // scrolls — not just "the card happens to be tall enough".
        expect(scrollHeight).toBeGreaterThan(clientHeight);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });
  },
);

// SVG widget suite (#426). Jest can't mount the real Shadow DOM sandbox's CSS
// isolation, so the style-leak check lives here (same reason as suite 62).
const svgWidgetSuite: TestSuite = {
  id: 104,
  name: 'Dashboard SVG widget',
  description:
    'Verifies an SVG widget can be added from its raw SVG source, renders inside the SVG Sandbox, persists across a reload, rejects non-SVG content, keeps an embedded <style> from leaking into the page, and renders links and an inline audio player (ADR-0082)',
  purpose:
    'Catch regressions in issue #426 — the SVG widget must persist and render like Markdown, reject non-SVG bodies at write time, and stay CSS-isolated from the rest of the dashboard',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Add an SVG widget with a valid <svg> element and reload',
      expectedOutcome: 'A real svg renders inside the sandbox in the widget card and persists',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Attempt to save an SVG widget whose content is not an <svg> element',
      expectedOutcome: 'The save is rejected, the drawer stays open, and no widget is created',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add an SVG widget whose <style> would hide every div on the page',
      expectedOutcome: 'The dashboard stays visible: the rule applies only inside the SVG',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add an SVG widget containing a link and an <audio> player',
      expectedOutcome:
        'The link opens in a new tab safely and the player is visible with controls, paused, with nothing fetched until the user presses play',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add an SVG widget whose <audio> tries to autoplay with an inline handler',
      expectedOutcome: 'The player renders but never autoplays and carries no event handlers',
      test: () => {},
    },
  ],
};

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(svgWidgetSuite),
  },
  () => {
    async function findWidgetId(page: Page, title: string) {
      const widgets = await page.request.get('/api/v1/dashboards/default/widgets');
      const body = (await widgets.json()) as Array<{
        status: string;
        widget?: { id: string; title: string };
      }>;
      return body.find((r) => r.status === 'ok' && r.widget?.title === title)?.widget?.id ?? null;
    }

    async function addSvgWidget(page: Page, title: string, content: string) {
      await page.getByTestId('dashboard-add-widget').click();
      const addDrawer = page.locator('dialog[open]');
      await selectWidgetType(page, addDrawer, 'SVG');
      await addDrawer.getByLabel('Title', { exact: true }).fill(title);
      await addDrawer.getByLabel('Content (SVG)').fill(content);
      await addDrawer.getByRole('button', { name: 'Save' }).click();
      return addDrawer;
    }

    test('add an svg widget — renders inside the sandbox and persists', async ({
      page,
    }, testInfo) => {
      const title = `E2E svg ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await addSvgWidget(
          page,
          title,
          '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4" fill="#06c"/></svg>',
        );

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        // Playwright's CSS engine pierces open shadow roots.
        await expect(card.getByTestId('svg-sandbox').locator('svg circle')).toHaveCount(1);

        widgetId = await findWidgetId(page, title);

        await page.reload();
        await expect(
          page
            .getByTestId('widget-card')
            .filter({ hasText: title })
            .getByTestId('svg-sandbox')
            .locator('svg circle'),
        ).toHaveCount(1);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('content that is not an <svg> element is rejected and no widget is created', async ({
      page,
    }, testInfo) => {
      const title = `E2E svg invalid ${testInfo.testId}`;

      await page.goto('/');
      await pauseBeforeAction(page, testInfo);

      const drawer = await addSvgWidget(page, title, '# this is markdown, not svg');

      await expect(drawer).toBeVisible();
      await expect(
        drawer.getByText('SVG content must be a single <svg>…</svg> element.'),
      ).toBeVisible();
      expect(await findWidgetId(page, title)).toBeNull();
    });

    test("an svg's embedded <style> does not leak into the rest of the dashboard", async ({
      page,
    }, testInfo) => {
      const title = `E2E svg style ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await addSvgWidget(
          page,
          title,
          '<svg viewBox="0 0 10 10"><style>div, span, p, h2 { display: none !important; }</style><rect width="5" height="5"/></svg>',
        );

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        await expect(card.getByTestId('svg-sandbox').locator('svg rect')).toHaveCount(1);
        const box = await card.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThan(0);

        widgetId = await findWidgetId(page, title);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('a link and an <audio> player render, and nothing is fetched until play', async ({
      page,
    }, testInfo) => {
      const title = `E2E svg media ${testInfo.testId}`;
      const audioUrl = 'http://audio.e2e.invalid/daily-briefing.mp3';
      let widgetId: string | null = null;

      // The host never resolves; the point is that the browser must not even
      // try to reach it just because the widget rendered (preload="none").
      const audioRequests: string[] = [];
      await page.route(audioUrl, (route) => {
        audioRequests.push(route.request().url());
        return route.abort();
      });

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await addSvgWidget(
          page,
          title,
          '<svg viewBox="0 0 400 120">' +
            '<a href="https://example.com/briefing"><text x="20" y="30" fill="#ffffff">Open the briefing</text></a>' +
            `<audio src="${audioUrl}" x="20" y="50" width="360" height="40"></audio>` +
            '</svg>',
        );

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        const sandbox = card.getByTestId('svg-sandbox');

        const link = sandbox.locator('svg a');
        await expect(link).toHaveAttribute('href', 'https://example.com/briefing');
        await expect(link).toHaveAttribute('target', '_blank');
        await expect(link).toHaveAttribute('rel', 'noopener noreferrer');

        const audio = sandbox.locator('svg foreignObject audio');
        await expect(audio).toHaveCount(1);
        await expect(audio).toBeVisible();
        await expect(audio).toHaveAttribute('controls', '');
        await expect(audio).toHaveAttribute('preload', 'none');
        await expect(audio).toHaveJSProperty('paused', true);

        // Rendering alone must not have contacted the audio host.
        expect(audioRequests).toEqual([]);

        widgetId = await findWidgetId(page, title);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });

    test('an <audio> that asks to autoplay is neutralised', async ({ page }, testInfo) => {
      const title = `E2E svg autoplay ${testInfo.testId}`;
      let widgetId: string | null = null;

      try {
        await page.goto('/');
        await pauseBeforeAction(page, testInfo);

        await addSvgWidget(
          page,
          title,
          '<svg viewBox="0 0 400 120">' +
            '<audio src="http://audio.e2e.invalid/a.mp3" autoplay muted preload="auto" onplay="window.__pwned = true" width="360" height="40"></audio>' +
            '</svg>',
        );

        const card = page.getByTestId('widget-card').filter({ hasText: title });
        await expect(card).toBeVisible();
        const audio = card.getByTestId('svg-sandbox').locator('svg foreignObject audio');
        await expect(audio).toHaveCount(1);
        await expect(audio).not.toHaveAttribute('autoplay', /.*/);
        await expect(audio).not.toHaveAttribute('onplay', /.*/);
        await expect(audio).toHaveAttribute('preload', 'none');
        await expect(audio).toHaveJSProperty('paused', true);

        widgetId = await findWidgetId(page, title);
      } finally {
        if (widgetId) await deleteWidgetIfExists(page.request, widgetId);
      }
    });
  },
);
