# Graph View Document Pinning & Focus Mode — Design

**Date:** 2026-12-18
**Status:** Approved
**Issue:** [#170 — Enhancement: Add Document Pinning and Focus Mode to Graph View](https://github.com/tkottke90/amazing-hashbrown/issues/170)

---

## 1. Problem

The wiki graph (`ui/src/pages/wiki/graph-view.tsx`) renders every page of every
enabled domain as one force-directed node cloud. As a wiki grows, the full graph
becomes hard to read: there is no way to zero in on a specific document's
relationships, and no way to filter out unrelated structure. The issue asks for
document pinning plus a "focus mode" that reduces the graph to pinned documents
and their immediate connections.

## 2. Decisions (settled during brainstorming)

| Question                      | Decision                                                                                                                                                                                     |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Camera on entering focus mode | Pan/zoom to fit the focused subset (same fit as Recenter)                                                                                                                                    |
| Activation                    | Pinning the first document enters focus mode automatically — no separate toggle                                                                                                              |
| Pin persistence               | Pins are remembered only between the Graph and Document views of the Wiki page. Navigating to any other route, or a full page refresh, clears them. Returning to Graph resumes in focus mode |
| Edge semantics in focus mode  | An edge renders whenever **both** of its endpoints are visible — so two one-hop neighbors that link each other render even though neither is pinned                                          |
| Hover card                    | Card stays as-is (the #111 close-delay pattern); a Pin/Unpin button is added alongside "Open in editor"                                                                                      |
| Exit path                     | A "Clear focus" button next to the Recenter button, rendered only while focus mode is active; clears all pins and refits the full graph                                                      |
| Pin scope                     | Global across all wikis/domains — one shared pin set, not per-wiki                                                                                                                           |
| Architecture                  | Approach A: filter inside `buildGraphData`, with position-seeding to soften re-simulation                                                                                                    |

## 3. State model & focus semantics

### Pin state (in `use-wiki.ts`)

Pin state lives beside the other graph signals:

```ts
export const pinnedNodeIds = signal<Set<string>>(new Set());
export function togglePin(id: string): void; // add/remove, immutable set update
export function clearPins(): void; // empty the set
```

Module-level signals survive the `GraphView`/`DocumentView` unmount — which is
exactly the agreed persistence rule: switching Graph↔Document keeps `WikiView`
mounted, so pins survive and focus resumes on return (the render effect runs on
remount with the surviving pins and re-engages focus). Navigating to any other
route unmounts `WikiView`; a single `useEffect(() => () => clearPins(), [])` in
`index.tsx` clears pins at that point. A page refresh clears naturally because
module state dies with the page. No localStorage — the `readJson`/`writeJson`
utility is deliberately unused here, matching the decision that pins are not
persistent preferences.

The pin set is a plain `Set<string>` of node ids (the `${wikiId}:${pageStem}`
ids `buildGraph()` produces), so scope is inherently global across wikis — no
per-domain keying, per the decision above.

### Filtering (extension of `buildGraphData`)

`buildGraphData(nodes, edges, enabledDomainIds)` gains an optional fourth
parameter:

```ts
buildGraphData(
  nodes: GraphNode[],
  edges: GraphEdge[],
  enabledDomainIds: Set<string>,
  focusIds?: ReadonlySet<string>,
): { nodes: D3Node[]; edges: D3Edge[] };
```

Semantics, in order:

1. Domain filtering happens first (unchanged).
2. If `focusIds` is non-empty, the visible node set is: pinned nodes (within
   the enabled set) **plus** their one-hop neighbors. Neighbors are computed
   from the already domain-filtered graph, so a neighbor in a disabled domain
   does not count and cannot re-surface a hidden domain's content.
3. Edges: kept when both endpoints are visible (see decision table —
   neighbor-to-neighbor edges render; `derived_from` edges stay hidden, as
   today).
4. `edgeCounts` and node radii recompute from the visible set only.
5. **Graceful fallback:** if `focusIds` is non-empty but zero pinned nodes
   survive the enabled-domain filter, the helper returns the full graph —
   focus mode cannot engage on nothing. This matters when the domain filter
   hides every pinned document; re-enabling the domain brings focus back.

The no-`focusIds` call path is byte-for-byte today's behavior, so the existing
`wiki-build-graph-data.test.ts` suite is untouched.

## 4. Component & UI layer (`graph-view.tsx`)

### Hover card

A second button sits alongside "Open in editor": "Pin" or "Unpin" depending on
whether the hovered node's id is in `pinnedNodeIds`. Clicking calls
`togglePin(node.id)`, then closes the card with the same `cancelClose()` +
clear pattern the Open-in-editor button already uses. Card content and the
close-delay behavior are otherwise unchanged.

### Pinned node styling

Pinned nodes get a thicker ring stroke in the theme's primary color. This is
distinct from domain fills (the `getDomainColor` palette) and from the contested
dashed ring, which is unchanged. No new node shapes or badges.

### Focus indicator + clear button

A "Clear focus" button renders in the bottom-right button cluster next to
Recenter — same bordered-icon-button pattern — **only when focus mode is
engaged**. It doubles as the active-mode indicator, with the pin count in its
tooltip (e.g. "Clear focus — 3 pinned"). Engagement is tracked in a
`focusActive` signal set inside the render effect: true iff at least one pinned
id survived filtering, so the Section 3 fallback case correctly shows no
button.

### Camera fit

Fit fires exactly twice:

- when focus **engages** (including the mount-with-pins resume case), and
- when focus is **cleared** (back to the full graph).

Intermediate pin/unpin changes leave the camera alone — Recenter already fits
whatever is drawn, and in focus mode that is naturally the focused subset.
Zoom/pan state itself survives rebuilds (d3-zoom stores its transform on the
`<svg>` element, which `selectAll('*').remove()` does not touch), so the
rebuilds that pin/unpin trigger do not fight the explicit fits. Fits are
instant, matching Recenter — no animation.

### Re-simulation softening (position seeding)

A module-level `Map<nodeId, {x, y}>` in `graph-view.tsx` records last-known
positions at each effect teardown. On rebuild, nodes are seeded from that map:

- known ids keep their previous position,
- newly-visible nodes (unpinned neighbors entering focus) seed at the position
  of their first pinned neighbor (in edge iteration order) plus a small
  deterministic offset — 2 × that node's radius, at a fixed angle — so a
  neighbor with several pinned parents still lands at one well-defined spot,
- unknown nodes fall back to default d3 initialization,

stale ids are pruned, and the simulation starts at reduced alpha (0.3, the
same energy the drag handler uses) when all positions came from the cache. First mount behaves exactly as today. Because
the cache outlives `GraphView` unmount, returning from Documents re-mounts the
graph in place instead of re-scattering — a side benefit beyond focus mode.

No d3 transitions are added; the force layout settling is the visible
transition.

## 5. Edge cases

- **Domain filter hides every pin** → the fallback returns the full graph,
  `focusActive` stays false, no clear button. Indicator and mode stay
  consistent.
- **Unpin while in focus** → the visible set recomputes from the remaining
  pins; removing the last pin takes the fallback path (full graph + camera
  refit).
- **Pinned document deleted / wiki re-ingested while away** → a deleted page's
  id simply stops matching on the next rebuild, so it vanishes from focus
  without error. Stale ids are pruned from the position cache; they may linger
  in the pin signal harmlessly until `clearPins`.
- **Recenter during focus** → fits the focused subset only, since that is all
  that is drawn.
- **Isolated pinned node (no edges)** → renders alone; `circleBounds` already
  handles the single-circle case (zero-size bounds → 1x fit).

## 6. Testing

Per repo convention (pure helpers unit-tested in `ui/test/*.test.ts`):

- **Extend `wiki-build-graph-data.test.ts`** for the `focusIds` parameter:
  - focus subset = pins + one-hop neighbors,
  - neighbor-to-neighbor edges retained,
  - pin in a disabled domain → fallback to full graph,
  - neighbor in a disabled domain excluded from the focused set,
  - `derived_from` edges still hidden in focus mode,
  - radii computed from the visible set,
  - no-`focusIds` call unchanged (regression guard).
- **Position-seed helper:** if extracted as a pure function, unit-test it;
  otherwise cover it in manual verification.
- **Manual (via the `run` skill):** hover → pin, focus engages + camera fits;
  neighbor edges visible; unpin-to-empty exits focus; Graph↔Document round
  trip resumes focus; navigating to another route clears pins; clear button
  appears only while focused; refresh clears pins.

## 7. Acceptance criteria mapping

| Issue criterion                                    | How this design satisfies it                                              |
| -------------------------------------------------- | ------------------------------------------------------------------------- |
| Hover card with document info + action buttons     | Existing card + new Pin/Unpin button                                      |
| Pin/unpin via UI controls                          | Hover card buttons                                                        |
| Multiple documents pinned simultaneously           | `pinnedNodeIds` is a set                                                  |
| Graph renders pinned + one-hop connections         | `buildGraphData` focus filter                                             |
| Visual distinction for pinned nodes and focus mode | Primary-color ring; Clear-focus button (only while focused)               |
| Return to full graph                               | Clear-focus button                                                        |
| Pin state persists appropriately                   | Signal lifetime: survives Graph↔Document, cleared on route change/refresh |
| No significant performance degradation             | Filter is O(V+E); the simulation runs on the (smaller) focused set        |
| Smooth animations/transitions                      | Position seeding; force layout settling; no explicit d3 transitions       |

## 8. Out of scope

- Persistent (localStorage) pin state — explicitly rejected; pins are a
  within-page exploration gesture.
- Per-wiki pin scoping — rejected; one global pin set.
- Animated camera transitions or d3 transitions on enter/leave — the force
  simulation settling is the transition.
- Touch/keyboard-accessible graph interaction — unchanged from the #111 scope
  decision.
- Any change to `lib/llm-wiki` or the graph data API — this is a pure frontend
  feature over the existing `WikiGraph` payload.
