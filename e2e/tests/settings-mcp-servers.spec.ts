import { test, expect, type Page } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 27,
  name: 'Settings MCP servers',
  description:
    'Verifies the MCP Servers settings panel: add, list, enable/disable toggle, edit, connection check, and remove',
  purpose:
    'Ensure users can fully manage MCP server configurations from Settings without a live backend or a real MCP server',
  tags: ['@functional', '@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Add a stdio MCP server via the Add server drawer',
      expectedOutcome: 'The new server appears in the list with its transport badge',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Toggle a server disabled',
      expectedOutcome: 'PATCH is sent with { enabled: false }',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Click Check on a server row',
      expectedOutcome: 'Status badge shows "Connected — N tools"',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open the Edit drawer and edit a server’s command',
      expectedOutcome:
        'The drawer auto-fetches and lists the server’s tools/resources; PATCH is sent with the updated command and the row reflects it',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Disable all tools on a server, then turn "New tools" back on',
      expectedOutcome:
        'The confirmation names how many tools change; PATCH tool-defaults is sent with { enabled: false, resetOverrides: true }; the row reads "0 of 3 tools enabled · New tools off"; the Tool Access table lists those tools as disabled',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Type / in chat when a server offers prompts',
      expectedOutcome: 'The prompt is listed with its arguments and can be picked',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Remove a server',
      expectedOutcome: 'Confirmation dialog appears; accepting removes the row',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Add an HTTP server with a bearer token, then reopen it',
      expectedOutcome:
        'The token is sent with the Bearer prefix, the new tools show without a reload, and the Authorization row survives reopening',
      test: () => {},
    },
  ],
};

interface StubServer {
  name: string;
  bearerHeaders?: string[];
  config: Record<string, unknown>;
  toolDefault?: { enabled: boolean };
}

// Just enough of GET /api/v1/tool-settings for the MCP panel and the Tool
// Access table; every other field the real endpoint returns is irrelevant here.
interface StubTool {
  toolId: string;
  name: string;
  mcpServer: string;
  enabled: boolean;
}

function toToolSetting(t: StubTool) {
  return {
    toolId: t.toolId,
    name: t.name,
    description: `The ${t.name} tool`,
    category: 'mcp',
    alwaysOn: false,
    mcpServer: t.mcpServer,
    lastSeenAt: null,
    lastStatus: 'connected',
    enabled: t.enabled,
    defaultInclude: { chat: false, subAgent: false, autonomous: true },
    instructions: '',
    cacheable: false,
    cacheTtlMs: null,
  };
}

const CAPABILITIES = {
  tools: [
    { name: 'alpha', description: 'The alpha tool' },
    { name: 'beta', description: 'The beta tool' },
  ],
  resources: [{ uri: 'file:///readme.md', name: 'readme' }],
  resourceTemplates: [],
  prompts: [{ name: 'review', arguments: [{ name: 'pr', required: true }] }],
};

// No real MCP server exists in CI, so every /api/v1/mcp-servers request is
// mocked (not just the connection-test endpoints) — this keeps the test
// deterministic and self-contained rather than depending on the shared
// backend process's filesystem state across parallel workers.
async function mockMcpServersApi(
  page: Page,
  initial: StubServer[] = [],
  initialTools: StubTool[] = [],
) {
  let servers: StubServer[] = initial;
  let tools: StubTool[] = initialTools;

  // Only the MCP panel's and the Tool Access table's reads are stubbed; they
  // list MCP tools only, which is all these tests look at.
  await page.route('**/api/v1/tool-settings', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json: tools.map(toToolSetting) });
  });

  const BASE = '/api/v1/mcp-servers';

  await page.route('**/api/v1/mcp-servers**', async (route) => {
    const req = route.request();
    const pathname = new URL(req.url()).pathname;
    const method = req.method();

    if (pathname === BASE && method === 'GET') {
      return route.fulfill({ json: servers });
    }
    if (pathname === BASE && method === 'POST') {
      const body = req.postDataJSON() as { name: string; config: Record<string, unknown> };
      const headers = (body.config['headers'] ?? {}) as Record<string, string>;
      const bearerHeaders = Object.keys(headers).filter((k) => headers[k]!.startsWith('Bearer '));
      const masked = Object.fromEntries(Object.keys(headers).map((k) => [k, '****']));
      const config = body.config['headers'] ? { ...body.config, headers: masked } : body.config;
      servers = [...servers, { name: body.name, config, bearerHeaders }];
      // The real API fetches the new server's tools before it responds.
      tools = [
        ...tools,
        { toolId: `${body.name}:alpha`, name: 'alpha', mcpServer: body.name, enabled: true },
      ];
      return route.fulfill({ status: 201, json: { name: body.name, config: body.config } });
    }
    if (pathname === `${BASE}/test` && method === 'POST') {
      return route.fulfill({ json: { ok: true, ...CAPABILITIES } });
    }

    const nameTestMatch = pathname.match(new RegExp(`^${BASE}/([^/]+)/test$`));
    if (nameTestMatch && method === 'POST') {
      return route.fulfill({ json: { ok: true, ...CAPABILITIES } });
    }

    const defaultsMatch = pathname.match(new RegExp(`^${BASE}/([^/]+)/tool-defaults$`));
    if (defaultsMatch && method === 'PATCH') {
      const name = decodeURIComponent(defaultsMatch[1]!);
      const body = req.postDataJSON() as { enabled: boolean; resetOverrides?: boolean };
      servers = servers.map((s) =>
        s.name === name ? { ...s, toolDefault: { enabled: body.enabled } } : s,
      );
      if (body.resetOverrides) {
        tools = tools.map((t) => (t.mcpServer === name ? { ...t, enabled: body.enabled } : t));
      }
      return route.fulfill({ json: { enabled: body.enabled, resetCount: 0 } });
    }

    const nameMatch = pathname.match(new RegExp(`^${BASE}/([^/]+)$`));
    if (nameMatch && method === 'PATCH') {
      const name = nameMatch[1];
      const patch = req.postDataJSON() as Record<string, unknown>;
      servers = servers.map((s) =>
        s.name === name ? { ...s, config: { ...s.config, ...patch } } : s,
      );
      return route.fulfill({ json: servers.find((s) => s.name === name) });
    }
    if (nameMatch && method === 'DELETE') {
      servers = servers.filter((s) => s.name !== nameMatch[1]);
      return route.fulfill({ status: 204, body: '' });
    }

    await route.fallback();
  });
}

