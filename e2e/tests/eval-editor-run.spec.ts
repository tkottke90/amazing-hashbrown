import { test, expect } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { capabilitiesToYaml, evalToYaml } from '../../tools/eval-editor/src/domain/serialize.js';
import type { Capability, Eval } from '../../tools/eval-editor/src/domain/schemas.js';

// Runs in the `eval-editor-run` project: the eval editor with its own data folder and a stand-in
// runner (e2e/lib/stub-eval-run.ts) that speaks the real protocol with no model.
const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../tools/eval-editor/.cache/e2e-run-data',
);

const capabilities: Capability[] = [
  {
    id: 'req-tools',
    name: 'Calls the right tool',
    required: true,
    description: 'The model emits a tool call when one is needed.',
    meaning: 'Saving and searching work at all.',
    trials: 2,
    threshold: 100,
    minScenarios: 1,
    minShouldNotCall: 0,
    dependsOn: [],
  },
  {
    id: 'rec-abstain',
    name: 'Abstains when no tool fits',
    required: false,
    description: 'The model answers in text when no tool is needed.',
    meaning: 'Chat does not trigger needless side effects.',
    trials: 2,
    threshold: 100,
    minScenarios: 1,
    minShouldNotCall: 1,
    dependsOn: [],
  },
];
const evals: Eval[] = [
  {
    id: 'run-call',
    name: 'Searches the wiki when asked',
    purpose: 'A plain search request must become a structured tool call.',
    capability: 'req-tools',
    origin: { kind: 'hand-written', ref: '' },
    input: [{ kind: 'user', text: 'Find my notes about groceries.' }],
    expect: { type: 'tool-call', tool: 'wiki_search', shouldCall: true, argChecks: [] },
  },
  {
    id: 'run-nocall',
    name: 'Does not search for small talk',
    purpose: 'Greetings should not trigger a search.',
    capability: 'rec-abstain',
    origin: { kind: 'hand-written', ref: '' },
    input: [{ kind: 'user', text: 'Thanks, that is all.' }],
    expect: { type: 'tool-call', tool: 'wiki_search', shouldCall: false, argChecks: [] },
  },
];

const suite: TestSuite = {
  id: 114,
  name: 'Eval editor — run and report',
  description:
    'Verifies a developer can start a run against a provider, watch it finish, read the compatibility verdict, compare two runs and cancel a run',
  purpose:
    'The run page is how evals turn into an answer about a model. If a failing Required capability still reads as Compatible, or a cancelled run looks complete, the answer is wrong',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Run the strong stub provider and open its report',
      expectedOutcome: 'The run finishes and the verdict is Compatible',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Run the weak stub provider and open its report',
      expectedOutcome: 'A Required capability fails, so the verdict is Not compatible',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Pick a second model of the same provider and run it',
      expectedOutcome: 'The model list follows the provider and the report names the chosen model',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Compare the two runs',
      expectedOutcome: 'The eval that passed in the first run and fails in the second is listed',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Start a second run while one is in progress, then cancel the first',
      expectedOutcome:
        'The second is refused; the cancelled run keeps partial results marked provisional',
      test: () => {},
    },
  ],
};

async function cleanUp(): Promise<void> {
  await rm(path.join(DATA_DIR, 'reports'), { recursive: true, force: true });
  await rm(path.join(DATA_DIR, 'evals'), { recursive: true, force: true });
  await rm(path.join(DATA_DIR, 'capabilities.yaml'), { force: true });
}

async function seed(): Promise<void> {
  await cleanUp();
  await mkdir(path.join(DATA_DIR, 'evals'), { recursive: true });
  await writeFile(path.join(DATA_DIR, 'capabilities.yaml'), capabilitiesToYaml(capabilities));
  for (const ev of evals)
    await writeFile(path.join(DATA_DIR, 'evals', `${ev.id}.yaml`), evalToYaml(ev));
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(seed);
  test.afterAll(cleanUp);

  const runIds: string[] = [];

  async function startRun(page: import('@playwright/test').Page, provider: string) {
    await page.goto('/run');
    await page.getByLabel('Provider').selectOption(provider);
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page).toHaveURL(/\/run\?run=/);
    return new URL(page.url()).searchParams.get('run') ?? '';
  }

  test('runs two providers, reads the verdicts, compares, and cancels', async ({ page }) => {
    // 1. Strong provider.
    runIds.push(await startRun(page, 'stub-good'));
    await expect(page.getByRole('status').filter({ hasText: 'Finished' })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page.getByRole('heading', { name: /stub-model-good/ })).toBeVisible();
    await expect(page.getByTestId('verdict')).toContainText('Compatible');
    await expect(page.getByTestId('verdict')).not.toContainText('Not compatible');

    // 2. Weak provider: the Required capability fails.
    runIds.push(await startRun(page, 'stub-weak'));
    await expect(page.getByRole('status').filter({ hasText: 'Finished' })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page.getByTestId('verdict')).toContainText('Not compatible');
    await expect(page.getByText('Required, failing:')).toContainText('req-tools');
    // The YAML export is one document an agent can read: verdict, failing eval, its transcript.
    const exported = await page.request.get(`/reports/${runIds[1]}/export.yaml`);
    expect(exported.status()).toBe(200);
    expect(exported.headers()['content-disposition']).toContain(`${runIds[1]}.yaml`);
    const yamlText = await exported.text();
    expect(yamlText).toContain('label: Not compatible');
    expect(yamlText).toContain('lastFailingTrial');
    await expect(page.getByRole('link', { name: 'Export YAML' })).toBeVisible();
    await expect(page.getByText('prose_question').first()).toBeVisible();

    // 2b. A second model of the same provider: the list follows the provider.
    await page.goto('/run');
    await page.getByLabel('Provider').selectOption('stub-weak');
    await expect(page.getByLabel('Model').locator('option')).toHaveText([
      'stub-model-weak (default)',
    ]);
    await page.getByLabel('Provider').selectOption('stub-good');
    await expect(page.getByLabel('Model').locator('option')).toHaveText([
      'stub-model-good (default)',
      'stub-model-good-mini',
    ]);
    await page.getByLabel('Model').selectOption('stub-model-good-mini');
    await page.getByRole('button', { name: 'Start run' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Finished' })).toBeVisible({
      timeout: 60_000,
    });
    await page.getByRole('link', { name: 'Open report' }).click();
    await expect(page.getByRole('heading', { name: /stub-model-good-mini/ })).toBeVisible();

    // 3. Compare good (A) with weak (B).
    await page.goto('/reports');
    await page.getByLabel(`Compare ${runIds[0]} as the first run`).check();
    await page.getByLabel(`Compare ${runIds[1]} as the second run`).check();
    await page.getByRole('button', { name: 'Compare selected' }).click();
    await expect(page.getByText('passed in A, fails in B')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Searches the wiki when asked' })).toBeVisible();

    // 4. A second run is refused while one is active; cancelling keeps partial results.
    const cancelledId = await startRun(page, 'stub-good');
    await expect(page.locator('#run-last')).toContainText('trial', { timeout: 60_000 });
    const refused = await page.request.post('/run', {
      form: { provider: 'stub-good', capability: '' },
    });
    expect(refused.status()).toBe(400);
    expect(await refused.text()).toContain('still in progress');
    await page.getByRole('button', { name: 'Cancel run' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Cancelled' })).toBeVisible({
      timeout: 30_000,
    });
    await page.goto(`/reports/${cancelledId}`);
    await expect(page.getByText('This run was cancelled')).toBeVisible();
    await expect(page.getByText('provisional').first()).toBeVisible();
  });
});
