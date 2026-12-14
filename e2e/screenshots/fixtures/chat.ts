import type { Page, Route } from '@playwright/test';

// Mocked chat history: a thread is loaded already-persisted, so no model or provider is involved.
// Shapes follow ui/src/types/thread-message.ts and the mocks in e2e/tests/create-skill.spec.ts.

function mockThread(id: string, title: string) {
  return {
    id,
    title,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:02:00.000Z',
    forkedFromThreadId: null,
    forkedFromSeq: null,
    afterAgentState: { status: 'idle' },
    links: {
      self: `/api/v1/threads/${id}`,
      afterAgentStatus: `/api/v1/threads/${id}/after-agent-status`,
    },
  };
}

/** Serves one thread (list + hydrate) with the given persisted messages. */
export async function mockThreadWithMessages(
  page: Page,
  id: string,
  title: string,
  messages: unknown[],
): Promise<void> {
  const thread = mockThread(id, title);
  await page.route('**/api/v1/threads**', async (route: Route) => {
    const url = new URL(route.request().url());
    const match = url.pathname.match(/^\/api\/v1\/threads(?:\/([^/]+))?$/);
    if (!match || route.request().method() !== 'GET') return route.fallback();
    if (!match[1]) return route.fulfill({ json: [thread] });
    if (match[1] === id) return route.fulfill({ json: { ...thread, messages } });
    return route.fallback();
  });
}

export const FIRST_CHAT_ID = 'demo-first-chat';
export const FIRST_CHAT_MESSAGES = [
  {
    id: 'm1',
    kind: 'user',
    seq: 1,
    content: 'What do you know about my router?',
    sentAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'm2',
    kind: 'tool_call',
    seq: 2,
    toolCallId: 'call-1',
    toolName: 'search_wiki',
    inputs: { query: 'router' },
    outputs: 'Found 1 page: entities/router.md (Router)',
    status: 'done',
  },
  {
    id: 'm3',
    kind: 'assistant',
    seq: 3,
    status: 'done',
    sentAt: '2026-12-01T10:00:08.000Z',
    content:
      'Your wiki has one page on it: **Router**. It is the gateway for the home network and runs the DHCP server. ' +
      'The page was last updated after you moved the lab to its own VLAN.\n\nWant me to add the new firewall rules to it?',
  },
];

export const APPROVAL_CHAT_ID = 'demo-approval-chat';
export const APPROVAL_CHAT_MESSAGES = [
  {
    id: 'a1',
    kind: 'user',
    seq: 1,
    content: 'Clean up the old backup archives in the backups folder.',
    sentAt: '2026-12-01T11:00:00.000Z',
  },
  {
    id: 'a2',
    kind: 'hitl_prompt',
    seq: 2,
    status: 'pending',
    promptId: 'prompt-approval-1',
    promptKind: 'shell_approval',
    question: 'The agent wants to run a shell command.',
    command: 'rm backups/2026-09-*.tar.gz',
    reason: 'Deletes the September backup archives you asked me to clean up.',
    approveLabel: 'Approve',
    rejectLabel: 'Reject',
  },
];

export const WAKEUP_CHAT_ID = 'demo-wakeup-chat';

/** A chat where the agent has set a timer to check on a long job; built fresh so it is always in the future. */
export function wakeupChatMessages(): unknown[] {
  return [
    {
      id: 'w1',
      kind: 'user',
      seq: 1,
      content: 'Rebuild the wiki search index and tell me when it is done.',
      sentAt: '2026-12-01T12:00:00.000Z',
    },
    {
      id: 'w2',
      kind: 'assistant',
      seq: 2,
      status: 'done',
      sentAt: '2026-12-01T12:00:06.000Z',
      content: 'The rebuild is running. It usually takes a few minutes, so I will check back.',
    },
    {
      id: 'w3',
      kind: 'wakeup',
      seq: 3,
      wakeupId: 'wakeup-1',
      note: 'Check whether the wiki search index rebuild has finished.',
      fireAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      state: 'pending',
    },
  ];
}

const tool = (
  toolId: string,
  name: string,
  description: string,
  extra: Record<string, unknown> = {},
) => ({
  toolId,
  name,
  description,
  category: 'built-in',
  alwaysOn: false,
  mcpServer: null,
  lastSeenAt: null,
  lastStatus: null,
  enabled: true,
  defaultInclude: { chat: false, subAgent: false, autonomous: false },
  instructions: '',
  selected: false,
  ...extra,
});

/** The Edit Tools drawer's data: two always-on tools, one assigned, two available. */
export async function mockThreadTools(page: Page, threadId: string): Promise<void> {
  await page.route(`**/api/v1/threads/${threadId}/tools`, (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({
      json: {
        customized: true,
        tools: [
          tool('ask_user', 'Ask User', 'Ask you a question and wait for the answer.', {
            alwaysOn: true,
            selected: true,
          }),
          tool('wiki_search', 'Wiki Search', 'Search the wiki for pages.', {
            alwaysOn: true,
            selected: true,
          }),
          tool('web_fetch', 'Web Fetch', 'Fetch a web page and read its text.', {
            selected: true,
          }),
          tool('shell_exec', 'Shell', 'Run a shell command in the workspace.'),
          tool('docs-search:search', 'Search docs', 'Search the docs-search MCP server.', {
            category: 'mcp',
            mcpServer: 'docs-search',
          }),
        ],
      },
    });
  });
}
