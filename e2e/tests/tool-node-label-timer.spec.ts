import { test, expect, type Page, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 23,
  name: 'Tool Node Label and Timer',
  description:
    'Verifies a chat tool node shows the shell_exec reason as its header and a live elapsed timer while the tool is running',
  purpose:
    'A run of shell_exec calls must be readable at a glance without expanding each one, and a slow tool must show how long it has been running',
  tags: ['@smoke', '@user-workflow'],
  steps: [
    {
      tags: ['@smoke'],
      action: 'Stream a completed shell_exec tool call that carries a reason (mocked SSE)',
      expectedOutcome:
        'The tool node header shows the reason, not "shell_exec", and the pill shows a frozen duration',
      test: () => {},
    },
    {
      tags: ['@smoke'],
      action: 'Stream a shell_exec tool_call_start with no tool_call_end (mocked SSE)',
      expectedOutcome: 'The pill reads "running" with an elapsed time that advances',
      test: () => {},
    },
  ],
};

const REASON = 'list the files in the project root';

function sse(events: object[]): string {
  return events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
}

async function mockWikiChatTurn(page: Page, events: object[]): Promise<void> {
  await page.route('**/api/v1/wiki/domains', (route: Route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/wiki/graph', (route: Route) =>
    route.fulfill({ json: { nodes: [], edges: [] } }),
  );
  await page.route('**/api/v1/wiki/chat/**', async (route: Route) => {
    const url = new URL(route.request().url());
    if (
      route.request().method() !== 'POST' ||
      !/\/api\/v1\/wiki\/chat\/[^/]+$/.test(url.pathname)
    ) {
      await route.fallback();
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse(events) });
  });
}

const shellStart = {
  type: 'tool_call_start',
  messageId: 'tc-evt',
  toolCallId: 'tc1',
  toolName: 'shell_exec',
  inputs: { command: 'ls -la', reason: REASON },
};

async function send(page: Page, testInfo: Parameters<typeof pauseBeforeAction>[1]) {
  await page.goto('/wiki');
  await page.getByPlaceholder('Add to the wiki...').fill('What is in this project?');
  await pauseBeforeAction(page, testInfo);
  await page.getByRole('button', { name: 'Send message' }).click();
}

test.describe(
  '@smoke @user-workflow',
  {
    annotation: suiteAnnotations(suite),
  },
  () => {
    test('a finished shell_exec node shows its reason and a frozen duration', async ({
      page,
    }, testInfo) => {
      await mockWikiChatTurn(page, [
        shellStart,
        { type: 'tool_call_end', toolCallId: 'tc1', outputs: 'README.md' },
        { type: 'stream_done', durationMs: 10 },
      ]);
      await send(page, testInfo);

      const node = page.getByTestId('tool-call-message');
      await expect(node).toHaveCount(1, { timeout: 15_000 });
      await expect(node.getByTestId('tool-call-label')).toHaveText(REASON);
      await expect(node).not.toContainText('shell_exec');
      await expect(node.getByTestId('tool-call-elapsed')).toHaveText(/^\d+s$/);

      await node.getByRole('button').click();
      await expect(node).toContainText('shell_exec');
    });

    test('a running tool shows an elapsed timer that advances', async ({ page }, testInfo) => {
      await mockWikiChatTurn(page, [shellStart]);
      await send(page, testInfo);

      const node = page.getByTestId('tool-call-message');
      await expect(node).toContainText('running', { timeout: 15_000 });
      // Advances past 0s without a fixed sleep: wait for the text to change.
      await expect(node.getByTestId('tool-call-elapsed')).toHaveText(/^([1-9]\d*s|\d+m \d{2}s)$/, {
        timeout: 10_000,
      });
    });
  },
);
