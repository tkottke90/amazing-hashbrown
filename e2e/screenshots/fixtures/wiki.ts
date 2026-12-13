import type { Page, Route } from '@playwright/test';

// Mocked wiki graph, following e2e/tests/wiki-graph.spec.ts and 005-WikiUpdateResourceCard.spec.ts.

const HOMELAB = { id: 'homelab', domain: 'Homelab', tags: [] };
const PROJECTS = { id: 'projects', domain: 'Projects', tags: [] };

const node = (domainId: string, file: string, title: string, type: string) => ({
  id: `${domainId}:${file}`,
  title,
  type,
  tags: [],
  domainId,
});
const edge = (domainId: string, from: string, to: string) => ({
  source: `${domainId}:${from}`,
  target: `${domainId}:${to}`,
  type: 'references',
  domainId,
});

const graph = {
  nodes: [
    node('homelab', 'entities/router.md', 'Router', 'entity'),
    node('homelab', 'entities/nas.md', 'NAS', 'entity'),
    node('homelab', 'entities/vlans.md', 'VLANs', 'concept'),
    node('homelab', 'entities/dns.md', 'DNS', 'concept'),
    node('homelab', 'entities/backups.md', 'Backups', 'concept'),
    node('homelab', 'entities/ups.md', 'UPS', 'entity'),
    node('projects', 'entities/garden-sensors.md', 'Garden sensors', 'entity'),
    node('projects', 'entities/mqtt.md', 'MQTT', 'concept'),
  ],
  edges: [
    edge('homelab', 'entities/router.md', 'entities/vlans.md'),
    edge('homelab', 'entities/router.md', 'entities/dns.md'),
    edge('homelab', 'entities/nas.md', 'entities/backups.md'),
    edge('homelab', 'entities/nas.md', 'entities/ups.md'),
    edge('homelab', 'entities/router.md', 'entities/nas.md'),
    edge('projects', 'entities/garden-sensors.md', 'entities/mqtt.md'),
  ],
};

export async function mockWikiGraph(page: Page): Promise<void> {
  const get = (pattern: string, json: unknown) =>
    page.route(pattern, async (route: Route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      return route.fulfill({ json });
    });
  await get('**/api/v1/wiki/domains', [HOMELAB, PROJECTS]);
  await get('**/api/v1/wiki/graph', graph);
}
