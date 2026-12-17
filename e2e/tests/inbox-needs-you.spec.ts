import { test, expect } from '@playwright/test';
import { suiteAnnotations, type TestSuite } from '../lib/suite.js';
import { pauseBeforeAction } from '../lib/video.js';

const suite: TestSuite = {
  id: 111,
  name: 'Inbox: work that needs the user',
  description:
    'Verifies the Inbox lists a workspace task assigned to the user with its Workspace and Reason, and drops it once the user finishes it',
  purpose:
    'The Inbox is the one place a user finds everything waiting on them; a regression here sends users back to checking every workspace board',
  tags: ['@user-workflow'],
  steps: [
    {
      tags: ['@user-workflow'],
      action: 'Create a task assigned to the user inside a workspace and open /inbox',
      expectedOutcome: 'The task is listed with its workspace name and an "Assigned to you" reason',
      test: () => {},
    },
    {
      tags: ['@user-workflow'],
      action: 'Open the row and mark the task Done in the drawer',
      expectedOutcome:
        'The row leaves the Inbox, because a Done workspace task never appears there',
      test: () => {},
    },
  ],
};

test.describe(
  '@user-workflow',
  {
    annotation: suiteAnnotations(suite),
  },
  () => {
    test('a user-assigned workspace task shows its workspace and reason, and leaves once done', async ({
      page,
      request,
    }, testInfo) => {
      // Unique per run so a re-run against a persistent local database
      // doesn't collide with the previous run's workspace.
      const wsName = `e2e-needs-you-ws-${Date.now()}`;
      const wsRes = await request.post('/api/v1/workspaces', {
        data: { name: wsName, locationRoot: 'temporary', directoryName: wsName },
      });
      expect(wsRes.status()).toBe(201);
      const ws = await wsRes.json();

      try {
        const taskRes = await request.post('/api/v1/tasks', {
          data: { title: 'e2e-needs-you-task', workspaceId: ws.id, assignedTo: 'user' },
        });
        expect(taskRes.ok()).toBe(true);

        await page.goto('/inbox');
        await pauseBeforeAction(page, testInfo);

        const row = page
          .locator('[data-testid="inbox-task-row"]')
          .filter({ hasText: 'e2e-needs-you-task' });
        await expect(row).toBeVisible();
        await expect(row.locator('[data-testid="inbox-task-workspace"]')).toHaveText(wsName);
        await expect(row.locator('[data-testid="inbox-task-reason"]')).toHaveText(
          'Assigned to you',
        );

        await row.click();
        const drawer = page.locator('dialog[open]');
        await expect(drawer).toBeVisible();
        await drawer.locator('[data-testid="task-status-select"]').selectOption('done');
        await pauseBeforeAction(page, testInfo);
        await drawer.getByRole('button', { name: 'Save changes' }).click();
        await expect(drawer).not.toBeVisible();

        await expect(row).toHaveCount(0);
      } finally {
        // Clean up even on failure; deleting the workspace removes its tasks.
        await request.delete(`/api/v1/workspaces/${ws.id}`);
      }
    });
  },
);
