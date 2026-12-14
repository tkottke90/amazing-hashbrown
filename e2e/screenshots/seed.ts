import type { APIRequestContext } from '@playwright/test';

// Seeds the throwaway API (see playwright.screenshots.config.ts) through its real endpoints, the
// same calls e2e/tests/task-kanban.spec.ts and dashboard.spec.ts make. Real endpoints beat mocks
// here: the response shapes can't drift from what the UI expects.

async function post(request: APIRequestContext, url: string, data: unknown) {
  const res = await request.post(url, { data });
  if (!res.ok()) throw new Error(`POST ${url} failed: ${res.status()} ${await res.text()}`);
  return res.json();
}

// Workspace names are unique, and two shots need the same workspace, so seed it once per run.
let seededWorkspaceId: Promise<string> | undefined;

export function seedWorkspaceWithTasks(request: APIRequestContext): Promise<string> {
  seededWorkspaceId ??= createWorkspaceWithTasks(request);
  return seededWorkspaceId;
}

// Names double as the directory names under <tmpdir>/projects, which the screenshot config clears
// before each run (see DEMO_WORKSPACE_DIRS there): keep the two lists in step.
async function createWorkspace(request: APIRequestContext, name: string, directoryName: string) {
  return post(request, '/api/v1/workspaces', { name, locationRoot: 'temporary', directoryName });
}

async function createTasks(request: APIRequestContext, workspaceId: string, titles: string[]) {
  const tasks = [];
  for (const title of titles) {
    tasks.push(await post(request, '/api/v1/tasks', { title, workspaceId, assignedTo: 'agent' }));
  }
  return tasks;
}

async function createWorkspaceWithTasks(request: APIRequestContext): Promise<string> {
  const ws = await createWorkspace(request, 'Homelab Ops', 'homelab-ops');
  const tasks = await createTasks(request, ws.id, [
    'Review UPS battery runtime',
    'Rotate the NAS backup drives',
    'Write up the new VLAN layout',
    'Check certificate expiry dates',
  ]);
  // One task in flight, so the board shows more than a single lane.
  const patch = await request.patch(`/api/v1/tasks/${tasks[0].id}`, {
    data: { status: 'running' },
  });
  if (!patch.ok()) throw new Error(`PATCH task failed: ${patch.status()}`);

  // Two more workspaces so the list page is not a single row.
  const garden = await createWorkspace(request, 'Garden Sensors', 'garden-sensors');
  await createTasks(request, garden.id, ['Calibrate the soil probes', 'Add a rain gauge reading']);
  const media = await createWorkspace(request, 'Media Server', 'media-server');
  await createTasks(request, media.id, ['Move the photo library to the new volume']);
  return ws.id as string;
}

export async function seedDashboard(request: APIRequestContext): Promise<void> {
  await post(request, '/api/v1/dashboards/default/widgets', {
    type: 'markdown',
    title: 'Today',
    content:
      '- Backups finished at 02:14\n- Garden sensors: soil dry, watering advised\n- 2 tasks waiting on you',
  });
  await post(request, '/api/v1/dashboards/default/widgets', {
    type: 'big-number',
    title: 'Backups this month',
    value: 28,
  });
  await post(request, '/api/v1/dashboards/default/widgets', {
    type: 'line-graph',
    title: 'Soil moisture',
    data: 'label,value\nMon,41\nTue,38\nWed,35\nThu,52\nFri,47\nSat,43\nSun,39',
  });
  await post(request, '/api/v1/dashboards/default/widgets', {
    type: 'pie-graph',
    title: 'Storage by use',
    data: 'label,value\nBackups,48\nMedia,31\nDocuments,14\nOther,7',
  });
}

// Tasks with no workspace, for the Inbox page. Seeded once per run.
let seededInbox: Promise<void> | undefined;

export function seedInboxTasks(request: APIRequestContext): Promise<void> {
  seededInbox ??= (async () => {
    const soon = new Date(Date.now() + 2 * 86_400_000).toISOString();
    await post(request, '/api/v1/tasks', {
      title: 'Renew the domain name',
      assignedTo: 'user',
      dueAt: soon,
    });
    await post(request, '/api/v1/tasks', {
      title: 'Summarise this week’s backup logs',
      assignedTo: 'agent',
    });
    await post(request, '/api/v1/tasks', {
      title: 'Look into a quieter fan for the NAS',
      assignedTo: 'user',
    });
  })();
  return seededInbox;
}

// One task running and one queued, so Monitoring's Task Queue has more than one row.
let seededQueue: Promise<void> | undefined;

export function seedQueuedTask(request: APIRequestContext, workspaceId: string): Promise<void> {
  seededQueue ??= (async () => {
    const task = await post(request, '/api/v1/tasks', {
      title: 'Rotate the NAS backup drives',
      workspaceId,
      assignedTo: 'agent',
    });
    const patch = await request.patch(`/api/v1/tasks/${task.id}`, { data: { status: 'ready' } });
    if (!patch.ok()) throw new Error(`PATCH task failed: ${patch.status()}`);
  })();
  return seededQueue;
}
