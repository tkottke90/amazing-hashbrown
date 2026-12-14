import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  APPROVAL_CHAT_ID,
  APPROVAL_CHAT_MESSAGES,
  FIRST_CHAT_ID,
  FIRST_CHAT_MESSAGES,
  mockThreadWithMessages,
} from './fixtures/chat.js';
import { mockModelProviders } from './fixtures/settings.js';
import { mockSkillsList } from './fixtures/skills.js';
import { mockWikiDocument, mockWikiGraph, ROUTER_PAGE_ROUTE } from './fixtures/wiki.js';
import { seedDashboard, seedWorkspaceWithTasks } from './seed.js';

export interface Shot {
  /** File stem: written as `<id>-light.png` and `<id>-dark.png` in docs-site/content/img/docs. */
  id: string;
  /** What a Docs Page should use as alt text and caption (the page author may reword). */
  alt: string;
  caption: string;
  /** Mock or seed what this screen needs; returns the route to open. */
  setup: (ctx: { page: Page; request: APIRequestContext }) => Promise<string>;
  /** Override the default 1280x800 viewport for screens that need more room. */
  viewport?: { width: number; height: number };
  /** Resolve once the screen has finished loading, by waiting on something specific. */
  ready: (page: Page) => Promise<void>;
}

// Every screen uses one demo story (a home-lab owner), so the images agree with each other and with
// the examples in the docs text. To add a screenshot: add an entry here, run
// `npm run docs:screenshots`, commit the PNGs, then reference `<id>-light.png` from a Docs Page.
export const SHOTS: Shot[] = [
  {
    id: 'first-chat-reply',
    alt: 'A chat where the agent searches the wiki and answers with what it found',
    caption:
      'The agent searched the wiki, then answered. The tool call it made is shown above the reply.',
    setup: async ({ page }) => {
      await mockThreadWithMessages(page, FIRST_CHAT_ID, 'My router', FIRST_CHAT_MESSAGES);
      return `/chat/${FIRST_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByText('Want me to add the new firewall rules')).toBeVisible();
    },
  },
  {
    id: 'human-in-the-loop-approval',
    alt: 'A chat showing the agent asking for approval before it runs a shell command',
    caption:
      'Before running a shell command the agent stops and asks. Nothing runs until you approve.',
    setup: async ({ page }) => {
      await mockThreadWithMessages(
        page,
        APPROVAL_CHAT_ID,
        'Clean up backups',
        APPROVAL_CHAT_MESSAGES,
      );
      return `/chat/${APPROVAL_CHAT_ID}`;
    },
    ready: async (page) => {
      // The command appears in both a summary line and the full code block; wait on the block.
      await expect(page.getByTestId('code-block')).toContainText('rm backups/2026-09-*.tar.gz');
    },
  },
  {
    id: 'wiki-graph',
    alt: 'The wiki graph: pages as dots, connected by the links between them',
    caption: 'The LLM Wiki as a graph. Each dot is a page; lines are links between pages.',
    setup: async ({ page }) => {
      await mockWikiGraph(page);
      return '/wiki';
    },
    ready: async (page) => {
      // d3-force needs a moment to settle, then zoom to fit so the graph fills the canvas.
      await page.waitForTimeout(2500);
      await page.getByRole('button', { name: 'Recenter graph' }).click();
      await page.waitForTimeout(1000);
    },
  },
  {
    id: 'wiki-page',
    alt: 'A wiki page in the Document view: the Router page, with links to the VLANs, DNS and NAS pages',
    caption:
      'The same wiki as a document. The Router page links to three other pages, which are the three lines leaving its dot in the graph.',
    setup: async ({ page }) => {
      await mockWikiDocument(page);
      return ROUTER_PAGE_ROUTE;
    },
    ready: async (page) => {
      await expect(page.getByRole('link', { name: 'VLANs' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'NAS' })).toBeVisible();
    },
  },
  {
    id: 'workspaces-list',
    alt: 'The workspaces page listing three workspaces with their task counts',
    caption:
      'The Workspaces page. Each workspace is a folder the agent works in, with its own tasks.',
    setup: async ({ request }) => {
      await seedWorkspaceWithTasks(request);
      return '/workspaces';
    },
    ready: async (page) => {
      await expect(page.getByText('Homelab Ops').first()).toBeVisible();
    },
  },
  {
    id: 'workspace-task-board',
    alt: 'A workspace task board with one running task and three waiting in the backlog',
    caption:
      'A workspace’s task board. Tasks move across the lanes as the agent works through them.',
    setup: async ({ request }) => {
      const workspaceId = await seedWorkspaceWithTasks(request);
      return `/workspaces/${workspaceId}`;
    },
    ready: async (page) => {
      await page.getByRole('button', { name: /tasks/i }).click();
      await expect(page.locator('[data-column="backlog"]')).toBeVisible();
      await expect(page.locator('[data-testid="task-card"]').first()).toBeVisible();
    },
  },
  {
    id: 'dashboard',
    viewport: { width: 1280, height: 1100 },
    alt: 'The dashboard: a grid of widgets including a summary, a big number and two charts',
    caption: 'The Dashboard is a grid of widgets. The agent can create and update them for you.',
    setup: async ({ request }) => {
      await seedDashboard(request);
      return '/';
    },
    ready: async (page) => {
      await expect(page.getByText('Backups this month')).toBeVisible();
      await expect(page.getByText('Soil moisture')).toBeVisible();
    },
  },
  {
    id: 'skills-list',
    alt: 'The Skills settings page listing four skills with their slash commands',
    caption:
      'Skills in Settings. Each one is a slash command you can run, and can be switched off.',
    setup: async ({ page }) => {
      await mockSkillsList(page);
      return '/settings?section=skills';
    },
    ready: async (page) => {
      await expect(page.getByText('backup-check').first()).toBeVisible();
    },
  },
  {
    id: 'settings-model-providers',
    viewport: { width: 1280, height: 700 },
    alt: 'The Model providers settings page with an Ollama and an Anthropic provider, one favorite and the default provider',
    caption:
      'Settings → Model providers. Providers, favorites and the default provider are edited here and saved together.',
    setup: async ({ page }) => {
      await mockModelProviders(page);
      return '/settings?section=model-providers';
    },
    ready: async (page) => {
      await expect(page.locator('[data-slot="provider-row"]')).toHaveCount(2);
      await expect(page.locator('[data-slot="favorite-row"]')).toHaveCount(1);
    },
  },
  {
    id: 'settings-provider-add',
    alt: 'The Add provider dialog with the Ollama type selected and a name and base URL filled in',
    caption: 'The Add provider dialog. Choosing a different type changes which fields it asks for.',
    setup: async ({ page }) => {
      await mockModelProviders(page);
      return '/settings?section=model-providers';
    },
    ready: async (page) => {
      // The page reloads for each theme, so the dialog is opened here, after every load.
      await page.getByRole('button', { name: 'Add provider' }).first().click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await dialog.getByLabel('Name', { exact: true }).fill('office-ollama');
      await dialog.getByLabel('Base URL', { exact: true }).fill('http://localhost:11434');
      // The model list loads when the dialog opens, with an empty Base URL, and leaves an error
      // behind. Refresh it now that the URL is filled in.
      await dialog.getByRole('button', { name: 'Refresh model list' }).click();
      await expect(dialog.getByText('Base URL is required to list models.')).toBeHidden();
      // Wait out the dialog's fade-in, or the capture is semi-transparent.
      await expect(dialog).toHaveCSS('opacity', '1');
      await expect(dialog.getByRole('button', { name: 'Refresh model list' })).toBeEnabled();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
];
