import type { Page, Route } from '@playwright/test';

// Mocked Model providers settings for the docs screenshots, following the request/response shapes
// in e2e/tests/settings-favorite-models.spec.ts. The demo story is the home-lab owner: a local
// Ollama and one hosted provider. The hosted provider's key shows as the UI's masked form, never a
// real value. The Default provider card's context budget comes from the (throwaway) real API.

const PROVIDERS = [
  {
    name: 'local',
    type: 'ollama',
    baseUrl: 'http://localhost:11434',
    defaultModel: 'llama3',
  },
  {
    name: 'anthropic',
    type: 'anthropic',
    apiKey: '****',
    defaultModel: 'claude-sonnet-4-6',
  },
];

const FAVORITES = [{ provider: 'local', model: 'llama3' }];

const LIVE_PROVIDERS = [
  { name: 'local', type: 'ollama', defaultModel: 'llama3', models: [{ id: 'llama3' }] },
  {
    name: 'anthropic',
    type: 'anthropic',
    defaultModel: 'claude-sonnet-4-6',
    models: [{ id: 'claude-sonnet-4-6' }],
  },
];

export async function mockModelProviders(page: Page): Promise<void> {
  await page.route('**/api/v1/settings/model-providers', (route: Route) =>
    route.fulfill({
      json: {
        ok: true,
        data: { providers: PROVIDERS, defaultProvider: 'local', favoriteModels: FAVORITES },
      },
    }),
  );

  // Each provider's form pre-loads its model list; the Add provider dialog does not need one.
  await page.route('**/api/v1/providers/models', (route: Route) =>
    route.fulfill({ json: { ok: true, data: { models: ['llama3'] } } }),
  );

  await page.route('**/api/v1/providers', (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: { providers: LIVE_PROVIDERS, defaultProvider: 'local', favoriteModels: FAVORITES },
    });
  });
}

// Mocked Model settings: two per-model entries on the demo providers. The providers themselves come
// from mockModelProviders, so the Add model button is enabled.
export async function mockModelSettings(page: Page): Promise<void> {
  await mockModelProviders(page);
  await page.route('**/api/v1/settings/model-settings', (route: Route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          models: [
            {
              provider: 'local',
              providerType: 'ollama',
              modelId: 'llama3',
              temperature: 0.2,
              numCtx: 16384,
            },
            {
              provider: 'anthropic',
              providerType: 'anthropic',
              modelId: 'claude-sonnet-4-6',
              inputPricePerM: 3,
              outputPricePerM: 15,
            },
          ],
          legacyCosts: [],
        },
      },
    }),
  );
}

// Mocked MCP servers: one local stdio server and one remote HTTP server, both connected. The
// remote server's header is the placeholder a real one would be replaced with, never a key.
export async function mockMcpServers(page: Page): Promise<void> {
  // The rows count each server's enabled tools from the tool list, so it gets the demo servers'
  // tools too: three on notes-files (one switched off), one on docs-search.
  const demoTool = (server: string, name: string, enabled: boolean) => ({
    toolId: `${server}:${name}`,
    name,
    description: `The ${name.replace(/_/g, ' ')} tool.`,
    category: 'mcp',
    alwaysOn: false,
    mcpServer: server,
    lastSeenAt: '2026-12-10T09:00:00.000Z',
    lastStatus: 'connected',
    enabled,
    defaultInclude: { chat: false, subAgent: false, autonomous: true },
    instructions: '',
    cacheable: false,
    cacheTtlMs: null,
  });
  await page.route('**/api/v1/tool-settings', (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: [
        demoTool('notes-files', 'read_file', true),
        demoTool('notes-files', 'list_directory', true),
        demoTool('notes-files', 'write_file', false),
        demoTool('docs-search', 'search_docs', true),
      ],
    });
  });
  await page.route('**/api/v1/mcp-servers**', async (route: Route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'POST' && url.pathname.endsWith('/test')) {
      return route.fulfill({
        json: {
          ok: true,
          tools: [{ name: 'read_file', description: 'Read a file from the notes folder.' }],
          resources: [],
          resourceTemplates: [],
        },
      });
    }
    if (route.request().method() !== 'GET' || !/^\/api\/v1\/mcp-servers\/?$/.test(url.pathname)) {
      return route.fallback();
    }
    return route.fulfill({
      json: [
        {
          name: 'notes-files',
          config: {
            transport: 'stdio',
            enabled: true,
            command: 'npx',
            args: ['-y', '@modelcontextprotocol/server-filesystem', '/home/me/notes'],
          },
          toolDefault: { enabled: false },
        },
        {
          name: 'docs-search',
          config: { transport: 'http', enabled: true, url: 'https://example.com/mcp' },
          toolDefault: { enabled: true },
        },
      ],
    });
  });
}

// Mocked API keys: two named keys. The list never holds a key's value, only its name and dates.
export async function mockApiKeys(page: Page): Promise<void> {
  await page.route('**/api/v1/api-keys', (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: [
        {
          id: 'key-1',
          name: 'backup-script',
          createdAt: '2026-12-01T09:00:00.000Z',
          updatedAt: '2026-12-01T09:00:00.000Z',
        },
        {
          id: 'key-2',
          name: 'alert-forwarder',
          createdAt: '2026-12-08T18:30:00.000Z',
          updatedAt: '2026-12-08T18:30:00.000Z',
        },
      ],
    });
  });
}
