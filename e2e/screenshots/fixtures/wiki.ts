import type { Page, Route } from '@playwright/test';

// Mocked wiki graph, following e2e/tests/wiki-graph.spec.ts and 005-WikiUpdateResourceCard.spec.ts.

const HOMELAB = { id: 'homelab', domain: 'Homelab', tags: [] };
const PROJECTS = { id: 'projects', domain: 'Projects', tags: [] };

// One list of pages feeds the graph, the Document-view sidebar and the page body, so the three
// screenshots can't drift apart.
interface DemoPage {
  domainId: string;
  file: string;
  title: string;
  type: 'entity' | 'concept';
}

const PAGES: DemoPage[] = [
  { domainId: 'homelab', file: 'entities/router.md', title: 'Router', type: 'entity' },
  { domainId: 'homelab', file: 'entities/nas.md', title: 'NAS', type: 'entity' },
  { domainId: 'homelab', file: 'entities/vlans.md', title: 'VLANs', type: 'concept' },
  { domainId: 'homelab', file: 'entities/dns.md', title: 'DNS', type: 'concept' },
  { domainId: 'homelab', file: 'entities/backups.md', title: 'Backups', type: 'concept' },
  { domainId: 'homelab', file: 'entities/ups.md', title: 'UPS', type: 'entity' },
  {
    domainId: 'projects',
    file: 'entities/garden-sensors.md',
    title: 'Garden sensors',
    type: 'entity',
  },
  { domainId: 'projects', file: 'entities/mqtt.md', title: 'MQTT', type: 'concept' },
];

// [from, to] pairs of page files within one domain. Each is a [[wikilink]] in the "from" page.
const LINKS: Array<[domainId: string, from: string, to: string]> = [
  ['homelab', 'entities/router.md', 'entities/vlans.md'],
  ['homelab', 'entities/router.md', 'entities/dns.md'],
  ['homelab', 'entities/nas.md', 'entities/backups.md'],
  ['homelab', 'entities/nas.md', 'entities/ups.md'],
  ['homelab', 'entities/router.md', 'entities/nas.md'],
  ['projects', 'entities/garden-sensors.md', 'entities/mqtt.md'],
];

const titleOf = (domainId: string, file: string) =>
  PAGES.find((p) => p.domainId === domainId && p.file === file)?.title ?? file;

const graph = {
  nodes: PAGES.map((p) => ({
    id: `${p.domainId}:${p.file}`,
    title: p.title,
    type: p.type,
    tags: [],
    domainId: p.domainId,
  })),
  edges: LINKS.map(([domainId, from, to]) => ({
    source: `${domainId}:${from}`,
    target: `${domainId}:${to}`,
    type: 'references',
    domainId,
  })),
};

const get = (page: Page, pattern: string, json: unknown) =>
  page.route(pattern, async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    return route.fulfill({ json });
  });

export async function mockWikiGraph(page: Page): Promise<void> {
  await get(page, '**/api/v1/wiki/domains', [HOMELAB, PROJECTS]);
  await get(page, '**/api/v1/wiki/graph', graph);
}

export const ROUTER_PAGE_ROUTE = `/wiki?view=document&domain=homelab&page=${encodeURIComponent('entities/router.md')}`;

/** The Router page, with the same three links the graph draws out of the Router dot. */
export async function mockWikiDocument(page: Page): Promise<void> {
  await mockWikiGraph(page);
  const homelab = PAGES.filter((p) => p.domainId === 'homelab');
  await get(
    page,
    '**/api/v1/wiki/domains/homelab/pages',
    homelab.map((p) => ({ filename: p.file, title: p.title, type: p.type, tags: [] })),
  );

  const related = LINKS.filter(([d, from]) => d === 'homelab' && from === 'entities/router.md');
  const token = (to: string) => `[[${to.replace(/\.md$/, '')}|${titleOf('homelab', to)}]]`;
  // Same substitution the API returns: raw [[token]] -> a markdown link into the Document view.
  const links = Object.fromEntries(
    related.map(([, , to]) => [
      token(to),
      `[${titleOf('homelab', to)}](/wiki?view=document&domain=homelab&page=${encodeURIComponent(to)})`,
    ]),
  );
  const content = [
    'The home router and the gateway for every device in the house. It runs the DHCP server and forwards DNS queries.',
    '',
    '## Network layout',
    '',
    'The lab sits on its own VLAN, separate from the family devices. Only the NAS is reachable from both.',
    '',
    '## Related Pages',
    '',
    ...related.map(([, , to]) => `- ${token(to)}`),
  ].join('\n');

  await get(page, '**/api/v1/wiki/domains/homelab/pages/entities/router.md', {
    filename: 'entities/router.md',
    title: 'Router',
    type: 'entity',
    frontmatter: { confidence: 'high' },
    content,
    links,
  });
}
