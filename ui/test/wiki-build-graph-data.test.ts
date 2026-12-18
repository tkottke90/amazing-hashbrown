import {
  buildGraphData,
  computeDomainAnchors,
  nodeRadius,
  NODE_RADIUS_MAX,
  NODE_RADIUS_MIN,
  type D3Edge,
} from '@/pages/wiki/build-graph-data';
import type { GraphNode, GraphEdge } from '@/services/wiki-api';

const DOMAIN_A = 'domain-a';
const DOMAIN_B = 'domain-b';

// Ids follow the real `${wikiId}:${pageStem}` namespacing buildGraph()
// produces — n2 -> n3 and n1 -> n3 are cross-wiki edges (differing domainId
// at each endpoint), same shape a real cross-wiki reference produces.
const nodes: GraphNode[] = [
  { id: 'domain-a:n1', title: 'Node 1', type: 'concept', tags: [], domainId: DOMAIN_A },
  { id: 'domain-a:n2', title: 'Node 2', type: 'concept', tags: [], domainId: DOMAIN_A },
  { id: 'domain-b:n3', title: 'Node 3', type: 'concept', tags: [], domainId: DOMAIN_B },
];

const edges: GraphEdge[] = [
  { source: 'domain-a:n1', target: 'domain-a:n2', type: 'references', domainId: DOMAIN_A },
  { source: 'domain-a:n2', target: 'domain-b:n3', type: 'contradicts', domainId: DOMAIN_B },
  { source: 'domain-a:n1', target: 'domain-b:n3', type: 'derived_from', domainId: DOMAIN_A },
];

const ALL_DOMAINS = new Set([DOMAIN_A, DOMAIN_B]);

/** Simulates the mutation d3-force's forceLink performs in place on the
 * edges it's given: replaces the string source/target ids with plain
 * node-shaped objects. Used to prove buildGraphData's clones can be
 * mutated without corrupting the caller's original edges array. */
function simulateForceLinkMutation(mutableEdges: D3Edge[]): void {
  for (const e of mutableEdges) {
    // @ts-expect-error -- intentionally violating the string-typed contract,
    // mirroring what d3-force does to the objects it's given.
    e.source = { id: e.source };
    // @ts-expect-error -- see above.
    e.target = { id: e.target };
  }
}

