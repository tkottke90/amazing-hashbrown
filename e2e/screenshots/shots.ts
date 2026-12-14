import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  APPROVAL_CHAT_ID,
  APPROVAL_CHAT_MESSAGES,
  FIRST_CHAT_ID,
  FIRST_CHAT_MESSAGES,
  mockThreadTools,
  mockThreadWithMessages,
  WAKEUP_CHAT_ID,
  wakeupChatMessages,
} from './fixtures/chat.js';
import {
  mockApiKeys,
  mockMcpServers,
  mockModelProviders,
  mockModelSettings,
} from './fixtures/settings.js';
import { mockSkillsList } from './fixtures/skills.js';
import { mockWikiDocument, mockWikiGraph, ROUTER_PAGE_ROUTE } from './fixtures/wiki.js';
import { seedDashboard, seedInboxTasks, seedQueuedTask, seedWorkspaceWithTasks } from './seed.js';
import { mockProviderActivity, mockThreadsList } from './fixtures/activity.js';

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
    id: 'wiki-upload-dialog',
    alt: 'The Upload Wiki dialog with a drop area for an archive, a Wiki ID field and instructions for making a tar.gz',
    caption:
      'The Upload Wiki dialog. It shows how to make the archive and which formats it accepts.',
    setup: async ({ page }) => {
      await mockWikiGraph(page);
      return '/wiki';
    },
    ready: async (page) => {
      // The page reloads for each theme, so the dialog is opened here, after every load.
      await page.getByTitle('Upload Wiki').click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByText('Drop archive here or click to browse')).toBeVisible();
      await expect(dialog).toHaveCSS('opacity', '1');
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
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
    id: 'workspace-create',
    viewport: { width: 1280, height: 1000 },
    alt: 'The New workspace drawer with name, location, directory name, goal, wiki binding, git and dependency fields',
    caption: 'The New workspace drawer. A workspace needs only a name and a directory name.',
    setup: async ({ request }) => {
      await seedWorkspaceWithTasks(request);
      return '/workspaces';
    },
    ready: async (page) => {
      await page.getByRole('button', { name: 'New workspace' }).first().click();
      const drawer = page.getByRole('dialog');
      await expect(drawer.getByText('Wiki binding')).toBeVisible();
      await expect(drawer).toHaveCSS('opacity', '1');
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'workspace-overview',
    viewport: { width: 1280, height: 800 },
    alt: 'The Overview tab of a workspace, next to the Tasks, Files and Chat tabs',
    caption: 'A workspace has four tabs: Overview, Tasks, Files and Chat.',
    setup: async ({ request }) => {
      const workspaceId = await seedWorkspaceWithTasks(request);
      return `/workspaces/${workspaceId}#overview`;
    },
    ready: async (page) => {
      await expect(page.getByRole('button', { name: /files/i }).first()).toBeVisible();
    },
  },
  {
    id: 'workspace-task-drawer',
    viewport: { width: 1280, height: 1000 },
    alt: 'The task drawer open on a task, with title, description, outcome, plan and assignment fields',
    caption: 'Click a card to open the task drawer.',
    setup: async ({ request }) => {
      const workspaceId = await seedWorkspaceWithTasks(request);
      return `/workspaces/${workspaceId}#tasks`;
    },
    ready: async (page) => {
      await page.locator('[data-testid="task-card"]').nth(1).click();
      await expect(page.getByPlaceholder('A clear definition of done').first()).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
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
    id: 'dashboard-widget-drawer',
    viewport: { width: 1280, height: 900 },
    alt: 'The Add widget drawer open on a Big Number widget with value and unit fields',
    caption: 'The Add widget drawer. The fields below Type depend on the widget type.',
    setup: async ({ request }) => {
      await seedDashboard(request);
      return '/';
    },
    ready: async (page) => {
      await page.getByTestId('dashboard-add-widget').click();
      const drawer = page.getByRole('dialog');
      await drawer.getByTestId('widget-type-picker').click();
      await page.getByTestId('widget-type-option-big-number').click();
      await expect(drawer.getByLabel('Unit')).toBeVisible();
      await expect(drawer).toHaveCSS('opacity', '1');
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'dashboard-system-widget',
    viewport: { width: 1280, height: 900 },
    alt: 'The Add widget drawer with the System type, a metric picker and a live preview',
    caption: 'A System widget: pick a metric and see its live preview.',
    setup: async ({ request }) => {
      await seedDashboard(request);
      await seedWorkspaceWithTasks(request);
      return '/';
    },
    ready: async (page) => {
      await page.getByTestId('dashboard-add-widget').click();
      const drawer = page.getByRole('dialog');
      await drawer.getByTestId('widget-type-picker').click();
      await page.getByTestId('widget-type-option-system').click();
      await drawer.getByLabel('Metric').click();
      await page.getByRole('option', { name: 'Workspace Count' }).click();
      await expect(drawer.getByText('Loading preview…')).toBeHidden();
      await expect(drawer).toHaveCSS('opacity', '1');
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'dashboard-edit-mode',
    viewport: { width: 1280, height: 1100 },
    alt: 'The dashboard in edit mode, with a drag handle on each widget and the empty grid cells outlined',
    caption: 'Edit mode shows drag handles and the grid cells.',
    setup: async ({ request }) => {
      await seedDashboard(request);
      return '/';
    },
    ready: async (page) => {
      await page.getByTestId('dashboard-edit-mode-toggle').click();
      await expect(page.getByTestId('widget-drag-handle').first()).toBeVisible();
      await expect(page.getByRole('button', { name: 'Done editing' })).toBeVisible();
    },
  },
  {
    id: 'dashboard-settings',
    viewport: { width: 1280, height: 800 },
    alt: 'The Dashboard settings drawer with name, description, density and folder fields',
    caption: 'Dashboard settings: name, description, density and the read-only folder.',
    setup: async ({ request }) => {
      await seedDashboard(request);
      return '/';
    },
    ready: async (page) => {
      await page.getByTestId('dashboard-settings-trigger').click();
      const drawer = page.getByRole('dialog');
      await expect(drawer.getByTestId('dashboard-settings-path')).toBeVisible();
      await expect(drawer).toHaveCSS('opacity', '1');
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'threads-list',
    viewport: { width: 1280, height: 700 },
    alt: 'The Threads page listing chat, workspace, task-run and wiki threads, one of them archived',
    caption: 'The Threads page. Each row is one stored thread.',
    setup: async ({ page }) => {
      await mockThreadsList(page);
      return '/threads';
    },
    ready: async (page) => {
      await expect(page.getByText('Why is the NAS fan loud?').first()).toBeVisible();
      await expect(page.getByText('Old backup schedule question')).toBeVisible();
    },
  },
  {
    id: 'inbox',
    viewport: { width: 1280, height: 700 },
    alt: 'The Inbox page with tasks grouped under Due soon and No due date',
    caption: 'The Inbox: tasks without a workspace, grouped by whether they have a due date.',
    setup: async ({ request }) => {
      await seedInboxTasks(request);
      return '/inbox';
    },
    ready: async (page) => {
      await expect(
        page.getByTestId('inbox-task-row').filter({ hasText: 'Renew the domain name' }),
      ).toBeVisible();
      await expect(
        page.getByTestId('inbox-task-row').filter({ hasText: 'Look into a quieter fan' }),
      ).toBeVisible();
    },
  },
  {
    id: 'monitoring',
    viewport: { width: 1280, height: 900 },
    alt: 'The Monitoring page with a task queue table and provider activity bars',
    caption: 'Monitoring: the task queue above, provider activity below.',
    setup: async ({ page, request }) => {
      const workspaceId = await seedWorkspaceWithTasks(request);
      await seedQueuedTask(request, workspaceId);
      await mockProviderActivity(page);
      return '/monitoring';
    },
    ready: async (page) => {
      await expect(page.getByTestId('monitoring-queue-row').first()).toBeVisible();
      await expect(page.getByTestId('provider-bar').first()).toBeVisible();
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
  {
    id: 'settings-embeddings',
    viewport: { width: 1280, height: 600 },
    alt: 'The Embeddings settings page with embeddings enabled, using Ollama and the nomic-embed-text model',
    caption:
      'Settings → Embeddings. The type, endpoint and model for search by meaning. Test connection checks them before you save.',
    setup: async ({ page }) => {
      // The model list loads from the embedding endpoint, which does not exist in the throwaway run.
      await page.route('**/api/v1/providers/models', (route) =>
        route.fulfill({ json: { ok: true, data: { models: ['nomic-embed-text'] } } }),
      );
      return '/settings?section=embeddings';
    },
    ready: async (page) => {
      await expect(page.getByLabel('Enable embeddings')).toBeVisible();
      await expect(page.getByLabel('Base URL')).toBeVisible();
    },
  },
  {
    id: 'settings-agent-behavior',
    viewport: { width: 1280, height: 1000 },
    alt: 'The Agent behavior settings page with cards for background processing, conversation history, task board, observability and sub-agents',
    caption:
      'Settings → Agent behavior. The Sub-Agents card at the bottom manages roles and saves on its own.',
    setup: async () => '/settings?section=agent-behavior',
    ready: async (page) => {
      await expect(page.getByText('Sub-Agents', { exact: true }).first()).toBeVisible();
      await expect(page.getByLabel('Enable tracing')).toBeVisible();
    },
  },
  {
    id: 'settings-tools',
    alt: 'The Tools settings page listing the tools the agent can use, with a search box and a status filter',
    caption:
      'Settings → Tools. Select a row to open that tool’s drawer. MCP tools show an MCP source.',
    setup: async () => '/settings?section=tools',
    ready: async (page) => {
      await expect(page.getByLabel('Search tools')).toBeVisible();
      await expect(page.locator('[data-slot="tool-access-row"]').first()).toBeVisible();
    },
  },
  {
    id: 'settings-model-settings',
    viewport: { width: 1280, height: 600 },
    alt: 'The Model settings page listing a model entry for Ollama and one for Anthropic',
    caption: 'Settings → Model settings. Each entry overrides pricing or sampling for one model.',
    setup: async ({ page }) => {
      await mockModelSettings(page);
      return '/settings?section=model-settings';
    },
    ready: async (page) => {
      await expect(page.getByRole('button', { name: 'Add model' })).toBeEnabled();
      await expect(page.getByText('claude-sonnet-4-6').first()).toBeVisible();
    },
  },
  {
    id: 'settings-mcp-servers',
    viewport: { width: 1280, height: 600 },
    alt: 'The MCP Servers settings page with a local stdio server and a remote HTTP server',
    caption:
      'Settings → MCP Servers. Each row has an Enable switch, tool controls, Edit and Remove.',
    setup: async ({ page }) => {
      await mockMcpServers(page);
      return '/settings?section=mcp-servers';
    },
    ready: async (page) => {
      await expect(page.getByText('notes-files')).toBeVisible();
      await expect(page.getByText('docs-search')).toBeVisible();
    },
  },
  {
    id: 'settings-notifications',
    viewport: { width: 1280, height: 600 },
    alt: 'The Notifications settings page with the task webhook URL and two named API keys',
    caption: 'Settings → Notifications. The webhook URL and the keys allowed to use it.',
    setup: async ({ page }) => {
      await mockApiKeys(page);
      return '/settings?section=notifications';
    },
    ready: async (page) => {
      await expect(page.getByText('backup-script')).toBeVisible();
      await expect(page.getByTestId('webhook-url')).toBeVisible();
    },
  },
  {
    id: 'chat-composer-menu',
    alt: 'The Add to message menu open on the Provider list, with a Favorites section at the top',
    caption:
      'The Add to message menu. Provider lists favorites first, then every provider’s models.',
    setup: async ({ page }) => {
      await mockModelProviders(page);
      await mockThreadWithMessages(page, FIRST_CHAT_ID, 'My router', FIRST_CHAT_MESSAGES);
      return `/chat/${FIRST_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByText('Want me to add the new firewall rules')).toBeVisible();
      await page.getByRole('button', { name: 'Add to message' }).click();
      await page.getByRole('menuitem', { name: 'Provider' }).click();
      await expect(page.getByText('Favorites', { exact: true })).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'chat-slash-menu',
    alt: 'The chat message box with a slash typed, showing a menu of skills',
    caption: 'Typing a slash lists the skills you can run.',
    setup: async ({ page }) => {
      await mockSkillsList(page);
      await mockThreadWithMessages(page, FIRST_CHAT_ID, 'My router', FIRST_CHAT_MESSAGES);
      return `/chat/${FIRST_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByText('Want me to add the new firewall rules')).toBeVisible();
      await page.getByPlaceholder('Message...').fill('/');
      await expect(page.locator('[data-slot="chat-input-slash-menu-item"]').first()).toBeVisible();
    },
  },
  {
    id: 'chat-thread-tools',
    alt: 'The Edit Tools drawer listing built-in tools, the tools assigned to this chat and the tools available to add',
    caption:
      'The Edit Tools drawer. Built-in tools are fixed; assign others to this chat from Available.',
    setup: async ({ page }) => {
      await mockThreadWithMessages(page, FIRST_CHAT_ID, 'My router', FIRST_CHAT_MESSAGES);
      await mockThreadTools(page, FIRST_CHAT_ID);
      return `/chat/${FIRST_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByText('Want me to add the new firewall rules')).toBeVisible();
      await page.getByRole('button', { name: 'Add to message' }).click();
      await page.getByRole('menuitem', { name: 'Edit tools' }).click();
      await expect(page.getByText('No tools assigned yet')).toBeHidden();
      await expect(page.getByRole('heading', { name: 'Available' })).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'chat-thread-menu',
    alt: 'A thread’s options menu in the sidebar with Rename, Regenerate title, Copy thread ID, Generate thread report, Archive and Delete',
    caption: 'The options menu on a thread in the sidebar.',
    setup: async ({ page }) => {
      await mockThreadWithMessages(page, FIRST_CHAT_ID, 'My router', FIRST_CHAT_MESSAGES);
      return `/chat/${FIRST_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByText('Want me to add the new firewall rules')).toBeVisible();
      const row = page.locator('[data-slot="thread-row"]').first();
      await row.hover();
      await page.getByRole('button', { name: 'Options for My router' }).click();
      await expect(page.getByRole('menuitem', { name: 'Archive' })).toBeVisible();
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)));
    },
  },
  {
    id: 'chat-wakeup-card',
    alt: 'A chat with a pending Wake-up card showing what the agent will check, with Trigger now and Cancel buttons',
    caption:
      'A pending wake-up. The agent continues the chat when it fires, or sooner if you select Trigger now.',
    setup: async ({ page }) => {
      await mockThreadWithMessages(
        page,
        WAKEUP_CHAT_ID,
        'Rebuild search index',
        wakeupChatMessages(),
      );
      return `/chat/${WAKEUP_CHAT_ID}`;
    },
    ready: async (page) => {
      await expect(page.getByTestId('wakeup-card')).toBeVisible();
    },
  },
];
