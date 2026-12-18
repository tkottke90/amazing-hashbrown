import { useEffect, useRef } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import * as d3Force from 'd3-force';
import * as d3Selection from 'd3-selection';
import * as d3Zoom from 'd3-zoom';
import * as d3Drag from 'd3-drag';
import type { D3ZoomEvent } from 'd3-zoom';
import { LocateFixed, PinOff } from 'lucide-preact';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  graphData,
  enabledDomainIds,
  domains,
  loadPage,
  pinnedNodeIds,
  togglePin,
  clearPins,
} from '@/pages/wiki/use-wiki';
import {
  buildGraphData,
  computeDomainAnchors,
  nodeRadius,
  type D3Node,
  type D3Edge,
} from './build-graph-data';
import { getDomainColor } from './domain-filter';
import { GRAPH_SCALE_EXTENT, circleBounds, computeFitTransform } from './fit-transform';

// ---- Hover card ----

interface HoveredNode {
  node: D3Node;
  x: number;
  y: number;
}

interface Props {
  onOpenInEditor: (domainId: string, filename: string) => void;
}

/** The `${wikiId}:${pageStem}` prefix an edge endpoint's id carries — read
 * off the raw string id, since this is only ever evaluated before
 * forceLink mutates source/target into node object references. */
function endpointWikiId(endpoint: D3Edge['source']): string {
  const id = typeof endpoint === 'string' ? endpoint : (endpoint as D3Node).id;
  return id.split(':')[0] ?? id;
}

function isCrossWikiEdge(d: D3Edge): boolean {
  return endpointWikiId(d.source) !== endpointWikiId(d.target);
}

// Position cache for rebuild softening (issue #170): node positions from
// the last effect teardown, keyed by node id. Module-level so it outlives
// GraphView unmount — returning from the Document view re-mounts the graph
// in place instead of re-scattering. Never cleared wholesale; stale ids
// are pruned at seed time.
const positionCache = new Map<string, { x: number; y: number }>();