describe('buildGraphData', () => {
  it('returns edges that are distinct object references from the input array [unit]', () => {
    const result = buildGraphData(nodes, edges, ALL_DOMAINS);

    for (const returnedEdge of result.edges) {
      const original = edges.find(
        (e) => e.source === returnedEdge.source && e.target === returnedEdge.target,
      );
      expect(original).toBeDefined();
      expect(returnedEdge).not.toBe(original);
    }
  });

  it('does not leak mutation of a returned edge back into the original input array [unit]', () => {
    const result = buildGraphData(nodes, edges, ALL_DOMAINS);
    simulateForceLinkMutation(result.edges);

    for (const original of edges) {
      expect(typeof original.source).toBe('string');
      expect(typeof original.target).toBe('string');
    }
  });

  it('excludes derived_from edges from the returned edge set [unit]', () => {
    const result = buildGraphData(nodes, edges, ALL_DOMAINS);

    expect(result.edges.some((e) => e.type === 'derived_from')).toBe(false);
    expect(result.edges).toHaveLength(2);
  });

  it('excludes edges referencing a node filtered out by domain [unit]', () => {
    const result = buildGraphData(nodes, edges, new Set([DOMAIN_A]));

    expect(result.nodes.map((n) => n.id).sort()).toEqual(['domain-a:n1', 'domain-a:n2']);
    // n1 -> n2 (references) survives, since both endpoints stay visible.
    // n2 -> n3 (contradicts) and n1 -> n3 (derived_from) are excluded because
    // n3's domain is disabled.
    expect(result.edges).toHaveLength(1);
    expect(result.edges[0]).toMatchObject({ source: 'domain-a:n1', target: 'domain-a:n2' });
  });

  it('computes edgeCount per node correctly, including derived_from edges [unit]', () => {
    const result = buildGraphData(nodes, edges, ALL_DOMAINS);
    const edgeCountById = new Map(result.nodes.map((n) => [n.id, n.edgeCount]));

    // edgeCount is computed from all domain-matched edges, including
    // derived_from ones (they still affect radius scaling), even though
    // derived_from edges are excluded from the rendered/returned edge set.
    // n1: references (n1-n2) + derived_from (n1-n3) = 2
    expect(edgeCountById.get('domain-a:n1')).toBe(2);
    // n2: references (as target) + contradicts (as source) = 2
    expect(edgeCountById.get('domain-a:n2')).toBe(2);
    // n3: contradicts (as target) + derived_from (as target) = 2
    expect(edgeCountById.get('domain-b:n3')).toBe(2);
  });

  it('returns correct, non-empty edges across repeated calls simulating a tab-switch remount [unit]', () => {
    const first = buildGraphData(nodes, edges, ALL_DOMAINS);
    simulateForceLinkMutation(first.edges);

    // A remount re-runs buildGraphData against the same underlying arrays.
    const second = buildGraphData(nodes, edges, ALL_DOMAINS);

    expect(second.edges).toHaveLength(2);
    for (const e of second.edges) {
      expect(typeof e.source).toBe('string');
      expect(typeof e.target).toBe('string');
    }
  });

  it('includes a cross-wiki edge (differing domainId at each endpoint) when both domains are enabled [unit]', () => {
    const result = buildGraphData(nodes, edges, ALL_DOMAINS);

    expect(result.edges.some((e) => e.source === 'domain-a:n2' && e.target === 'domain-b:n3')).toBe(
      true,
    );
  });

  it('returns correct edges across a visibility toggle off then back on [unit]', () => {
    const before = buildGraphData(nodes, edges, ALL_DOMAINS);
    simulateForceLinkMutation(before.edges);

    const toggledOff = buildGraphData(nodes, edges, new Set([DOMAIN_A]));
    expect(toggledOff.edges).toHaveLength(1);

    const toggledBackOn = buildGraphData(nodes, edges, ALL_DOMAINS);
    expect(toggledBackOn.edges).toHaveLength(2);
    for (const e of toggledBackOn.edges) {
      expect(typeof e.source).toBe('string');
      expect(typeof e.target).toBe('string');
    }
  });
});

