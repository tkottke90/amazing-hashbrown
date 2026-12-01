import { test, expect, type Route, type Page } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 65,
  name: 'Eval Export',
  description:
    'Verifies a finished assistant response can be exported as an eval case — from the message action and from a Thread Report deep link — and downloads a one-off eval YAML file',
  purpose:
    'Turning a real run into an eval scenario is the best source of regression cases; this guards the flow from button to downloaded file, including the required-field gate and the redaction notice',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Click "Export as eval case" on a finished assistant response',
      expectedOutcome:
        'A dialog opens showing the redaction notice; Download stays disabled until the rubric is filled in',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Fill in the rubric and click Download',
      expectedOutcome: 'A <scenario-id>.yaml file downloads and the dialog closes',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open /chat/<id>?exportEval=<seq>, as linked from a Thread Report',
      expectedOutcome: 'The same dialog opens and the query parameter is removed from the URL',
      test: () => {},
    },
  ],
};

const THREAD_ID = 'thread-eval-export-test';
const SCENARIO_ID = 'thread-thread-e-2';

const mockThread = {
  id: THREAD_ID,
  title: 'Eval Export Test',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:01:00.000Z',
  forkedFromThreadId: null,
  forkedFromSeq: null,
  afterAgentState: { status: 'idle' },
  links: {
    self: `/api/v1/threads/${THREAD_ID}`,
    afterAgentStatus: `/api/v1/threads/${THREAD_ID}/after-agent-status`,
  },
};

const messages = [
  {
    kind: 'user',
    id: 'user-1',
    content: 'What is 2+2?',
    sentAt: '2026-12-01T10:00:00.000Z',
    seq: 1,
  },
  {
    kind: 'assistant',
    id: 'assistant-1',
    status: 'done',
    content: 'It is 4.',
    sentAt: '2026-12-01T10:00:30.000Z',
    seq: 2,
  },
];

const preview = {
  turns: [{ user: 'What is 2+2?' }],
  finalAssistantText: 'It is 4.',
  suggestedToolCalls: [],
  allowedTypes: ['tool-call', 'llm-judge', 'deterministic'],
  incomplete: false,
  redactions: [],
  defaultId: SCENARIO_ID,
  defaultName: 'What is 2+2?',
};

async function mockApis(page: Page): Promise<void> {
  await page.route('**/api/v1/threads**', async (route: Route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (url.pathname === `/api/v1/threads/${THREAD_ID}/eval-export`) {
      if (method === 'GET') {
        await route.fulfill({ json: preview });
      } else {
        await route.fulfill({
          status: 200,
          contentType: 'application/yaml',
          body: 'suite:\n  id: thread-thread-e-2\n',
        });
      }
      return;
    }

    const match = url.pathname.match(/^\/api\/v1\/threads(?:\/([^/]+))?$/);
    if (!match) {
      await route.fallback();
      return;
    }
    const id = match[1];
    if (!id && method === 'GET') {
      await route.fulfill({ json: [mockThread] });
      return;
    }
    if (id === THREAD_ID && method === 'GET') {
      await route.fulfill({ json: { ...mockThread, messages } });
      return;
    }
    await route.fallback();
  });
}

test.describe('Eval Export', { annotation: suiteAnnotations(suite) }, () => {
  test('exports a finished response as a downloaded eval file @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockApis(page);
    await page.goto(`/chat/${THREAD_ID}`);

    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'Export as eval case' }).click();

    const dialog = page.getByRole('dialog', { name: 'Export as eval case' });
    await expect(dialog.getByTestId('eval-export-redactions')).toContainText('best-effort');

    const download = dialog.getByRole('button', { name: 'Download' });
    await expect(download).toBeDisabled();

    await dialog.getByLabel('Scenario type').selectOption('llm-judge');
    await dialog.getByLabel(/Rubric/).fill('States that 2+2 is 4');
    await expect(download).toBeEnabled();

    await pauseBeforeAction(page, testInfo);
    const downloadPromise = page.waitForEvent('download');
    await download.click();
    expect((await downloadPromise).suggestedFilename()).toBe(`${SCENARIO_ID}.yaml`);
    await expect(dialog).toBeHidden();
  });

  test('opens the dialog from a Thread Report deep link and clears the parameter @user-workflow', async ({
    page,
  }, testInfo) => {
    await mockApis(page);
    await pauseBeforeAction(page, testInfo);
    await page.goto(`/chat/${THREAD_ID}?exportEval=2`);

    await expect(page.getByRole('dialog', { name: 'Export as eval case' })).toBeVisible();
    await expect(page).not.toHaveURL(/exportEval/);
  });
});