test.describe('Settings MCP servers', { annotation: suiteAnnotations(suite) }, () => {
  test('Add server: appears in the list with its transport badge @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(page);
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    // The drawer's own children stay mounted (opacity-0, not display:none)
    // even while closed, for the open/close slide transition — so the
    // trigger and the form's identically-labeled "Add server" submit
    // button both exist in the DOM at once. Disambiguate by `type`
    // (trigger is type="button", submit is type="submit") rather than by
    // scoping to `dialog[open]`, which only helps once the dialog is open.
    await page.locator('button[type="button"]', { hasText: 'Add server' }).click();
    const addDialog = page.locator('dialog[open]');
    await addDialog.getByLabel('Name').fill('weather');
    await addDialog.getByLabel('Command').fill('node');
    await addDialog.locator('button[type="submit"]', { hasText: 'Add server' }).click();

    // Precise attribute selectors, not getByText: the success toast ('MCP
    // server "weather" added') also contains the name, and the new row's
    // own (still-mounted-but-closed) Edit modal and the Add modal's Select
    // both also display "stdio" as their default transport value.
    await expect(page.locator('[data-slot="mcp-server-row-name"]')).toHaveText('weather');
    await expect(page.locator('[data-slot="mcp-server-row-transport"]')).toHaveText('stdio');
  });

  test('Toggle enabled sends a PATCH with the new value @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(page, [
      { name: 'weather', config: { command: 'node', args: [], enabled: true } },
    ]);
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    const [patchRequest] = await Promise.all([
      page.waitForRequest(
        (req) => req.url().includes('/api/v1/mcp-servers/weather') && req.method() === 'PATCH',
      ),
      page.getByLabel('Enable weather').click(),
    ]);
    expect(patchRequest.postDataJSON()).toEqual({ enabled: false });
  });

  test('Check shows the returned tool count @user-workflow', async ({ page }, testInfo) => {
    await mockMcpServersApi(page, [
      { name: 'weather', config: { command: 'node', args: [], enabled: true } },
    ]);
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    await page.getByRole('button', { name: 'Check' }).click();
    await expect(page.getByText('Connected — 2 tools')).toBeVisible();
  });

  test('Disable all resets every tool of the server and turns new tools off @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(
      page,
      [{ name: 'weather', config: { command: 'node', args: [], enabled: true } }],
      ['forecast', 'alerts', 'radar'].map((name, i) => ({
        toolId: `weather:${name}`,
        name,
        mcpServer: 'weather',
        // One tool already off, to show the confirmation counts what changes.
        enabled: i !== 2,
      })),
    );
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    const summary = page.getByTestId('mcp-server-tool-summary');
    await expect(summary).toHaveText('2 of 3 tools enabled');

    let confirmMessage = '';
    page.once('dialog', (dialog) => {
      confirmMessage = dialog.message();
      void dialog.accept();
    });
    const [patchRequest] = await Promise.all([
      page.waitForRequest(
        (req) =>
          req.url().includes('/api/v1/mcp-servers/weather/tool-defaults') &&
          req.method() === 'PATCH',
      ),
      page.getByTestId('mcp-disable-all').click(),
    ]);
    expect(confirmMessage).toContain('Disable 2 tools on "weather"');
    expect(patchRequest.postDataJSON()).toEqual({ enabled: false, resetOverrides: true });

    await expect(summary).toHaveText('0 of 3 tools enabled · New tools off');
    await expect(page.getByTestId('mcp-new-tools-switch')).not.toBeChecked();

    // Turning the standing default back on is a separate, confirmation-free request that
    // leaves every tool's own setting alone.
    const [switchRequest] = await Promise.all([
      page.waitForRequest(
        (req) =>
          req.url().includes('/api/v1/mcp-servers/weather/tool-defaults') &&
          req.method() === 'PATCH',
      ),
      page.getByTestId('mcp-new-tools-switch').click(),
    ]);
    expect(switchRequest.postDataJSON()).toEqual({ enabled: true });
    await expect(summary).toHaveText('0 of 3 tools enabled');
  });

  test("Tool Access names the MCP server and lists a disabled-all server's tools as disabled @user-workflow", async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(
      page,
      [{ name: 'weather', config: { command: 'node', args: [], enabled: true } }],
      [{ toolId: 'weather:forecast', name: 'forecast', mcpServer: 'weather', enabled: false }],
    );
    await page.goto('/settings?section=tools');
    await pauseBeforeAction(page, testInfo);

    await page.getByTestId('tool-status-filter-disabled').click();
    const row = page.locator('[data-slot="tool-access-row"]', { hasText: 'forecast' });
    await expect(row.locator('[data-slot="tool-access-row-source"]')).toHaveText('MCP · weather');
  });

  test('Edit updates the server and Remove deletes it after confirmation @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(page, [
      { name: 'weather', config: { command: 'node', args: [], enabled: true } },
    ]);
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    await page.getByRole('button', { name: 'Edit' }).click();
    // Scoped to the open dialog: the Add-server drawer's own (now
    // uniquely-id'd but still simultaneously mounted) Command field would
    // otherwise make this an ambiguous match too.
    const editDialog = page.locator('dialog[open]');
    // Opening Edit renders a side Drawer (inset-y-0), not a centered Modal
    // (inset-0) — and auto-fetches this server's capabilities, listing its
    // tools/resources without a manual "Test connection" click.
    await expect(editDialog).toHaveClass(/inset-y-0/);
    await expect(editDialog.getByText('alpha', { exact: true })).toBeVisible();
    await expect(editDialog.getByText('readme', { exact: true })).toBeVisible();
    await expect(editDialog.getByText('review', { exact: true })).toBeVisible();
    await editDialog.getByLabel('Command').fill('python3');
    const [patchRequest] = await Promise.all([
      page.waitForRequest(
        (req) => req.url().includes('/api/v1/mcp-servers/weather') && req.method() === 'PATCH',
      ),
      page.getByRole('button', { name: 'Save' }).click(),
    ]);
    expect((patchRequest.postDataJSON() as { command?: string }).command).toBe('python3');

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('No MCP servers configured')).toBeVisible();
  });

  test('Bearer token: sent with its prefix and kept on reopen @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockMcpServersApi(page);
    await page.goto('/settings?section=mcp-servers');
    await pauseBeforeAction(page, testInfo);

    await page.locator('button[type="button"]', { hasText: 'Add server' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Name').fill('search');
    await dialog.getByLabel('Transport').click();
    await page.getByRole('option', { name: 'http' }).click();
    await dialog.getByLabel('URL').fill('https://example.com/mcp');
    await dialog.getByRole('button', { name: 'Add Authorization' }).click();
    await dialog.getByLabel('Bearer token').fill('abc123');

    const [postRequest] = await Promise.all([
      page.waitForRequest(
        (req) => req.url().endsWith('/api/v1/mcp-servers') && req.method() === 'POST',
      ),
      dialog.locator('button[type="submit"]', { hasText: 'Add server' }).click(),
    ]);
    expect(postRequest.postDataJSON().config.headers).toEqual({ Authorization: 'Bearer abc123' });
    await expect(page.getByTestId('mcp-server-tool-summary')).toHaveText('1 of 1 tool enabled');

    await page.getByRole('button', { name: 'Edit' }).click();
    const edit = page.locator('dialog[open]');
    await expect(edit.getByLabel('Bearer token')).toHaveValue('****');
    await expect(edit.getByRole('button', { name: 'Add Authorization' })).toBeDisabled();
  });

  test('MCP prompts are offered in the chat slash menu @user-workflow', async ({
    page,
  }, testInfo) => {
    await page.route('**/api/v1/mcp-prompts**', (route) =>
      route.fulfill({
        json: {
          prompts: [
            {
              name: 'code-host:review',
              slashCommand: '/code-host:review',
              description: 'Review a pull request',
              arguments: [{ name: 'pr', required: true }],
            },
          ],
        },
      }),
    );
    await page.goto('/');
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'New conversation' }).first().click();

    const input = page.getByRole('textbox', { name: 'Message...' });
    await input.fill('/code');
    const item = page.locator('[data-slot="chat-input-slash-menu-item"]', {
      hasText: '/code-host:review',
    });
    await expect(item).toContainText('pr*');
    await item.click();
    await expect(input).toHaveValue('/code-host:review ');
  });
});
