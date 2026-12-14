import { expect } from '@playwright/test';
import { TAGS, TestSuite, suiteRunner } from '@tkottke90/playwrite-test-runner';

// The public documentation site (docs-site/), served from the Playwright `docs-site` project's own
// static server with the checked-in fake releases fixture — no network, no API, no LLM.
// Fixture releases (docs-site/src/fixtures/releases.json): v1.13.0 is the first release with the
// clean image name, v1.12.0..v1.10.14 are older, v1.10.13 is cut by the 5-release limit, and
// v1.14.0-rc.1 is a prerelease that must never appear.
const DOC_PAGE = '/docs/get-started/why/';

export const DocsSite: TestSuite = {
  id: 110,
  name: 'Documentation Site',
  purpose:
    'People decide whether to try the app, and how to install it, from this site. A broken download command or a dead header link costs a user before they ever run it.',
  tag: [TAGS.Smoke],
  steps: [
    {
      tag: [TAGS.Smoke],
      action: 'Open the landing page, Downloads page and a Docs Page, and use the header links',
      expectedOutcome:
        'The same header (Home, Downloads, Documentation) is on all three pages and each link lands on the right page',
      test: async ({ page }) => {
        await page.goto('/');
        const header = page.getByRole('navigation', { name: 'Main' });
        await expect(header.getByRole('link', { name: 'Home' })).toBeVisible();

        await header.getByRole('link', { name: 'Downloads' }).click();
        await expect(page.getByRole('heading', { level: 1, name: 'Downloads' })).toBeVisible();
        await expect(header.getByRole('link', { name: 'Downloads' })).toHaveAttribute(
          'aria-current',
          'page',
        );

        await header.getByRole('link', { name: 'Documentation' }).click();
        await expect(page).toHaveURL(/\/docs\//);
        await expect(page.getByRole('article')).toBeVisible();

        await header.getByRole('link', { name: 'Home' }).click();
        await expect(page.getByRole('heading', { level: 1 })).toContainText('local models');
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open Downloads and copy the latest release command',
      expectedOutcome:
        'The latest release is featured with a docker load one-liner for its own tag, and Copy puts that exact command on the clipboard',
      test: async ({ page }) => {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto('/downloads/');

        const latest = page.getByRole('region', { name: /Latest: v1\.13\.0/ });
        await expect(latest).toBeVisible();
        const command = latest.locator('code').first();
        await expect(command).toContainText('/releases/download/v1.13.0/amazing-hashbrown.tar');
        await expect(command).toContainText('| docker load');
        // v1.13.0 already carries the clean image name, so no extra tag step.
        await expect(command).not.toContainText('docker tag');

        await latest.getByRole('button', { name: 'Copy' }).first().click();
        const copied = await page.evaluate(() => navigator.clipboard.readText());
        expect(copied).toBe((await command.textContent())?.trim());
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Look at the earlier releases on Downloads',
      expectedOutcome:
        'At most five releases are listed, a prerelease never is, older releases add a docker tag step, and a link goes to the rest on GitHub',
      test: async ({ page }) => {
        await page.goto('/downloads/');

        await expect(page.getByText('v1.14.0-rc.1')).toHaveCount(0);
        await expect(page.getByText('v1.10.13')).toHaveCount(0);
        const earlier = page.getByRole('region', { name: 'Earlier releases' });
        await expect(earlier.getByRole('listitem')).toHaveCount(4);

        const old = earlier.getByRole('listitem').filter({ hasText: 'v1.12.0' });
        await expect(old.locator('code')).toContainText(
          'docker tag docker.artifacts.tdkottke.com/amazing-hashbrown:v1.12.0 amazing-hashbrown:v1.12.0',
        );

        await expect(page.getByRole('link', { name: 'All releases on GitHub' })).toHaveAttribute(
          'href',
          'https://github.com/tkottke90/amazing-hashbrown/releases',
        );
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open a Docs Page and read its sub-header',
      expectedOutcome:
        'The page shows a last-updated date and the current version, and the aside highlights this page',
      test: async ({ page }) => {
        await page.goto(DOC_PAGE);

        await expect(
          page.getByRole('heading', { level: 1, name: 'Why this exists' }),
        ).toBeVisible();
        await expect(page.getByText(/^Last updated \d{4}-\d{2}-\d{2} · v1\.13\.0$/)).toBeVisible();

        const aside = page.getByRole('navigation', { name: 'Docs pages' });
        await expect(aside.getByRole('link', { name: 'Why this exists' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        await expect(page.getByRole('link', { name: /Install →/ })).toBeVisible();
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Use the "Use this page" menu on a Docs Page',
      expectedOutcome:
        "Copy as Markdown puts the raw page (without frontmatter) on the clipboard, and the Claude and ChatGPT links point at the page's .md URL",
      test: async ({ page }) => {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
        await page.goto(DOC_PAGE);

        await page.getByText('Use this page').click();
        await page.getByRole('button', { name: 'Copy as Markdown' }).click();
        await expect(page.getByRole('status')).toContainText('Copied');

        const copied = await page.evaluate(() => navigator.clipboard.readText());
        const raw = await (await page.request.get('/docs/get-started/why.md')).text();
        expect(copied).toBe(raw);
        expect(copied).not.toContain('updated: ');

        for (const [name, host] of [
          ['Open in Claude', 'https://claude.ai/new'],
          ['Open in ChatGPT', 'https://chatgpt.com/'],
        ] as const) {
          const href = (await page.getByRole('link', { name }).getAttribute('href')) ?? '';
          expect(href.startsWith(host)).toBe(true);
          expect(decodeURIComponent(href)).toContain('/docs/get-started/why.md');
        }
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open a Docs Page on a phone-sized screen',
      expectedOutcome: 'The aside is collapsed behind a "Documentation menu" and opens on tap',
      test: async ({ page }) => {
        await page.setViewportSize({ width: 375, height: 800 });
        await page.goto(DOC_PAGE);

        const docsNav = page.getByRole('navigation', { name: 'Docs pages' });
        await expect(docsNav).toHaveCount(0);
        await page.getByText('Documentation menu').click();
        await expect(docsNav).toBeVisible();
      },
    },
    {
      tag: [TAGS.Smoke],
      action:
        'Open a Docs Page with the operating system set to dark mode, then use the theme toggle',
      expectedOutcome:
        'The page starts dark, the toggle switches it to light, and the choice survives a reload',
      test: async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'dark' });
        await page.goto(DOC_PAGE);
        const html = page.locator('html');
        try {
          await expect(html).toHaveAttribute('data-theme', 'dark');

          await page.getByRole('button', { name: 'Switch to light theme' }).click();
          await expect(html).toHaveAttribute('data-theme', 'light');

          await page.reload();
          await expect(html).toHaveAttribute('data-theme', 'light');
          await expect(page.getByRole('button', { name: 'Switch to dark theme' })).toBeVisible();
        } finally {
          // The stored choice would otherwise leak into later steps that share this browser context.
          await page.evaluate(() => localStorage.removeItem('theme'));
        }
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Load a Docs Page and record every network request it makes',
      expectedOutcome:
        'Every request goes to the site itself: fonts, styles and scripts are self-hosted, nothing is fetched from a third party',
      test: async ({ page }) => {
        const requested: string[] = [];
        page.on('request', (request) => requested.push(request.url()));
        await page.goto(DOC_PAGE, { waitUntil: 'networkidle' });

        const origin = new URL(page.url()).origin;
        const foreign = requested.filter(
          (url) => !url.startsWith(origin) && !url.startsWith('data:'),
        );
        expect(foreign).toEqual([]);
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open a Docs Page that has a screenshot and switch the theme',
      expectedOutcome:
        'The figure shows its caption and a loaded image, and switching theme swaps in the dark screenshot',
      test: async ({ page }) => {
        await page.emulateMedia({ colorScheme: 'light' });
        await page.goto('/docs/get-started/first-chat/');

        const figure = page.getByRole('figure');
        await figure.scrollIntoViewIfNeeded();
        await expect(figure.getByText(/searched the wiki, then answered/)).toBeVisible();
        const loaded = (selector: string) =>
          figure.locator(selector).evaluate((img: HTMLImageElement) => img.naturalWidth > 0);
        await expect(figure.locator('.figure-light')).toBeVisible();
        await expect.poll(() => loaded('.figure-light')).toBe(true);
        await expect(figure.locator('.figure-dark')).toBeHidden();

        try {
          await page.getByRole('button', { name: 'Switch to dark theme' }).click();
          await expect(figure.locator('.figure-dark')).toBeVisible();
          await expect.poll(() => loaded('.figure-dark')).toBe(true);
          await expect(figure.locator('.figure-light')).toBeHidden();
        } finally {
          await page.evaluate(() => localStorage.removeItem('theme'));
        }
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open a deeply nested Docs Page and look at the sidebar and breadcrumbs',
      expectedOutcome:
        'The sidebar opens the branches that lead to the page and leaves the others collapsed, and the breadcrumbs list every parent down to the page',
      test: async ({ page }) => {
        // Steps share one page, and the phone-sized step above leaves the viewport narrow.
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.goto('/docs/settings/model-providers/add-an-ollama-provider/');

        const sidebar = page.getByRole('navigation', { name: 'Docs pages' }).last();
        await expect(sidebar.getByRole('link', { name: 'Add an Ollama provider' })).toHaveAttribute(
          'aria-current',
          'page',
        );
        // A sibling branch stays collapsed, so its pages are not visible.
        await expect(sidebar.getByRole('link', { name: 'Why this exists' })).toBeHidden();

        const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' });
        await expect(crumbs.getByRole('link', { name: 'Settings' })).toBeVisible();
        await expect(crumbs.getByRole('link', { name: 'Model providers' })).toBeVisible();
      },
    },
    {
      tag: [TAGS.Smoke],
      action:
        'Open a page with in-the-app and config.yaml variants, switch tab, then open another page',
      expectedOutcome:
        'The tab switches, and the same choice is applied to the next page with a tab group',
      test: async ({ page }) => {
        const first = '/docs/settings/model-providers/add-an-ollama-provider/';
        const second = '/docs/settings/model-providers/add-an-anthropic-provider/';
        try {
          await page.goto(first);
          await expect(page.getByRole('tab', { name: 'In the app' })).toHaveAttribute(
            'aria-selected',
            'true',
          );

          await page.getByRole('tab', { name: 'In config.yaml' }).click();
          await expect(page.getByRole('tab', { name: 'In config.yaml' })).toHaveAttribute(
            'aria-selected',
            'true',
          );
          await expect(page.getByRole('tabpanel')).toContainText('type: ollama');

          await page.goto(second);
          await expect(page.getByRole('tab', { name: 'In config.yaml' })).toHaveAttribute(
            'aria-selected',
            'true',
          );
        } finally {
          await page.evaluate(() => localStorage.removeItem('docs-tab'));
        }
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Fetch a tabbed Docs Page as served, before any JavaScript runs',
      expectedOutcome:
        'Both variants are in the HTML as headed sections, so a reader without JavaScript sees both',
      test: async ({ page }) => {
        const response = await page.request.get(
          '/docs/settings/model-providers/add-an-ollama-provider/',
        );
        expect(response.ok()).toBe(true);
        const html = await response.text();
        expect(html).toContain('<h4>In the app</h4>');
        expect(html).toContain('<h4>In config.yaml</h4>');
        expect(html).toContain('data-tab="In the app"');
        expect(html).toContain('data-tab="In config.yaml"');
      },
    },
    {
      tag: [TAGS.Smoke],
      action: 'Open a Docs Page by its old URL from before the restructure',
      expectedOutcome: 'The old URL lands on the page at its new location',
      test: async ({ page }) => {
        await page.goto('/docs/guides/configure-providers/');
        await page.waitForURL(/\/docs\/settings\/model-providers\/$/);
        await expect(
          page.getByRole('heading', { level: 1, name: 'Model providers' }),
        ).toBeVisible();
      },
    },
  ],
};

suiteRunner(DocsSite);
