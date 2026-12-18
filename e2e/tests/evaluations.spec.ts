import { test, expect, type Page, type Route } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 62,
  name: 'Evaluations — check a model',
  description:
    'Walks the Evaluations page: empty state, picking a model and seeing the estimate, starting a run (including the over-budget confirmation), following its progress, reading a Report down to a single try, comparing two Reports and deleting one',
  purpose:
    "Evaluations tell a user whether a model can run this app's agents. Every response here is mocked with page.route() because a real run needs a live model provider; the API itself is covered by developer tests, so this suite guards the screens and the flows between them",
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Open Evaluations from the sidebar with nothing checked yet',
      expectedOutcome: 'The empty Leaderboard message shows and Start check is disabled',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Pick a model',
      expectedOutcome: 'A line says how many scenarios will run and what it will cost',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Press Start check on an over-budget estimate, then confirm',
      expectedOutcome: 'The run waits for confirmation, then opens its progress page',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Watch the progress page receive its stream',
      expectedOutcome: 'Counts update and the finished run links to its report',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open a report, expand a capability and click a try',
      expectedOutcome: 'The try shows what the model said and how it was judged',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Select two reports and compare, then delete a report',
      expectedOutcome: 'The comparison shows the deltas; delete asks first and returns to the list',
      test: () => {},
    },
  ],
};

const candidate = (model: string) => ({
  provider: 'e2e-local',
  model,
  temperature: 0,
  topP: null,
  topK: null,
  repeatPenalty: null,
  numCtx: null,
});

const assessments = {
  calls_tools: { verdict: 'works_well', passRate: 0.95, errored: 0, trials: 6 },
  chains_tools: { verdict: 'unreliable', passRate: 0.7, errored: 0, trials: 6 },
  follows_instructions: { verdict: 'works_well', passRate: 0.92, errored: 0, trials: 6 },
  writes_well: { verdict: 'doesnt_work', passRate: 0.3, errored: 0, trials: 6 },
};

const report = (setupKey: string, model: string, extra: Record<string, unknown> = {}) => ({
  setupKey,
  candidateKey: `ck-${model}`,
  candidate: candidate(model),
  judge: { provider: 'e2e-cloud', model: 'judge-1' },
  skillContentHash: null,
  catalogVersion: '1',
  trialsPerScenario: 3,
  startedAt: '2026-12-17T10:00:00Z',
  endedAt: '2026-12-17T10:20:00Z',
  durationMs: 42 * 60_000,
  durationApproximate: false,
  durationIncomplete: false,
  evaluations: [
    {
      evaluationId: 'ev-tools',
      capability: 'calls_tools',
      passRate: 0.5,
      passed: 1,
      failed: 1,
      errored: 0,
      unscored: 0,
      complete: true,
    },
  ],
  capabilities: assessments,
  fitScore: 72,
  recommendation: 'sub_agent',
  complete: true,
  partialReasons: [],
  totalCostUsd: 0,
  costIncomplete: false,
  ...extra,
});

const estimate = (needsConfirmation: boolean) => ({
  estimate: {
    candidate: { calls: 63, cost: { kind: 'free' } },
    judge: null,
    total: needsConfirmation ? { kind: 'priced', lowUsd: 1, highUsd: 4.5 } : { kind: 'free' },
    totalCalls: 63,
    duration: { lowMs: 600_000, highMs: 900_000 },
    needsConfirmation,
  },
  scenarioCount: 21,
  judgeScoredCount: 0,
  evaluations: [
    { evaluationId: 'ev-tools', name: 'Tools', capability: 'calls_tools', scenarios: 21 },
  ],
  selfJudging: false,
  judge: null,
  judgeCheck: null,
  judgeCheckWarning: false,
});

const providersBody = {
  providers: [
    {
      name: 'e2e-local',
      type: 'ollama',
      maxConcurrency: 1,
      models: [
        {
          id: 'qwen3',
          sampling: { temperature: 0.6, topP: null, topK: null, repeatPenalty: null, numCtx: 8192 },
        },
      ],
    },
  ],
  defaultProvider: 'e2e-local',
  favoriteModels: [{ provider: 'e2e-local', model: 'qwen3' }],
};

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function mockBase(page: Page, opts: { leaderboard?: unknown[]; reports?: unknown[] } = {}) {
  await page.route('**/api/v1/providers', (route) => json(route, providersBody));
  await page.route('**/api/v1/evaluation-leaderboard', (route) =>
    json(route, opts.leaderboard ?? []),
  );
  await page.route(
    (url) => url.pathname === '/api/v1/evaluation-reports',
    (route) => json(route, opts.reports ?? []),
  );
}

