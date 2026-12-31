import { signal } from '@preact/signals';
import {
  deleteWikiPage,
  fetchDomains,
  fetchGraph,
  fetchPages,
  fetchPage,
  type WikiDomain,
  type WikiGraph,
  type WikiPageSummary,
  type WikiPageContent,
} from '@/services/wiki-api';

// ---- Module-level signals ----

export const domains = signal<WikiDomain[]>([]);
export const graphData = signal<WikiGraph>({ nodes: [], edges: [] });
export const graphRefreshing = signal(false);
export const activeDomainId = signal<string | null>(null);
export const pageList = signal<WikiPageSummary[]>([]);
export const activePage = signal<WikiPageContent | null>(null);
export const activePagePath = signal<string | null>(null);
export const enabledDomainIds = signal<Set<string>>(new Set());
export const pinnedNodeIds = signal<Set<string>>(new Set());

/** Outcome of the last delete, shown where the deleted page was. */
export const deleteNotice = signal<string | null>(null);

// ---- Actions ----

/** Close the open page if it is the one named (it no longer exists). */
export function closePage(domainId: string, pagePath: string): void {
  if (activeDomainId.value === domainId && activePagePath.value === pagePath) {
    activePage.value = null;
    activePagePath.value = null;
  }
}

/** Delete a page. Rejects, changing nothing, if the API refuses. */
export async function removePage(domainId: string, pagePath: string): Promise<void> {
  const { externalLinks } = await deleteWikiPage(domainId, pagePath);
  activePage.value = null;
  activePagePath.value = null;
  const broken = externalLinks.map((l) => `${l.wikiId}:${l.path}`).join(', ');
  deleteNotice.value = broken
    ? `Page moved to trash. These pages in other wikis still link to it: ${broken}`
    : 'Page moved to trash.';
  await refreshPages(domainId);
  void refreshGraph();
}

export async function refreshDomains(): Promise<void> {
  try {
    const result = await fetchDomains();
    domains.value = result;
    // Auto-enable all domains in the graph filter by default
    enabledDomainIds.value = new Set(result.map((d) => d.id));
    // Default active domain to the first one if none selected
    if (!activeDomainId.value && result.length > 0) {
      activeDomainId.value = result[0]!.id;
    }
  } catch {
    // Leave stale — best effort
  }
}

export async function refreshGraph(): Promise<void> {
  graphRefreshing.value = true;
  try {
    const result = await fetchGraph();
    graphData.value = result;
  } catch {
    // Leave stale
  } finally {
    graphRefreshing.value = false;
  }
}

export async function refreshPages(domainId: string): Promise<void> {
  try {
    const result = await fetchPages(domainId);
    pageList.value = result;
  } catch {
    pageList.value = [];
  }
}

export async function loadPage(domainId: string, pagePath: string): Promise<void> {
  try {
    const result = await fetchPage(domainId, pagePath);
    deleteNotice.value = null;
    activePage.value = result;
    activePagePath.value = pagePath;
    activeDomainId.value = domainId;
  } catch {
    // Leave stale
  }
}

export function toggleDomain(domainId: string, enabled: boolean): void {
  const next = new Set(enabledDomainIds.value);
  if (enabled) {
    next.add(domainId);
  } else {
    next.delete(domainId);
  }
  enabledDomainIds.value = next;
}

export function togglePin(id: string): void {
  const next = new Set(pinnedNodeIds.value);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  pinnedNodeIds.value = next;
}

export function clearPins(): void {
  pinnedNodeIds.value = new Set();
}
