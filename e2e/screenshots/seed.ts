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

async function createWorkspaceWithTasks(request: APIRequestContext): Promise<string> {
  const ws = await post(request, '/api/v1/workspaces', {
    name: 'Homelab Ops',
    locationRoot: 'temporary',
    // `temporary` workspaces live in the OS temp dir, outside the throwaway config dir, so a fixed
    // directory name would collide with the previous run.
    directoryName: `homelab-ops-${Date.now()}`,
  });
  const titles = [
    'Review UPS battery runtime',
    'Rotate the NAS backup drives',
    'Write up the new VLAN layout',
    'Check certificate expiry dates',
  ];
  const tasks = [];
  for (const title of titles) {
    tasks.push(
      await post(request, '/api/v1/tasks', { title, workspaceId: ws.id, assignedTo: 'agent' }),
    );
  }
  // One task in flight, so the board shows more than a single lane.
  const patch = await request.patch(`/api/v1/tasks/${tasks[0].id}`, {
    data: { status: 'running' },
  });
  if (!patch.ok()) throw new Error(`PATCH task failed: ${patch.status()}`);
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
