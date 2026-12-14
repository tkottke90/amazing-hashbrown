import type { Page, Route } from '@playwright/test';

// Mocked data for the Threads and Monitoring screens. Shapes follow ui/src/hooks/use-thread.ts
// (ThreadSummary) and lib/llm-common-types/src/chat/broadcast-events.ts (ProviderActivitySnapshot).

const NOW = Date.now();
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();

function thread(
  id: string,
  title: string,
  type: 'chat' | 'wiki' | 'workspace-chat' | 'task',
  hoursAgo: number,
  archived = false,
) {
  return {
    id,
    title,
    type,
    createdAt: ago(hoursAgo + 1),
    updatedAt: ago(hoursAgo),
    archivedAt: archived ? ago(hoursAgo) : null,
    forkedFromThreadId: null,
    forkedFromSeq: null,
    afterAgentState: { status: 'idle' },
    links: {
      self: `/api/v1/threads/${id}`,
      afterAgentStatus: `/api/v1/threads/${id}/after-agent-status`,
    },
    provider: 'local',
    model: 'llama3',
  };
}

export async function mockThreadsList(page: Page): Promise<void> {
  const threads = [
    thread('t1', 'Why is the NAS fan loud?', 'chat', 1),
    thread('t2', 'Homelab Ops', 'workspace-chat', 3),
    thread('t3', 'Run 1: Review UPS battery runtime', 'task', 5),
    thread('t4', 'Network layout notes', 'wiki', 26),
    thread('t5', 'Plan the garden irrigation', 'chat', 52),
    thread('t6', 'Old backup schedule question', 'chat', 200, true),
  ];
  await page.route('**/api/v1/threads?type=all', (route: Route) =>
    route.fulfill({ json: threads }),
  );
}

// Two providers: "local" has one of two slots busy, "anthropic" is idle.
export async function mockProviderActivity(page: Page): Promise<void> {
  await page.route('**/api/v1/provider-activity', (route: Route) =>
    route.fulfill({
      json: [
        {
          provider: 'local',
          maxConcurrency: 2,
          active: [{ threadId: 'a1', kind: 'chat', label: 'Chat: Why is the NAS fan loud?' }],
          waiting: [],
        },
        { provider: 'anthropic', maxConcurrency: 4, active: [], waiting: [] },
      ],
    }),
  );
  await page.route('**/api/v1/providers', (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: {
        providers: [
          {
            name: 'local',
            type: 'ollama',
            defaultModel: 'llama3',
            maxConcurrency: 2,
            models: [{ id: 'llama3' }],
          },
          {
            name: 'anthropic',
            type: 'anthropic',
            defaultModel: 'claude-sonnet-4-6',
            maxConcurrency: 4,
            models: [{ id: 'claude-sonnet-4-6' }],
          },
        ],
        defaultProvider: 'local',
        favoriteModels: [],
      },
    });
  });
}