async function pickModel(page: Page) {
  // The same menu as the chat input: a favourite is one click, no scrolling.
  await page.getByLabel('Model under test').click();
  await page.getByRole('menuitemcheckbox', { name: /e2e-local \/ qwen3/ }).click();
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  test('opens from the sidebar to an empty state with Start disabled', async ({
    page,
  }, testInfo) => {
    await mockBase(page);
    await page.goto('/');
    await page.getByRole('link', { name: 'Evaluations' }).click();
    await pauseBeforeAction(page, testInfo);
    await expect(page).toHaveURL(/\/evaluations$/);
    await expect(page.getByText(/Nothing has been checked yet/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start check' })).toBeDisabled();
  });

  test('picking a model shows what the run will do and cost', async ({ page }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-estimates', (route) => json(route, estimate(false)));
    await page.goto('/evaluations');
    await pickModel(page);
    await pauseBeforeAction(page, testInfo);
    await expect(page.getByTestId('estimate-line')).toContainText('21 scenarios');
    await expect(page.getByTestId('estimate-line')).toContainText('$0.00 on a local model');
    await expect(page.getByRole('button', { name: 'Start check' })).toBeEnabled();
  });

  test('a model can be calibrated and shows its limit afterwards', async ({ page }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-estimates', (route) => json(route, estimate(false)));
    const calibration = {
      provider: 'e2e-local',
      model: 'qwen3',
      tinyMs: 2000,
      normalMs: 41000,
      largeMs: 130000,
      largeTokens: 31000,
      largeTokensEstimated: false,
      coldLoadMs: 120000,
      timeoutMs: 210000,
      measuredAt: new Date().toISOString(),
    };
    const status = {
      calibration: null as unknown,
      running: null as unknown,
      busyWithOther: false,
      failed: null,
    };
    await page.route('**/api/v1/evaluation-calibrations?**', (route) => {
      if (route.request().method() === 'DELETE') {
        status.calibration = null;
        return json(route, { deleted: true });
      }
      return json(route, status);
    });
    await page.route('**/api/v1/evaluation-calibrations', (route) => {
      status.running = { step: 'normal', stepStartedAt: new Date().toISOString() };
      return json(route, { started: true }, 202);
    });

    await page.goto('/evaluations');
    await pickModel(page);
    await page.getByRole('button', { name: 'Timeout and calibration' }).click();
    const card = page.getByTestId('calibration');
    await expect(card).toContainText('Using the default limit');
    await pauseBeforeAction(page, testInfo);
    await card.getByRole('button', { name: 'Calibrate timeout' }).click();
    await expect(card.getByRole('status')).toContainText('Step 2 of 3: normal response');

    // The run finishes; the next poll shows the stored result.
    status.running = null;
    status.calibration = calibration;
    await expect(card).toContainText('3:30 min per call', { timeout: 10000 });
    await expect(card).toContainText('large (31k tokens) 2:10 min');

    await card.getByRole('button', { name: 'Clear' }).click();
    await expect(card).toContainText('Using the default limit');
  });

  test('an over-budget run asks for confirmation, then follows the run to its report', async ({
    page,
  }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-estimates', (route) => json(route, estimate(true)));

    const starts: Array<{ confirmed?: boolean }> = [];
    await page.route('**/api/v1/evaluation-batches', async (route) => {
      const body = route.request().postDataJSON() as { confirmed?: boolean };
      starts.push(body);
      if (!body.confirmed) {
        return json(route, { error: 'confirmation_required', code: 'confirmation_required' }, 409);
      }
      return json(route, { batchId: 'b1', runIds: ['r1'] }, 202);
    });

    const run = (status: string, passed: number) => ({
      runId: 'r1',
      evaluationId: 'ev-tools',
      capability: 'calls_tools',
      setupKey: 'sk-1',
      status,
      runningAt: null,
      durationMs: null,
      durationApproximate: false,
      evaluationName: 'Calls tools (core)',
      plannedTrials: 2,
      trials: { passed, failed: 0, errored: 0, unscored: 0 },
    });
    const frames = [
      {
        type: 'snapshot',
        batchId: 'b1',
        createdAt: 'x',
        endedAt: null,
        stopReason: null,
        runningAt: null,
        durationMs: null,
        durationApproximate: false,
        finished: false,
        candidate: { provider: 'local', model: 'qwen' },
        judge: null,
        warming: null,
        current: null,
        runs: [run('queued', 0)],
      },
      { type: 'batch_started', batchId: 'b1', startedAt: '2026-12-17T10:00:00Z' },
      {
        type: 'run_started',
        batchId: 'b1',
        runId: 'r1',
        evaluationId: 'ev-tools',
        position: 0,
        total: 1,
        startedAt: '2026-12-17T10:00:00Z',
      },
      {
        type: 'trial_finished',
        batchId: 'b1',
        runId: 'r1',
        scenarioId: 's1',
        trialNumber: 1,
        result: 'passed',
      },
      {
        type: 'trial_finished',
        batchId: 'b1',
        runId: 'r1',
        scenarioId: 's1',
        trialNumber: 2,
        result: 'passed',
      },
      {
        type: 'run_finished',
        batchId: 'b1',
        runId: 'r1',
        status: 'complete',
        endedAt: '2026-12-17T10:03:10Z',
      },
      {
        type: 'batch_finished',
        batchId: 'b1',
        stopReason: null,
        endedAt: '2026-12-17T10:42:00Z',
      },
    ];
    await page.route('**/api/v1/evaluation-batches/b1/events', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(''),
      }),
    );

    await page.goto('/evaluations');
    await pickModel(page);
    await expect(page.getByTestId('estimate-line')).toBeVisible();
    await page.getByRole('button', { name: 'Start check' }).click();

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText('up to $4.50');
    await expect(page).toHaveURL(/\/evaluations$/);
    await pauseBeforeAction(page, testInfo);
    await dialog.getByRole('button', { name: 'Start anyway' }).click();

    await expect(page).toHaveURL(/\/evaluations\/batches\/b1$/);
    expect(starts.map((s) => !!s.confirmed)).toEqual([false, true]);
    await expect(page.getByText('The run finished.')).toBeVisible();
    await expect(page.getByTestId('batch-time')).toHaveText('Took 42 min');
    await expect(page.getByTestId('run-time')).toHaveText('Took 3 min 10 s');
    await expect(page.getByLabel('Tries so far')).toContainText('2 passed');
    await expect(page.getByText('Calls tools (core)')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Open the report' })).toHaveAttribute(
      'href',
      '/evaluations/reports/sk-1',
    );
  });

  test('a running check shows which Evaluation and try is running, and a banner elsewhere', async ({
    page,
  }) => {
    const running = {
      batchId: 'b1',
      createdAt: 'x',
      endedAt: null,
      stopReason: null,
      runningAt: new Date(Date.now() - 4 * 60_000).toISOString(),
      durationMs: null,
      durationApproximate: false,
      finished: false,
      candidate: { provider: 'local', model: 'qwen' },
      judge: null,
      warming: null,
      current: {
        runId: 'r1',
        evaluationName: 'Calls tools (core)',
        scenarioId: 'tc-003',
        trialNumber: 2,
        startedAt: new Date().toISOString(),
        timeoutMs: 300000,
      },
      runs: [
        {
          runId: 'r1',
          evaluationId: 'ev-tools',
          capability: 'calls_tools',
          setupKey: 'sk-1',
          status: 'running',
          runningAt: new Date(Date.now() - 4 * 60_000).toISOString(),
          durationMs: null,
          durationApproximate: false,
          evaluationName: 'Calls tools (core)',
          plannedTrials: 4,
          trials: { passed: 1, failed: 0, errored: 0, unscored: 0 },
        },
      ],
    };
    await page.route('**/api/v1/evaluation-batches/active', (route) =>
      json(route, { batch: running }),
    );
    await page.route('**/api/v1/evaluation-batches/b1/events', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: `data: ${JSON.stringify({ type: 'snapshot', ...running })}\n\n`,
      }),
    );

    await page.goto('/evaluations');
    const banner = page.getByRole('link', { name: /Run in progress/ });
    await expect(banner).toContainText('Calls tools (core), tc-003');
    await expect(page.getByTestId('banner-time')).toContainText('running 4 min');
    await expect(page.getByLabel('An evaluation is running')).toBeVisible();

    await banner.click();
    await expect(page).toHaveURL(/\/evaluations\/batches\/b1$/);
    await expect(page.getByText('Now running')).toBeVisible();
    await expect(page.getByTestId('batch-time')).toContainText('Running for 4 min');
    await expect(page.getByText(/Try 2 · waiting .* gives up after 5 min/)).toBeVisible();
  });

  test('a report opens down to a single try', async ({ page }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-reports/sk-1', (route) =>
      json(route, {
        report: report('sk-1', 'qwen3'),
        headline: 'Recommended as a sub-agent for focused tasks.',
        levers: [],
        scenarios: [
          {
            evaluationId: 'ev-tools',
            scenarioId: 'pc-001',
            trials: [
              { trialNumber: 1, result: 'passed' },
              { trialNumber: 2, result: 'failed' },
            ],
          },
        ],
        regression: null,
        judgeCheck: null,
        skillChanged: null,
      }),
    );
    await page.route('**/api/v1/evaluation-reports/sk-1/trials?scenario=pc-001', (route) =>
      json(route, [
        {
          evaluationId: 'ev-tools',
          scenarioId: 'pc-001',
          trialNumber: 2,
          result: 'failed',
          details: {
            response: 'I would search for it',
            checks: [{ label: 'Calls wiki_search', passed: false, reason: 'no tool call' }],
          },
        },
      ]),
    );

    await page.goto('/evaluations/reports/sk-1');
    await expect(page.getByTestId('headline')).toContainText('sub-agent');
    await page.getByTestId('capability-calls_tools').locator('summary').click();
    await page.getByLabel('Try 2: failed').click();
    await pauseBeforeAction(page, testInfo);
    const panel = page.getByTestId('trial-panel');
    await expect(panel).toContainText('I would search for it');
    await expect(panel).toContainText('Calls wiki_search');
    await expect(panel).toContainText('no tool call');
  });

  test('a report can be exported as a YAML file', async ({ page }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-reports/sk-1', (route) =>
      json(route, {
        report: report('sk-1', 'qwen3'),
        headline: 'Recommended as a sub-agent for focused tasks.',
        levers: [],
        scenarios: [],
        regression: null,
        judgeCheck: null,
        skillChanged: null,
      }),
    );
    await page.route('**/api/v1/evaluation-reports/sk-1/export', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/yaml',
        headers: {
          'Content-Disposition': 'attachment; filename="evaluation-qwen3-2026-12-18.yaml"',
        },
        body: 'format: amazing-hashbrown-evaluation-report\n',
      }),
    );

    await page.goto('/evaluations/reports/sk-1');
    await expect(page.getByText(/Includes the model's responses/)).toBeVisible();
    await pauseBeforeAction(page, testInfo);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export YAML' }).click();
    expect((await download).suggestedFilename()).toBe('evaluation-qwen3-2026-12-18.yaml');
  });

  test('two reports can be compared', async ({ page }, testInfo) => {
    await mockBase(page, {
      reports: [report('a', 'qwen3'), report('b', 'llama')],
    });
    await page.route('**/api/v1/evaluation-compare?a=a&b=b', (route) =>
      json(route, {
        recommendation: { a: 'sub_agent', b: 'full_agent' },
        fitScore: { a: 60, b: 85, delta: 25 },
        capabilities: [
          {
            capability: 'calls_tools',
            a: { verdict: 'unreliable', passRate: 0.6, errored: 0, trials: 6 },
            b: { verdict: 'works_well', passRate: 0.95, errored: 0, trials: 6 },
            passRateDeltaPoints: 35,
            verdictChanged: true,
          },
        ],
        setupDifferences: [{ field: 'model', a: 'qwen3', b: 'llama' }],
        directlyComparable: true,
      }),
    );
    await page.goto('/evaluations');
    await expect(page.getByTestId('report-time').first()).toHaveText('42 min of run time');
    const compare = page.getByRole('button', { name: 'Compare selected' });
    await expect(compare).toBeDisabled();
    await page.getByRole('checkbox').nth(0).check();
    await page.getByRole('checkbox').nth(1).check();
    await compare.click();
    await pauseBeforeAction(page, testInfo);
    await expect(page).toHaveURL(/\/evaluations\/compare\?a=a&b=b/);
    await expect(page.getByTestId('compare-table')).toContainText('+35 points');
  });

  test('deleting a report asks first, then returns to the list', async ({ page }, testInfo) => {
    await mockBase(page);
    let deleted = false;
    await page.route('**/api/v1/evaluation-reports/sk-1', (route) => {
      if (route.request().method() === 'DELETE') {
        deleted = true;
        return json(route, { deleted: 3 });
      }
      return json(route, {
        report: report('sk-1', 'qwen3'),
        headline: 'Recommended as a sub-agent for focused tasks.',
        levers: [],
        scenarios: [],
        regression: null,
        judgeCheck: null,
        skillChanged: null,
      });
    });
    await page.goto('/evaluations/reports/sk-1');
    await page.getByRole('button', { name: 'Delete report' }).click();
    expect(deleted).toBe(false);
    await pauseBeforeAction(page, testInfo);
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page).toHaveURL(/\/evaluations$/);
    expect(deleted).toBe(true);
  });

  test('a link carrying a provider and model pre-selects that model', async ({
    page,
  }, testInfo) => {
    await mockBase(page);
    await page.route('**/api/v1/evaluation-estimates', (route) => json(route, estimate(false)));
    await page.goto('/evaluations?provider=e2e-local&model=qwen3');
    await pauseBeforeAction(page, testInfo);
    await expect(page.getByLabel('Model under test')).toContainText('qwen3 · e2e-local');
    await expect(page.getByTestId('estimate-line')).toBeVisible();
  });
});