describe('buildGraphData focus mode', () => {
  // Local fixtures — deliberately separate from the module-level nodes/edges
  // above so the existing count assertions stay untouched. Adds an
  // unconnected node and mirrors the real cross-wiki edge shape.
  const fNodes: GraphNode[] = [
    { id: 'domain-a:n1', title: 'Node 1', type: 'concept', tags: [], domainId: DOMAIN_A },
    { id: 'domain-a:n2', title: 'Node 2', type: 'concept', tags: [], domainId: DOMAIN_A },
    { id: 'domain-b:n3', title: 'Node 3', type: 'concept', tags: [], domainId: DOMAIN_B },
    { id: 'domain-a:n4', title: 'Node 4', type: 'concept', tags: [], domainId: DOMAIN_A }, // unconnected
  ];
  const fEdges: GraphEdge[] = [
    { source: 'domain-a:n1', target: 'domain-a:n2', type: 'references', domainId: DOMAIN_A },
    { source: 'domain-a:n2', target: 'domain-b:n3', type: 'contradicts', domainId: DOMAIN_B },
    { source: 'domain-a:n1', target: 'domain-b:n3', type: 'derived_from', domainId: DOMAIN_A },
  ];
  const ALL = new Set([DOMAIN_A, DOMAIN_B]);
  const idsOf = (r: { nodes: { id: string }[] }) => r.nodes.map((n) => n.id).sort();

  it('shows only pins and one-hop neighbours, excluding unconnected nodes [unit]', () => {
    const result = buildGraphData(fNodes, fEdges, ALL, new Set(['domain-a:n2']));
    expect(idsOf(result)).toEqual(['domain-a:n1', 'domain-a:n2', 'domain-b:n3']); // n4 hidden
  });

  it('keeps neighbour-to-neighbour edges when both endpoints are visible [unit]', () => {
    const result = buildGraphData(fNodes, fEdges, ALL, new Set(['domain-a:n1']));
    // n2 -> n3 has no pinned endpoint but both are visible.
    expect(result.edges.some((e) => e.source === 'domain-a:n2' && e.target === 'domain-b:n3')).toBe(
      true,
    );
  });

  it('keeps returned edges clone-safe under forceLink mutation in focus mode [unit]', () => {
    const first = buildGraphData(fNodes, fEdges, ALL, new Set(['domain-a:n1']));
    simulateForceLinkMutation(first.edges);
    const second = buildGraphData(fNodes, fEdges, ALL, new Set(['domain-a:n1']));
    for (const e of second.edges) {
      expect(typeof e.source).toBe('string');
      expect(typeof e.target).toBe('string');
    }
  });

  it('falls back to the full graph when no pin survives the domain filter [unit]', () => {
    const focused = buildGraphData(fNodes, fEdges, new Set([DOMAIN_A]), new Set(['domain-b:n3']));
    expect(focused).toEqual(buildGraphData(fNodes, fEdges, new Set([DOMAIN_A])));
  });

  it('does not pull in a neighbour whose domain is disabled [unit]', () => {
    const result = buildGraphData(fNodes, fEdges, new Set([DOMAIN_A]), new Set(['domain-a:n1']));
    expect(idsOf(result)).toEqual(['domain-a:n1', 'domain-a:n2']); // n3 stays hidden
    expect(result.edges).toHaveLength(1);
  });

  it('keeps derived_from edges hidden while in focus mode [unit]', () => {
    const result = buildGraphData(fNodes, fEdges, ALL, new Set(['domain-a:n1']));
    expect(result.edges.some((e) => e.type === 'derived_from')).toBe(false);
  });

  it('computes edgeCount from the visible subgraph so radii scale to it [unit]', () => {
    const result = buildGraphData(fNodes, fEdges, new Set([DOMAIN_A]), new Set(['domain-a:n1']));
    const edgeCountById = new Map(result.nodes.map((n) => [n.id, n.edgeCount]));
    expect(edgeCountById.get('domain-a:n1')).toBe(1); // derived_from to hidden n3 not counted
    expect(edgeCountById.get('domain-a:n2')).toBe(1);
  });

  it('treats an empty focus set as no focus [unit]', () => {
    expect(buildGraphData(fNodes, fEdges, ALL, new Set())).toEqual(
      buildGraphData(fNodes, fEdges, ALL),
    );
  });
});

describe('nodeRadius', () => {
  it('returns the minimum radius for a node with no edges', () => {
    expect(nodeRadius(0, 5)).toBe(NODE_RADIUS_MIN);
  });

  it('returns the maximum radius for the most-connected node', () => {
    expect(nodeRadius(5, 5)).toBe(NODE_RADIUS_MAX);
  });

  it('interpolates linearly between the min and max radius', () => {
    expect(nodeRadius(2, 4)).toBeCloseTo(
      NODE_RADIUS_MIN + 0.5 * (NODE_RADIUS_MAX - NODE_RADIUS_MIN),
    );
  });
});

describe('computeDomainAnchors', () => {
  it('anchors a single domain at the canvas center', () => {
    const anchors = computeDomainAnchors(['only'], 800, 600);
    expect(anchors.get('only')).toEqual({ x: 400, y: 300 });
  });

  it('returns a distinct anchor point per domain for multiple domains', () => {
    const anchors = computeDomainAnchors(['a', 'b', 'c'], 800, 600);
    expect(anchors.size).toBe(3);
    const points = [anchors.get('a')!, anchors.get('b')!, anchors.get('c')!];
    // All distinct points, and none sitting exactly on the shared center.
    const unique = new Set(points.map((p) => `${p.x},${p.y}`));
    expect(unique.size).toBe(3);
    for (const p of points) {
      expect(p.x === 400 && p.y === 300).toBe(false);
    }
  });

  it('returns an empty map for no domains', () => {
    expect(computeDomainAnchors([], 800, 600).size).toBe(0);
  });
});