export function GraphView({ onOpenInEditor }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const hoveredNode = useSignal<HoveredNode | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Set by the render effect so the Recenter button always acts on what's
  // currently drawn (the nodes, zoom behaviour and radii of the last render).
  const recenterRef = useRef<(() => void) | null>(null);
  const hasNodes = useSignal(false);
  const focusActive = useSignal(false);
  const wasFocusActiveRef = useRef(false);

  function cancelClose() {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }

  function scheduleClose() {
    closeTimerRef.current = setTimeout(() => {
      hoveredNode.value = null;
    }, 200);
  }

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;

    const enabled = enabledDomainIds.value;
    const pinned = pinnedNodeIds.value;
    const domainList = domains.value;

    // Build domain → color index map
    const domainColorIndex = new Map<string, number>(domainList.map((d, i) => [d.id, i]));

    const { nodes, edges: visibleEdges } = buildGraphData(
      graphData.value.nodes,
      graphData.value.edges,
      enabled,
      pinned,
    );
    const maxEdges = Math.max(1, ...nodes.map((n) => n.edgeCount ?? 0));

    // Seed node positions from the cache so rebuilds don't re-scatter the
    // layout (issue #170).
    const byId = new Map(nodes.map((n) => [n.id, n]));
    let knownPositions = 0;
    for (const n of nodes) {
      const cached = positionCache.get(n.id);
      if (cached) {
        n.x = cached.x;
        n.y = cached.y;
        knownPositions++;
      }
    }
    // Newly-visible neighbours seed at their first pinned parent's position +
    // 2× the new node's radius at a fixed angle — deterministic, no scatter.
    const SEED_ANGLE = Math.PI / 4;
    for (const e of visibleEdges) {
      const pairs: Array<[string, string]> = [
        [e.source as string, e.target as string],
        [e.target as string, e.source as string],
      ];
      for (const [parentId, childId] of pairs) {
        const parent = byId.get(parentId);
        const child = byId.get(childId);
        if (!pinned.has(parentId) || !parent || parent.x == null || parent.y == null) continue;
        if (!child || child.x != null) continue;
        const r = nodeRadius(child.edgeCount ?? 0, maxEdges);
        child.x = parent.x + 2 * r * Math.cos(SEED_ANGLE);
        child.y = parent.y + 2 * r * Math.sin(SEED_ANGLE);
        knownPositions++;
      }
    }
    // Prune ids no longer in the graph (deleted doc / re-ingest).
    const currentIds = new Set(nodes.map((n) => n.id));
    for (const id of [...positionCache.keys()]) {
      if (!currentIds.has(id)) positionCache.delete(id);
    }

    // Clear previous render
    const sel = d3Selection.select(svg);
    sel.selectAll('*').remove();

    const width = svg.clientWidth || 800;
    const height = svg.clientHeight || 600;

    // One anchor point per visible domain, arranged on a circle — a single
    // enabled domain anchors at the canvas center (matching the old global
    // forceCenter), so single-wiki views render unchanged.
    const anchors = computeDomainAnchors(
      domainList.filter((d) => enabled.has(d.id)).map((d) => d.id),
      width,
      height,
    );

    // Arrow markers
    const defs = sel.append('defs');
    const markers = [
      { id: 'arrow-ref', color: '#94a3b8' },
      { id: 'arrow-con', color: '#ef4444' },
      { id: 'arrow-cross', color: '#0ea5e9' },
    ];
    for (const { id, color } of markers) {
      defs
        .append('marker')
        .attr('id', id)
        .attr('viewBox', '0 -5 10 10')
        .attr('refX', 20)
        .attr('refY', 0)
        .attr('markerWidth', 6)
        .attr('markerHeight', 6)
        .attr('orient', 'auto')
        .append('path')
        .attr('d', 'M0,-5L10,0L0,5')
        .attr('fill', color);
    }

    const g = sel.append('g');

    // Zoom
    const zoom = d3Zoom
      .zoom<SVGSVGElement, unknown>()
      .scaleExtent(GRAPH_SCALE_EXTENT)
      .on('zoom', (event: D3ZoomEvent<SVGSVGElement, unknown>) => {
        g.attr('transform', String(event.transform));
      });
    sel.call(zoom);

    // Edges
    const linkSel = g
      .append('g')
      .attr('class', 'edges')
      .attr('data-testid', 'graph-edges')
      .selectAll<SVGLineElement, D3Edge>('line')
      .data(visibleEdges)
      .enter()
      .append('line')
      .attr('stroke', (d: D3Edge) => {
        if (isCrossWikiEdge(d)) return '#0ea5e9';
        return d.type === 'contradicts' ? '#ef4444' : '#94a3b8';
      })
      .attr('stroke-width', 1.5)
      .attr('stroke-dasharray', (d: D3Edge) => (d.type === 'contradicts' ? '4 3' : 'none'))
      .attr('marker-end', (d: D3Edge) => {
        if (isCrossWikiEdge(d)) return 'url(#arrow-cross)';
        return d.type === 'contradicts' ? 'url(#arrow-con)' : 'url(#arrow-ref)';
      });

    // Nodes
    const nodeSel = g
      .append('g')
      .attr('class', 'nodes')
      .attr('data-testid', 'graph-nodes')
      .selectAll<SVGCircleElement, D3Node>('circle')
      .data(nodes)
      .enter()
      .append('circle')
      .attr('r', (d: D3Node) => nodeRadius(d.edgeCount ?? 0, maxEdges))
      .attr('fill', (d: D3Node) => {
        const idx = domainColorIndex.get(d.domainId) ?? 0;
        return getDomainColor(idx);
      })
      .style('stroke', (d: D3Node) =>
        pinned.has(d.id) ? 'var(--color-primary)' : d.contested ? 'currentColor' : 'none',
      )
      .style('stroke-width', (d: D3Node) =>
        pinned.has(d.id) ? '3px' : d.contested ? '2px' : '0px',
      )
      .style('stroke-dasharray', (d: D3Node) => (!pinned.has(d.id) && d.contested ? '4 2' : 'none'))
      .attr('cursor', 'pointer')
      .on('mouseenter', (event: MouseEvent, d: D3Node) => {
        cancelClose();
        const rect = svg.getBoundingClientRect();
        hoveredNode.value = {
          node: d,
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
      })
      .on('mouseleave', () => {
        scheduleClose();
      });

    // Drag
    const drag = d3Drag
      .drag<SVGCircleElement, D3Node>()
      .on('start', (event: d3Drag.D3DragEvent<SVGCircleElement, D3Node, D3Node>, d: D3Node) => {
        if (!event.active) simulation.alphaTarget(0.3).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event: d3Drag.D3DragEvent<SVGCircleElement, D3Node, D3Node>, d: D3Node) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event: d3Drag.D3DragEvent<SVGCircleElement, D3Node, D3Node>, d: D3Node) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });

    nodeSel.call(drag);

    // Force simulation
    const simulation = d3Force
      .forceSimulation<D3Node>(nodes)
      .force(
        'link',
        d3Force
          .forceLink<D3Node, D3Edge>(visibleEdges)
          .id((d: D3Node) => d.id)
          .distance(80),
      )
      .force('charge', d3Force.forceManyBody<D3Node>().strength(-200))
      .force(
        'collide',
        d3Force.forceCollide<D3Node>((d) => nodeRadius(d.edgeCount ?? 0, maxEdges) + 2),
      )
      .force(
        'x',
        d3Force.forceX<D3Node>((d) => anchors.get(d.domainId)?.x ?? width / 2).strength(0.08),
      )
      .force(
        'y',
        d3Force.forceY<D3Node>((d) => anchors.get(d.domainId)?.y ?? height / 2).strength(0.08),
      )
      .on('tick', () => {
        linkSel
          .attr('x1', (d: D3Edge) => (d.source as D3Node).x ?? 0)
          .attr('y1', (d: D3Edge) => (d.source as D3Node).y ?? 0)
          .attr('x2', (d: D3Edge) => (d.target as D3Node).x ?? 0)
          .attr('y2', (d: D3Edge) => (d.target as D3Node).y ?? 0);

        nodeSel.attr('cx', (d: D3Node) => d.x ?? 0).attr('cy', (d: D3Node) => d.y ?? 0);
      });

    // Zoom-to-fit for the Recenter button. The graph deliberately ignores
    // container resizes (no redraw while panels are dragged), so this is the
    // manual way back after resizing, panning or zooming away. Going through
    // zoom.transform keeps d3-zoom's internal state in sync, so the next
    // wheel/drag continues from the fitted view.
    // Gentle restart when every node starts from a known position: the layout
    // is already correct and only needs to settle (issue #170).
    if (nodes.length > 0 && knownPositions === nodes.length) {
      simulation.alpha(0.3);
    }

    hasNodes.value = nodes.length > 0;
    const fitToNodes = () => {
      const bounds = circleBounds(
        nodes.map((n) => ({
          x: n.x ?? 0,
          y: n.y ?? 0,
          r: nodeRadius(n.edgeCount ?? 0, maxEdges),
        })),
      );
      if (!bounds) return;
      const { k, x, y } = computeFitTransform({
        bounds,
        width: svg.clientWidth || 800,
        height: svg.clientHeight || 600,
      });
      sel.call(zoom.transform, d3Zoom.zoomIdentity.translate(x, y).scale(k));
    };
    recenterRef.current = fitToNodes;

    // Focus engaged or cleared: settle synchronously, then fit instantly —
    // no animation (spec decision). 30 ticks is a chosen constant; alpha
    // decays ~2.3%/tick so this gets most of the way without a visible hitch.
    const nowFocusActive = nodes.some((n) => pinned.has(n.id));
    if (nowFocusActive !== wasFocusActiveRef.current) {
      wasFocusActiveRef.current = nowFocusActive;
      for (let i = 0; i < 30; i++) simulation.tick();
      fitToNodes();
    }
    focusActive.value = nowFocusActive;

    return () => {
      for (const n of nodes) {
        if (n.x != null && n.y != null) positionCache.set(n.id, { x: n.x, y: n.y });
      }
      simulation.stop();
      cancelClose();
      recenterRef.current = null;
    };
  }, [graphData.value, enabledDomainIds.value, pinnedNodeIds.value]);

  const hovered = hoveredNode.value;

  return (
    <div class="relative h-full w-full">
      <svg ref={svgRef} class="h-full w-full" />

      {hovered && (
        <div
          class="absolute z-10 w-56 rounded-lg border border-border bg-card p-3 shadow-lg text-sm"
          style={{
            left: Math.min(hovered.x + 12, window.innerWidth - 250),
            top: Math.max(hovered.y - 12, 8),
          }}
          onMouseEnter={cancelClose}
          onMouseLeave={scheduleClose}
        >
          <div class="font-semibold text-foreground truncate">{hovered.node.title}</div>
          <div class="mt-1 flex flex-wrap gap-1 text-xs text-muted-foreground">
            <span class="rounded bg-muted px-1.5 py-0.5">{hovered.node.type}</span>
            <span class="rounded bg-muted px-1.5 py-0.5">{hovered.node.domainId}</span>
            {hovered.node.confidence && (
              <span class="rounded bg-muted px-1.5 py-0.5">{hovered.node.confidence}</span>
            )}
            {hovered.node.contested && (
              <span class="rounded bg-destructive/20 px-1.5 py-0.5 text-destructive">
                contested
              </span>
            )}
          </div>
          {hovered.node.tags.length > 0 && (
            <div class="mt-1.5 flex flex-wrap gap-1 text-xs text-muted-foreground">
              {hovered.node.tags.slice(0, 4).map((tag) => (
                <span key={tag} class="rounded-full border border-border px-1.5 py-0.5">
                  {tag}
                </span>
              ))}
            </div>
          )}
          <div class="mt-2 flex gap-1.5">
            <button
              type="button"
              class="flex-1 rounded border border-border px-2 py-1 text-xs text-foreground transition-colors hover:bg-muted"
              onClick={() => {
                cancelClose();
                togglePin(hovered.node.id);
                hoveredNode.value = null;
              }}
            >
              {pinnedNodeIds.value.has(hovered.node.id) ? 'Unpin' : 'Pin'}
            </button>
            <button
              type="button"
              class="flex-1 rounded bg-primary px-2 py-1 text-xs text-primary-foreground hover:bg-primary/90 transition-colors"
              onClick={() => {
                cancelClose();
                hoveredNode.value = null;
                onOpenInEditor(
                  hovered.node.domainId,
                  hovered.node.id.slice(hovered.node.domainId.length + 1),
                );
              }}
            >
              Open in editor
            </button>
          </div>
        </div>
      )}

      {focusActive.value && (
        <Tooltip>
          <TooltipTrigger
            type="button"
            aria-label="Clear focus"
            onClick={() => clearPins()}
            className="absolute bottom-3 right-14 z-10 flex items-center justify-center rounded border border-border bg-background p-1.5 text-muted-foreground shadow-sm transition-colors hover:text-foreground"
          >
            <PinOff className="size-4" />
          </TooltipTrigger>
          <TooltipContent>Clear focus — {pinnedNodeIds.value.size} pinned</TooltipContent>
        </Tooltip>
      )}

      <Tooltip>
        <TooltipTrigger
          type="button"
          aria-label="Recenter graph"
          disabled={!hasNodes.value}
          onClick={() => recenterRef.current?.()}
          className="absolute bottom-3 right-3 z-10 flex items-center justify-center rounded border border-border bg-background p-1.5 text-muted-foreground shadow-sm transition-colors hover:text-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          <LocateFixed className="size-4" />
        </TooltipTrigger>
        <TooltipContent>Recenter graph</TooltipContent>
      </Tooltip>

      {graphData.value.nodes.length === 0 && (
        <div class="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">
          No pages yet. Use the chat to add content to the wiki.
        </div>
      )}
    </div>
  );
}
