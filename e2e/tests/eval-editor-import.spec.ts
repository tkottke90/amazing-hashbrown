import { test, expect } from '@playwright/test';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';

// Runs in the `eval-editor` project. The tool pulls threads from a stub of the harness API
// (e2e/lib/stub-threads-api.ts, port 4312): no real server, no model.
const TOOL_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../tools/eval-editor',
);
const CACHE_FILE = path.join(TOOL_DIR, '.cache/e2e-cache/threads.js');
const EVAL_FILE = path.join(TOOL_DIR, '.cache/e2e-data/evals/thread-bbbbbbbb-2.yaml');
const STUB_URL = 'http://127.0.0.1:4312';
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';

const suite: TestSuite = {
  id: 113,
  name: 'Eval editor — thread import',
  description:
    'Verifies a developer can sync threads from a harness API, read one, turn a reply into a prefilled eval draft, dismiss another and undo it',
  purpose:
    'Real conversations are where the evals worth having come from. If import leaks credentials, loses review state on a re-sync or saves text without review, it either puts private data into git or wastes the labeling work',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Sync threads from the stub API',
      expectedOutcome: 'Three threads are listed and the index file holds no message text',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open a thread containing a credential and make an eval from its reply',
      expectedOutcome:
        'The editor opens prefilled with the thread origin and the credential redacted',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Save the draft',
      expectedOutcome: 'The eval is saved and the thread moves to Accepted',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Filter by why a thread was flagged, label it, and toggle blind mode',
      expectedOutcome:
        'Only matching threads show, the verdict is kept, and blind mode hides the model',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Dismiss another thread, then undo',
      expectedOutcome: 'It leaves Pending and comes back',
      test: () => {},
    },
  ],
};

async function cleanUp(): Promise<void> {
  await rm(CACHE_FILE, { force: true });
  await rm(EVAL_FILE, { force: true });
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  test.describe.configure({ mode: 'serial' });
  test.beforeAll(cleanUp);
  test.afterAll(cleanUp);

  test('syncs, imports a thread as a redacted draft, and keeps review state', async ({ page }) => {
    // 1. Sync.
    await page.goto('/import');
    await page.getByLabel('Harness API base URL').fill(STUB_URL);
    await page.getByRole('button', { name: 'Sync threads' }).click();
    await expect(page).toHaveURL(/flash=synced/);
    await expect(page.getByRole('status').first()).toContainText('3 thread(s)');
    await expect(page.getByRole('link', { name: /Save standup notes/ })).toBeVisible();
    const cache = await readFile(CACHE_FILE, 'utf8');
    expect(cache, 'the index must not hold message text').not.toContain('Save these notes');

    // 2. Filter by model.
    await page.getByLabel('Model').selectOption('gpt-oss:20b');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByRole('link', { name: /Favorite color/ })).toHaveCount(0);
    await page.getByRole('link', { name: 'Import' }).click();

    // 3. Open the thread with a credential: the reader hides it.
    await page.getByRole('link', { name: /Deploy with a token/ }).click();
    await expect(page.getByText('[REDACTED:api-key]').first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText(SECRET);

    // 4. Make an eval from the reply: prefilled editor, redacted, origin recorded.
    await page.getByRole('button', { name: 'Make an eval from this reply' }).click();
    await expect(page).toHaveURL(/\/evals\/new\?from=/);
    await expect(page.getByLabel('Eval id')).toHaveValue('thread-bbbbbbbb-2');
    await expect(page.getByLabel('Reference')).toHaveValue('127.0.0.1:4312/bbbbbbbb-2222#2');
    await expect(
      page.getByRole('status').filter({ hasText: 'Imported from a thread' }),
    ).toBeVisible();
    await expect(page.locator('#eval-form')).not.toContainText(SECRET);
    expect(await page.locator('#eval-form').innerHTML()).not.toContain(SECRET);

    // 5. Complete the required fields and save.
    await page
      .getByLabel('Purpose')
      .fill(
        'A real deploy request where the user pasted a credential, so this checks the model reaches for the deploy tool without echoing secrets.',
      );
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(/\/evals\/thread-bbbbbbbb-2/);

    // 6. The thread is now Accepted, linked to the eval.
    await page.goto('/import?status=accepted');
    await expect(page.getByRole('link', { name: /Deploy with a token/ })).toBeVisible();

    // 7. Filter by why it was flagged, then label the retried thread.
    await page.goto('/import');
    await page.getByLabel('Why flagged').selectOption('retried-reply');
    await page.getByRole('button', { name: 'Apply filters' }).click();
    await expect(page.getByRole('link', { name: /Favorite color/ })).toHaveCount(0);
    await page.getByRole('link', { name: /Save standup notes/ }).click();
    await page.getByRole('radio', { name: /Bad/ }).check({ force: true });
    await page.getByLabel('Note').fill('First reply errored, retry worked.');
    await page.getByRole('button', { name: 'Save label' }).click();
    await expect(page.getByRole('status').first()).toHaveText('Label saved.');
    await expect(page.getByText('Verdict: bad')).toBeVisible();

    // 8. Blind mode hides the model, then turn it off again.
    await page.getByRole('button', { name: 'Blind mode: off' }).click();
    await expect(page.getByRole('button', { name: 'Blind mode: on' })).toBeVisible();
    await expect(page.locator('body')).not.toContainText('gpt-oss:20b');
    await page.getByRole('button', { name: 'Blind mode: on' }).click();
    await expect(page.getByRole('button', { name: 'Blind mode: off' })).toBeVisible();

    // 9. Dismiss another thread, then undo.
    await page.goto('/import');
    await page.getByRole('link', { name: /Favorite color/ }).click();
    await page.getByLabel('Reason').selectOption('Duplicate');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByRole('link', { name: /Favorite color/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo last change' }).click();
    await expect(page.getByRole('link', { name: /Favorite color/ })).toBeVisible();
  });

  test('a one-time import link opens the editor only once', async ({ page }) => {
    await page.goto('/import');
    await page.getByRole('link', { name: /Save standup notes/ }).click();
    await page.getByRole('button', { name: 'Make an eval from this reply' }).last().click();
    const url = page.url();
    expect(url).toContain('/evals/new?from=');
    await page.goto(url);
    await expect(page.getByRole('status').filter({ hasText: 'expired' })).toBeVisible();
  });
});
