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
