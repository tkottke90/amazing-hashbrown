// REST wrappers for /api/v1/curation. Types mirror api/src/services/curation-*.

export type RunStatus = 'collecting' | 'ready' | 'applying' | 'applied' | 'discarded' | 'failed';

export interface PageRef {
  wikiId: string;
  path: string;
}

export interface PageOption extends PageRef {
  title: string;
}

export type SplitPart = { start: number; end: number } & (
  { drop: true } | { drop?: false; title: string; type: string; tags: string[]; text?: string }
);

export type CurationAction =
  | { type: 'split'; parts: SplitPart[] }
  | { type: 'add_link'; from: PageRef; to: PageRef }
  | { type: 'retarget_link'; link: string; to: PageRef | null }
  | { type: 'delete'; replacement?: PageRef }
  | { type: 'set_metadata'; metadata: Record<string, unknown> }
  | {
      type: 'taxonomy';
      change:
        | { op: 'add'; tag: string }
        | { op: 'rename'; from: string; to: string }
        | { op: 'remove'; tag: string };
    }
  | { type: 'replace_content'; body: string }
  | { type: 'add_to_index' }
  | { type: 'accept_source' }
  | { type: 'register_domain' }
  | { type: 'move'; to: string; dropTags: string[] };

export interface MoveTarget {
  wikiId: string;
  /** Tags on the page that the wiki does not list. */
  unknownTags: string[];
  /** Why the page cannot go there, or null. */
  problem: string | null;
}

export interface Instructions {
  texts: string[];
  draft?: { actions: CurationAction[]; note: string };
  /** Why the last attempt produced no draft. */
  error?: string;
}

export type Decision =
  | { kind: 'accept'; actions: CurationAction[]; instructions?: Instructions; deferred?: string[] }
  | { kind: 'keep' };

export interface Finding {
  check: string;
  message: string;
  detail?: { kind: string; link?: string; tag?: string; page?: string };
}

export interface Suggestion {
  /** The page that would link to the orphan. */
  from: PageRef;
  role: 'hub' | 'related';
  reason: string;
  best: boolean;
}

export interface CurationItem {
  id: string;
  wikiId: string;
  targetKind: 'page' | 'source' | 'wiki';
  path: string;
  findings: Finding[];
  recommendation: CurationAction[] | null;
  decision: Decision | null;
  result: { status: 'applied' | 'skipped' | 'failed'; message?: string } | null;
  note: string | null;
  createdAt: string;
  analysedAt: string | null;
  suggestions?: Suggestion[] | null;
}

export interface CurationRun {
  id: string;
  status: RunStatus;
  provider: string | null;
  model: string | null;
  error: string | null;
  createdAt: string;
}

export interface RunView {
  run: CurationRun | null;
  items: CurationItem[];
  drafting: boolean;
}

export interface ItemDetail {
  content: string;
  frontmatter: Record<string, unknown>;
  taxonomy: string[];
}

export class CurationError extends Error {
  constructor(
    message: string,
    readonly conflicts: string[] = [],
  ) {
    super(message);
  }
}

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const res = await fetch(`/api/v1/curation${path}`, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    conflicts?: string[];
  };
  if (!res.ok) {
    throw new CurationError(data.error ?? `Request failed (${res.status})`, data.conflicts);
  }
  return data as T;
}

export const fetchOpenRun = () => request<RunView>('/runs/open');
export const startRun = (choice: { provider: string; model: string } | null) =>
  request<CurationRun>('/runs', 'POST', choice ?? {});
export const fetchItemDetail = (id: string) => request<ItemDetail>(`/items/${id}`);
export const fetchMoveTargets = (id: string) =>
  request<{ targets: MoveTarget[] }>(`/items/${id}/move`);
export const fetchPageOptions = () => request<PageOption[]>('/pages');
export const putDecision = (id: string, decision: Decision | null) =>
  request<CurationItem>(`/items/${id}/decision`, 'PUT', { decision });
export const postDecisions = (itemIds: string[], decision: 'accept' | 'keep' | 'clear') =>
  request<RunView>('/decisions', 'POST', { itemIds, decision });
export const addPage = (ref: PageRef) =>
  request<CurationItem>('/items', 'POST', { wikiId: ref.wikiId, path: ref.path });
export const draftInstructions = () => request<RunView>('/draft', 'POST');
export const applyRun = () => request<RunView>('/apply', 'POST');
export const discardRun = () => request<RunView>('/discard', 'POST');
