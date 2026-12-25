/**
 * Public types for the @tkottke90/llm-wiki mechanical layer.
 *
 * Everything here is JSON-serializable (dates aside, which are surfaced only on
 * read results) so a future inference layer can consume method outputs directly.
 */

/** Minimal logger interface the library can be handed. No-op if omitted. */
export interface Logger {
  debug(message: string, ...args: unknown[]): void;
  info(message: string, ...args: unknown[]): void;
  warn(message: string, ...args: unknown[]): void;
  error(message: string, ...args: unknown[]): void;
}

/** The `type` a wiki page (or special file) can be assigned. */
export type PageType =
  | 'entity'
  | 'concept'
  | 'comparison'
  | 'query'
  | 'summary'
  | 'episode'
  | 'runbook'
  | 'index'
  | 'log';

/**
 * What a page is *for*, independent of its type: a `fact` is a claim read as
 * currently true, an `episode` is an as-of record of something that happened,
 * a `runbook` is a stored how-to. Derived from the type, never stored.
 */
export type PageKind = 'fact' | 'episode' | 'runbook';

/**
 * Where a page's subject lived when the page was written: the git repository,
 * the commit, and the repository files the page is about. `repo.location` is a
 * local path (a later drift check runs `git` there); `paths` may be empty.
 */
export interface GitAnchor {
  repo: { location: string; remoteUrl?: string };
  commit: string;
  paths: string[];
}

/** Frontmatter as parsed/validated from a wiki page. */
export interface PageFrontmatter {
  title: string;
  /** ISO date string (YYYY-MM-DD). */
  created: string;
  /** ISO date string (YYYY-MM-DD). */
  updated: string;
  type: PageType;
  tags: string[];
  /** Relative paths into `raw/`. */
  sources: string[];
  confidence?: 'high' | 'medium' | 'low';
  contested?: boolean;
  /** Page slugs/paths this page contradicts. */
  contradictions?: string[];
  /** ISO date (YYYY-MM-DD) the recorded event happened. Distinct from `created`, the write time. */
  as_of?: string;
  /** The git repository, commit and paths this page was written against. */
  git?: GitAnchor;
  /** Wiki-relative paths of older pages this page follows or replaces. */
  supersedes?: string[];
  /** Any additional frontmatter keys are preserved on round-trip. */
  [key: string]: unknown;
}

/** A parsed wiki page: frontmatter + body + filesystem metadata + content hash. */
export interface WikiFile {
  /** Path relative to the wiki root directory. */
  filename: string;
  title: string;
  type: PageType;
  frontmatter: PageFrontmatter;
  /** Body markdown only, without the frontmatter block. */
  content: string;
  /** SHA256 of the body content. */
  sha: string;
  created: Date;
  lastModified: Date;
}

/** Input to {@link LlmWiki.commitPage}. */
export interface PageInput {
  type: PageType;
  title: string;
  tags: string[];
  sources: string[];
  /** Body markdown (no frontmatter). */
  body: string;
  confidence?: PageFrontmatter['confidence'];
  contested?: boolean;
  contradictions?: string[];
  /**
   * ISO date (YYYY-MM-DD) the recorded event happened; written as `as_of`.
   * Episodes default to today when omitted and lead their filename with it.
   */
  asOf?: string;
  git?: GitAnchor;
  supersedes?: string[];
  /** One-line summary for the index entry. Derived from `title` when omitted. */
  summary?: string;
  /**
   * Explicit path relative to the wiki root. When omitted it is derived from
   * `type` + a slug of `title` (e.g. `entities/my-page.md`).
   */
  relPath?: string;
}

/** A soft, non-blocking issue surfaced by a write method. */
export interface Warning {
  code: 'few-wikilinks' | 'unknown-tag' | 'missing-related' | string;
  message: string;
}

/** Result of a page write (commitPage / addCrossLink). */
export interface CommitResult {
  /** Path relative to the wiki root. */
  path: string;
  created: boolean;
  warnings: Warning[];
}

/** Result of {@link LlmWiki.ingestPrep}. */
export interface IngestPrep {
  sha256: string;
  isNew: boolean;
  drift: boolean;
  existingRaw: string | null;
  storedSha256: string | null;
  existingPages: string[];
  suggestedRawPath: string;
}

/** A single parsed entry from `log.md`. */
export interface LogEntry {
  /** ISO date string. */
  date: string;
  action: string;
  subject: string;
  /** The raw heading line as written. */
  raw: string;
}

/** Result of {@link LlmWiki.orient}. */
export interface OrientResult {
  schema: string;
  index: string;
  recentLog: LogEntry[];
}

/** A wiki entry as stored in `registry.json` (routing notes are top-level). */
export interface WikiEntry {
  id: string;
  /** Path relative to the wiki root, or absolute. */
  path: string;
  domain: string;
  tags: string[];
  status: 'active' | 'archived';
}

