import { test, expect } from '@playwright/test';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';

// Runs in the `eval-editor` Playwright project against the eval editor tool (tools/eval-editor)
// started on its own port with a throwaway data folder. No API, no LLM.
const DATA_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../tools/eval-editor/.cache/e2e-data',
);

const suite: TestSuite = {
  id: 112,
  name: 'Eval editor — capabilities and evals',
  description:
    'Verifies a developer can create a capability and an eval, assign the eval to the capability, see coverage change, and that renaming and deleting protect existing assignments',
  purpose:
    'The editor is how compatibility evals get authored. A rename that orphans evals, or a delete that leaves them pointing at nothing, would silently corrupt the coverage the compatibility report is built on',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Create a capability, then create an eval assigned to it',
      expectedOutcome: 'The capability list shows the capability with 1 eval',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Rename the capability',
      expectedOutcome: 'The eval follows the new id',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Try to delete the capability while the eval is assigned',
      expectedOutcome: 'Deletion is refused and the eval is named',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open the Evals page with a malformed eval file on disk',
      expectedOutcome: 'The file is listed as an error row instead of breaking the page',
      test: () => {},
    },
  ],
};

const CAPABILITY_ID = 'e2e-capability';
const RENAMED_ID = 'e2e-capability-renamed';
const EVAL_ID = 'e2e-eval';
const BROKEN_FILE = path.join(DATA_DIR, 'evals', 'e2e-broken.yaml');

async function cleanUp(): Promise<void> {
  await rm(path.join(DATA_DIR, 'evals', `${EVAL_ID}.yaml`), { force: true });
  await rm(BROKEN_FILE, { force: true });
  await rm(path.join(DATA_DIR, 'capabilities.yaml'), { force: true });
}

test.describe('@user-workflow', { annotation: suiteAnnotations(suite) }, () => {
  // Both tests share one data folder, so they must run in a single worker, in order.
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    await mkdir(path.join(DATA_DIR, 'evals'), { recursive: true });
    await cleanUp();
    await writeFile(path.join(DATA_DIR, 'capabilities.yaml'), 'capabilities: []\n');
  });
  test.afterAll(cleanUp);

  test('creates, assigns, renames and protects a capability and its eval', async ({ page }) => {
    // 1. Create a capability.
    await page.goto('/capabilities/new');
    await page.getByLabel('Name', { exact: true }).fill('E2E capability');
    await page.getByLabel('Id', { exact: true }).fill(CAPABILITY_ID);
    await page.getByLabel('What failing this means for a user').fill('Nothing, this is a test.');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/capabilities/${CAPABILITY_ID}`));
    await expect(page.getByRole('status')).toHaveText('Saved.');
    await expect(page.getByRole('link', { name: /E2E capability/ })).toContainText('0 evals');

    // 2. Create an eval assigned to it.
    await page.goto('/evals/new');
    await page.getByLabel('Eval id').fill(EVAL_ID);
    await page.getByLabel('Name', { exact: true }).fill('E2E eval');
    await page
      .getByLabel('Purpose')
      .fill(
        'This is a throwaway eval created by the end to end test, so it only needs to be long enough to satisfy the purpose check.',
      );
    await page.getByLabel('Capability', { exact: true }).selectOption(CAPABILITY_ID);
    await page.getByRole('textbox', { name: 'User message 1' }).fill('List my wikis.');
    await page.getByLabel('Tool', { exact: true }).fill('wiki_locate');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/evals/${EVAL_ID}`));

    // 3. Coverage changed.
    await page.goto('/capabilities');
    await expect(page.getByRole('link', { name: /E2E capability/ })).toContainText('1 eval ');

    // 4. Delete is refused while the eval is assigned.
    await page.goto(`/capabilities/${CAPABILITY_ID}`);
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByRole('alert').first()).toContainText(EVAL_ID);

    // 5. Rename: the eval follows.
    await page.getByLabel('Id', { exact: true }).fill(RENAMED_ID);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('1 eval file');
    await page.goto(`/evals/${EVAL_ID}`);
    await expect(page.getByLabel('Capability', { exact: true })).toHaveValue(RENAMED_ID);

    // 6. Unassign, then delete is allowed.
    await page.goto(`/capabilities/${RENAMED_ID}`);
    await page.getByRole('button', { name: 'Unassign' }).click();
    await expect(page.getByRole('status')).toHaveText('Eval unassigned.');
    await page.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(/\/capabilities\?flash=deleted/);
  });

  test('lists a malformed eval file as an error row', async ({ page }) => {
    await writeFile(BROKEN_FILE, 'id: e2e-broken\nname: [unclosed\n');
    await page.goto('/evals');
    await expect(
      page.getByRole('heading', { name: /1 file\(s\) could not be loaded/ }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: 'e2e-broken.yaml' })).toBeVisible();
  });
});
