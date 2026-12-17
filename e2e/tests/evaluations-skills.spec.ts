import { test, expect, type Page, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 63,
  name: 'Evaluations — skills, settings and providers',
  description:
    "Covers the parts of Evaluations outside its own page: adding a chat response to a skill's evals, the Evaluations settings section, and the sampling suggestion a Report offers to Model Settings",
  purpose:
    'These entry points write to a skill or to config, so they must ask before changing anything. Every API is mocked with page.route(); the handlers behind them are covered by developer tests',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: "Use Add to a skill's evals on a chat response, choose a skill and add a Statement",
      expectedOutcome:
        "The skill's evals.json is written with the user message and the response as a good answer",
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Change the default judge and timeouts in Settings and save',
      expectedOutcome: 'The PATCH carries milliseconds and the chosen judge',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open Model Settings from a Report\'s "Use these settings in Providers" link',
      expectedOutcome: 'The suggestion is offered, and applying it only marks the form as unsaved',
      test: () => {},
    },
  ],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const THREAD_ID = 'thread-add-to-skill';
const thread = {
  id: THREAD_ID,
  title: 'Add to skill',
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
    id: 'u1',
    content: 'Summarise the report',
    sentAt: '2026-12-01T10:00:00.000Z',
    seq: 1,
  },
  {
    kind: 'assistant',
    id: 'a1',
    status: 'done',
    content: 'It grew 4%.',
    sentAt: '2026-12-01T10:00:30.000Z',
    seq: 2,
  },
];
const preview = {
  turns: [{ user: 'Summarise the report' }],
  finalAssistantText: 'It grew 4%.',
  suggestedToolCalls: [],
  allowedTypes: ['llm-judge'],
  incomplete: false,
  redactions: [],
  defaultId: 'x',
  defaultName: 'Summarise the report',
};

async function mockChatAndSkills(page: Page, written: unknown[]) {
  await page.route('**/api/v1/threads**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === `/api/v1/threads/${THREAD_ID}/eval-export`) return json(route, preview);
    if (url.pathname === '/api/v1/threads') return json(route, [thread]);
    if (url.pathname === `/api/v1/threads/${THREAD_ID}`) {
      return json(route, { ...thread, messages });
    }
    return route.fallback();
  });
  await page.route('**/api/v1/skills**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/v1/skills') {
      return json(route, {
        skills: [
          {
            name: 'summariser',
            description: 'd',
            slashCommand: '/summariser',
            enabled: true,
            largeDesc: false,
          },
        ],
      });
    }
    if (url.pathname === '/api/v1/skills/summariser/evals') {
      if (route.request().method() === 'PUT') {
        written.push(route.request().postDataJSON());
        return json(route, { saved: true });
      }
      return json(route, { skill_name: 'summariser', evals: [] });
    }
    return route.fallback();
  });
  await page.route('**/api/v1/evaluation-custom-cases/**', (route) =>
    json(route, { error: 'not a built-in skill', code: 'not_builtin_skill' }, 409),
  );
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  test("a chat response is added to a skill's evals", async ({ page }, testInfo) => {
    const written: Array<{ evals: Array<Record<string, unknown>> }> = [];
    await mockChatAndSkills(page, written);
    await page.goto(`/chat/${THREAD_ID}`);
    await page.getByRole('button', { name: "Add to a skill's evals" }).click();

    const dialog = page.getByRole('dialog', { name: "Add to a skill's evals" });
    await expect(dialog.getByLabel('What the user says')).toHaveValue('Summarise the report');
    await expect(dialog.getByRole('button', { name: 'Add case' })).toBeDisabled();
    await dialog.getByLabel('Skill').selectOption('summariser');
    await dialog.getByLabel(/The response should/).fill('States the growth rate');
    await pauseBeforeAction(page, testInfo);
    await dialog.getByRole('button', { name: 'Add case' }).click();

    await expect(dialog).toBeHidden();
    expect(written).toHaveLength(1);
    expect(written[0]!.evals[0]).toMatchObject({
      prompt: 'Summarise the report',
      expected_output: 'It grew 4%.',
      assertions: ['States the growth rate'],
    });
  });

  test('the Evaluations settings section saves seconds as milliseconds', async ({
    page,
  }, testInfo) => {
    await page.route('**/api/v1/providers', (route) =>
      json(route, {
        providers: [
          { name: 'cloud', type: 'anthropic', maxConcurrency: 1, models: [{ id: 'judge-1' }] },
        ],
        defaultProvider: 'cloud',
        favoriteModels: [],
      }),
    );
    const settings = {
      confirmationThresholdUsd: 1,
      defaultTrials: 3,
      hostedTimeoutMs: 120_000,
      localTimeoutMs: 300_000,
      defaultJudge: null,
    };
    const patched: unknown[] = [];
    await page.route('**/api/v1/settings/evaluations', async (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON();
        patched.push(body);
        return json(route, { ok: true, data: body });
      }
      return json(route, { ok: true, data: settings });
    });

    await page.goto('/settings?section=evaluations');
    await page.getByLabel('Local model timeout (seconds)').fill('600');
    await page.getByLabel('Default judge').selectOption({ label: 'judge-1 · cloud' });
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: /Save changes/ }).click();

    await expect.poll(() => patched.length).toBe(1);
    expect(patched[0]).toMatchObject({
      localTimeoutMs: 600_000,
      defaultJudge: { provider: 'cloud', model: 'judge-1' },
    });
  });

  test('a Report suggests sampling settings and Model Settings applies them only on request', async ({
    page,
  }, testInfo) => {
    await page.route('**/api/v1/providers', (route) =>
      json(route, {
        providers: [
          { name: 'local', type: 'ollama', maxConcurrency: 1, models: [{ id: 'llama3' }] },
        ],
        defaultProvider: 'local',
        favoriteModels: [],
      }),
    );
    const patched: unknown[] = [];
    await page.route('**/api/v1/settings/model-settings', async (route) => {
      if (route.request().method() === 'PATCH') {
        patched.push(route.request().postDataJSON());
        return json(route, { ok: true, data: { models: [], legacyCosts: [] } });
      }
      return json(route, { ok: true, data: { models: [], legacyCosts: [] } });
    });

    await page.goto('/settings?section=model-settings&provider=local&model=llama3&temperature=0');
    const banner = page.getByTestId('sampling-suggestion');
    await expect(banner).toContainText('temperature 0');
    await expect(page.getByText('Unsaved changes')).toBeHidden();
    await pauseBeforeAction(page, testInfo);
    await banner.getByRole('button', { name: 'Apply to the form' }).click();
    await expect(page.getByText('Unsaved changes')).toBeVisible();
    expect(patched).toHaveLength(0);
  });
});