/** Shape of `<wikiRoot>/registry.json`. */
export interface RegistryFile {
  version: number;
  wikis: WikiEntry[];
  /** LLM-authored lines: "<triggers> -> <wiki-id>". */
  routingNotes: string[];
}

/** Result of {@link WikiRegistry.resolve}. */
export type ResolveResult =
  | { path: string; id: string; domain: string; score: number }
  | { ambiguous: true; candidates: Array<{ id: string; path: string }> }
  | { noMatch: true; available: string[] };

export type LintCheckId =
  | 'orphans'
  | 'broken_links'
  | 'index'
  | 'frontmatter'
  | 'page_size'
  | 'tag_audit'
  | 'source_drift'
  | 'log_rotation'
  | 'stale'
  | 'quality'
  | 'contradictions'
  | 'registry_sync'
  | 'cross_wiki_links'
  | 'superseded'
  | 'tombstone'
  | 'stale_episode'
  | 'duplicate';

export type LintSeverity = 'error' | 'warn' | 'info';

/** A page in a named wiki. */
export interface PageRef {
  wikiId: string;
  /** Relative to the wiki root, e.g. `entities/foo.md`. */
  path: string;
}

/** One run of body lines in a split: a page to make, or lines to drop. Line
 *  numbers count from 1 over the body, both ends included. */
export type SplitPart = { start: number; end: number } & (
  { drop: true } | { drop?: false; title: string; type: PageType; tags: string[]; text?: string }
);

export type TaxonomyChange =
  | { op: 'add'; tag: string }
  | { op: 'rename'; from: string; to: string }
  | { op: 'remove'; tag: string };

/** What a finding is about, so a caller can act on it without parsing `message`. */
export type LintDetail =
  | { kind: 'link'; link: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'contested' }
  | { kind: 'page'; page: string }
  | { kind: 'wiki'; wikiId: string };

/** A single finding from the lint engine. */
export interface LintFinding {
  check: LintCheckId;
  severity: LintSeverity;
  /** Page path relative to the wiki root, when the finding is page-scoped. */
  page?: string;
  message: string;
  detail?: LintDetail;
}

/** Structured lint report. `ok` is false when any error-severity finding exists. */
export interface LintReport {
  ok: boolean;
  checks: LintFinding[];
}

/** Node type — extends PageType with 'source' for raw source file nodes. */
export type GraphNodeType = PageType | 'source';

/** A vertex in the wiki graph. */
export interface GraphNode {
  /** `${wikiId}:${pageStem(relPath)}`, e.g. "homelab:entities/large-language-model" */
  id: string;
  title: string;
  type: GraphNodeType;
  tags: string[];
  confidence?: 'high' | 'medium' | 'low';
  contested?: boolean;
}

/** A directed edge in the wiki graph. */
export interface GraphEdge {
  source: string;
  target: string;
  type: 'references' | 'contradicts' | 'derived_from';
}

/** Result of {@link LlmWiki.buildGraph}. */
export interface GraphResult {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export type { EmbeddingAdapter } from '@tkottke90/inference-adapter';
/** @deprecated Use EmbeddingAdapter from @tkottke90/inference-adapter instead. */
export type { EmbeddingAdapter as EmbeddingProvider } from '@tkottke90/inference-adapter';

/** A search result with a relevance score. Returned by {@link LlmWiki.semanticSearch}. */
export interface RankedResult {
  path: string;
  score: number;
  title: string;
  /** What the page is for (fact, episode or runbook), derived from its type. */
  kind?: PageKind;
  /** `YYYY-MM-DD`: `as_of` for an episode (when it happened), `updated` for any other page. */
  date?: string;
}

/** Options for {@link LlmWiki.semanticSearch}. */
export interface SemanticSearchOptions {
  /** Maximum number of results to return. Default 10. */
  limit?: number;
  /**
   * Search mode:
   * - `'semantic'`: embedding cosine similarity only (requires a provider)
   * - `'keyword'`: BM25 full-text scoring only (no provider required)
   * - `'hybrid'`: both fused with Reciprocal Rank Fusion — default
   */
  mode?: 'semantic' | 'keyword' | 'hybrid';
  /**
   * Restrict results to pages of this kind. Applied to the candidate set before
   * ranking and before `limit`, so a filtered search still returns up to `limit`
   * pages of that kind. Omit for every kind, ranked together.
   */
  kind?: PageKind;
}

/** What deleting a page would affect. */
export interface DeletePreview {
  path: string;
  title: string;
  /** Pages in the same wiki that link to or name it. */
  backlinks: string[];
}

export interface DeleteResult {
  path: string;
  title: string;
  /** Where the file now is, relative to the wiki root. */
  trashPath: string;
  editedPages: string[];
}

/** A page on its way to another wiki: see LlmWiki.exportPage(). */
export interface ExportedPage {
  path: string;
  content: string;
  tags: string[];
  /** The raw/ files the page cites. */
  sources: { path: string; data: Uint8Array }[];
}
