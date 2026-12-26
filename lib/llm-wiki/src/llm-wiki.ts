/**
 * LlmWiki — the coarse, deterministic "tool surface" for one wiki directory.
 *
 * Each method hides a full mechanical sequence and returns structured,
 * JSON-serializable results, so a future LLM layer can operate the wiki without
 * knowing the internal steps. No LLM, no network — source content is passed in.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { EmbeddingAdapter } from '@tkottke90/inference-adapter';
import type {
  CommitResult,
  DeletePreview,
  DeleteResult,
  ExportedPage,
  GraphEdge,
  GraphNode,
  GraphResult,
  IngestPrep,
  LintReport,
  Logger,
  OrientResult,
  PageInput,
  PageRef,
  TaxonomyChange,
  SplitPart,
  RankedResult,
  SemanticSearchOptions,
  Warning,
  WikiFile,
} from './types.js';
import * as fm from './internal/frontmatter.js';
import * as nav from './internal/nav.js';
import { normalizeDate } from './internal/dates.js';
import {
  EPISODES_DIR,
  INDEX_FILE,
  LOG_FILE,
  SCHEMA_FILE,
  WIKI_DIRS,
  WIKI_SUBDIRS,
  isoToday,
  kindOfPage,
  pagePathFor,
  slugify,
  suggestRawPath,
} from './internal/paths.js';
import { sha256Body, extractBody } from './internal/sha.js';
import {
  extractWikilinks,
  normalizeLink,
  outboundLinkCount,
  pageStem,
  parseExternalRef,
  resolveLinkTarget,
} from './internal/wikilinks.js';
import {
  runLint,
  type LintContext,
  type LintPage,
  type LintRawFile,
} from './internal/lint/index.js';
import { schemaTemplate, indexTemplate, logTemplate } from './internal/templates.js';
import { EmbeddingIndex, cosineSimilarity } from './internal/embedding-index.js';
import { bm25Score } from './internal/bm25.js';
import { unlink } from './internal/unlink.js';
import type { WikiRegistry } from './registry.js';

const noopLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

const RECENT_LOG_COUNT = 30;
const MIN_OUTBOUND_LINKS = 2;
// Duplicate-detection (wiki_create_page) thresholds for confirming a
// title-shortlisted candidate by comparing actual body content, not titles.
// Starting guesses, not yet calibrated against real embedding-model output —
// expect a follow-up tuning pass (see the design doc).
const MIN_BODY_COSINE_SIMILARITY = 0.8;
const MIN_BODY_WORD_OVERLAP = 0.5;

export interface CreateOptions {
  path: string;
  name: string;
  domain: string;
  tags?: string[];
  /** Written as YAML frontmatter at the top of the scaffolded index.md.
   * Read back via readPage()/orient() — never stored in registry.json. */
  metadata?: Record<string, string>;
  logger?: Logger;
  embeddingProvider?: EmbeddingAdapter;
  /** Identity used to namespace this wiki's graph node/edge ids
   * (`${wikiId}:${pageStem}`). Defaults to the basename of `path` when
   * omitted — WikiRegistry always passes its own registered id explicitly. */
  wikiId?: string;
}

export interface LoadOptions {
  logger?: Logger;
  embeddingProvider?: EmbeddingAdapter;
  /** Identity used to namespace this wiki's graph node/edge ids
   * (`${wikiId}:${pageStem}`). Defaults to the basename of `wikiPath` when
   * omitted — WikiRegistry always passes its own registered id explicitly. */
  wikiId?: string;
}

export interface SaveRawOptions {
  content: string;
  sourceUrl: string;
  /** Preferred path relative to the wiki root; defaults to a suggested raw path.
   *  A different source already saved there is kept: this one gets a suffix. */
  path?: string;
}

export interface IngestPrepInput {
  content: string;
  /** Proposed page title — used by duplicate detection to compare against
   *  existing page titles. When omitted, the first `# Heading` in `content`
   *  is used as the fallback. */
  title?: string;
  url?: string;
  filename?: string;
  keywords?: string[];
}

export interface BuildGraphOptions {
  /** When true, raw source files become nodes and derived_from edges are included. Default false. */
  includeSources?: boolean;
  /** When supplied, external `[[wikiId:pagePath]]` references resolve into
   *  real cross-wiki edges via a lookup through this registry. Omitted:
   *  external references are left unresolved (no edge, no throw). */
  registry?: WikiRegistry;
}

/** The hash lint will compute once `content` is written to a raw source file:
 *  serialization normalizes newlines, so hashing `content` itself would differ. */
function rawSourceSha(content: string): string {
  return sha256Body(fm.serialize({ sha256: '' }, content));
}

function serializeRawSource(sourceUrl: string, content: string): string {
  const today = isoToday();
  return fm.serialize(
    {
      source_url: sourceUrl || `conversation:${today}`,
      ingested: today,
      sha256: rawSourceSha(content),
    },
    content,
  );
}

/** Same origin and same text; the ingest date alone does not make a new source. */
function isSameRawSource(a: string, b: string): boolean {
  const left = fm.parse(a);
  const right = fm.parse(b);
  return left.data.source_url === right.data.source_url && left.body === right.body;
}

export class LlmWiki {
  private readonly logger: Logger;
  private taxonomy: Set<string>;
  private readonly embeddingProvider?: EmbeddingAdapter;
  private embeddingIndex?: EmbeddingIndex;

  private constructor(
    readonly basePath: string,
    readonly wikiId: string,
    taxonomy: Set<string>,
    logger: Logger,
    embeddingProvider?: EmbeddingAdapter,
  ) {
    this.taxonomy = taxonomy;
    this.logger = logger;
    this.embeddingProvider = embeddingProvider;
  }

  // ── Factories ──────────────────────────────────────────────────────────────

  /** Scaffold a new wiki: directory structure + SCHEMA/index/log skeletons. */
  static async create(opts: CreateOptions): Promise<LlmWiki> {
    const logger = opts.logger ?? noopLogger;
    const base = path.resolve(opts.path);
    const today = isoToday();
    const ctx = { name: opts.name, domain: opts.domain, tags: opts.tags ?? [], today };

    for (const dir of WIKI_DIRS) {
      await fs.mkdir(path.join(base, dir), { recursive: true });
    }
    await fs.mkdir(path.join(base, 'raw', 'articles'), { recursive: true });

    const index =
      opts.metadata && Object.keys(opts.metadata).length > 0
        ? fm.serialize(opts.metadata, indexTemplate(ctx))
        : indexTemplate(ctx);

    await writeIfAbsent(path.join(base, SCHEMA_FILE), schemaTemplate(ctx));
    await writeIfAbsent(path.join(base, INDEX_FILE), index);
    await writeIfAbsent(path.join(base, LOG_FILE), logTemplate(ctx));

    logger.info(`Created wiki at ${base}`);
    return LlmWiki.load(base, {
      logger,
      embeddingProvider: opts.embeddingProvider,
      wikiId: opts.wikiId,
    });
  }

  /** Load an existing wiki, parsing its SCHEMA.md tag taxonomy into memory. */
  static async load(wikiPath: string, opts: LoadOptions = {}): Promise<LlmWiki> {
    const logger = opts.logger ?? noopLogger;
    const base = path.resolve(wikiPath);
    const schema = await readFileOr(path.join(base, SCHEMA_FILE), '');
    const wikiId = opts.wikiId ?? path.basename(base);
    return new LlmWiki(base, wikiId, fm.parseTaxonomy(schema), logger, opts.embeddingProvider);
  }

  /** The tag taxonomy from SCHEMA.md, lowercased. */
  tags(): string[] {
    return [...this.taxonomy];
  }

  // ── Read / orient ───────────────────────────────────────────────────────────

  /** Load the wiki's current state: schema, index, and recent log entries. */
  async orient(recent = RECENT_LOG_COUNT): Promise<OrientResult> {
    const [schema, index, log] = await Promise.all([
      readFileOr(this.abs(SCHEMA_FILE), ''),
      readFileOr(this.abs(INDEX_FILE), ''),
      readFileOr(this.abs(LOG_FILE), ''),
    ]);
    return { schema, index, recentLog: nav.parseRecentLog(log, recent) };
  }

  /** Return content-page paths whose text matches any of the given terms. */
  async search(terms: string[]): Promise<string[]> {
    const needles = terms.map((t) => t.toLowerCase()).filter(Boolean);
    if (needles.length === 0) return [];
    const paths = await this.listContentPaths();
    const matches: string[] = [];
    for (const rel of paths) {
      const content = (await readFileOr(this.abs(rel), '')).toLowerCase();
      if (needles.some((n) => content.includes(n))) matches.push(rel);
    }
    return matches;
  }

  /** Duplicate-check for a proposed new page: a cheap title-only shortlist
   *  (`searchByTitle`), then a content-level confirmation that compares the
   *  proposed page's actual body against each shortlisted candidate's actual
   *  body — title overlap alone is not enough to flag a duplicate, since a
   *  legitimate new page can share title words with (or even wikilink to) an
   *  existing page without restating its content.
   *
   *  An *exact* title match (case-insensitive) skips content confirmation
   *  entirely: `pagePathFor()` derives a page's path from its type + title,
   *  so an exact title match within the same section is already the same
   *  file — content comparison doesn't apply, and a thin or stub proposed
   *  body (little text to compare yet) must not slip through as "not a
   *  duplicate" just because it doesn't share enough vocabulary yet. */
  private async findSimilarPages(
    proposedTitle: string,
    keywords: string[],
    proposedBody: string,
    /** Page text already read, keyed by path; bulk callers pass it to avoid
     *  re-reading every page once per lookup. `exclude` drops the page being
     *  compared from its own results. */
    known?: { pages: Map<string, string>; exclude: string },
  ): Promise<string[]> {
    const found = await this.searchByTitle(proposedTitle, known?.pages);
    const shortlist = found.filter((rel) => rel !== known?.exclude);
    if (shortlist.length === 0) return [];

    const normalizedProposed = proposedTitle.trim().toLowerCase();
    const exact: string[] = [];
    const partial: string[] = [];
    for (const rel of shortlist) {
      const { data } = fm.parse(await this.pageText(rel, known?.pages));
      const existingTitle = String(data.title ?? pageStem(rel)).toLowerCase();
      (existingTitle === normalizedProposed ? exact : partial).push(rel);
    }
    if (partial.length === 0) return exact;
    return [...exact, ...(await this.confirmByContent(proposedBody, partial, known?.pages))];
  }

  /** Confirms (or rejects) title-shortlisted candidates by comparing actual
   *  body content: embedding cosine similarity when a provider is available,
   *  falling back to lexical word overlap on failure or when none is
   *  configured. */
  private async confirmByContent(
    proposedBody: string,
    candidates: string[],
    pages?: Map<string, string>,
  ): Promise<string[]> {
    if (this.embeddingProvider) {
      try {
        return await this.confirmByEmbedding(this.embeddingProvider, proposedBody, candidates);
      } catch (err) {
        const reason = describeEmbeddingError(err);
        this.logger.warn(
          `confirmByContent: embedding confirmation failed (${reason}), falling back to lexical overlap`,
          { err },
        );
      }
    }
    return this.confirmByLexicalOverlap(proposedBody, candidates, pages);
  }

  /** Content confirmation via embedding cosine similarity between the
   *  proposed body and each candidate's actual (cached) body vector. */
  private async confirmByEmbedding(
    provider: EmbeddingAdapter,
    proposedBody: string,
    candidates: string[],
  ): Promise<string[]> {
    const [proposedVec] = await provider.embed([proposedBody]);
    const matches: string[] = [];
    for (const rel of candidates) {
      const vec = await this.getCachedBodyVector(provider, rel);
      if (cosineSimilarity(proposedVec ?? [], vec) >= MIN_BODY_COSINE_SIMILARITY) {
        matches.push(rel);
      }
    }
    return matches;
  }

  /** Content confirmation via lexical overlap, for when no embedding
   *  provider is configured (or the embedding call failed). Asymmetric by
   *  design: measures what fraction of the *proposed* page's own vocabulary
   *  already exists in the candidate, not a symmetric Jaccard/Dice score —
   *  so a short page that merely mentions a long existing page in passing
   *  scores low, while a genuine near-duplicate scores high regardless of
   *  which of the two documents is longer. */
  private async confirmByLexicalOverlap(
    proposedBody: string,
    candidates: string[],
    pages?: Map<string, string>,
  ): Promise<string[]> {
    const proposedWords = significantWords(proposedBody);
    if (proposedWords.size === 0) return [];
    const matches: string[] = [];
    for (const rel of candidates) {
      const candidateWords = significantWords(extractBody(await this.pageText(rel, pages)));
      const overlap = [...proposedWords].filter((w) => candidateWords.has(w)).length;
      if (overlap / proposedWords.size >= MIN_BODY_WORD_OVERLAP) matches.push(rel);
    }
    return matches;
  }

  /** Fetches a candidate page's body embedding vector, reusing the same
   *  per-wiki `EmbeddingIndex` cache `semanticSearch` maintains, re-embedding
   *  only if the page's content has changed since it was last cached. Scoped
   *  to a single path — duplicate-check candidates are always a handful (0-3
   *  shortlisted pages), so this doesn't need `semanticSearch`'s bulk,
   *  whole-corpus refresh shape. */
  private async getCachedBodyVector(
    provider: EmbeddingAdapter,
    relPath: string,
  ): Promise<number[]> {
    const index = await this.loadEmbeddingIndex(provider);
    const raw = await readFileOr(this.abs(relPath), '');
    const sha = sha256Body(raw);
    if (index.needsUpdate(relPath, sha)) {
      const [vec] = await provider.embed([extractBody(raw)]);
      index.set(relPath, sha, vec ?? []);
      await index.save(this.basePath);
      return vec ?? [];
    }
    return index.getAll().find((e) => e.relPath === relPath)?.vec ?? [];
  }

  /** Non-embedding duplicate check: compare `proposedTitle` word-by-word
   *  against the frontmatter title (or filename stem) of each existing page.
   *  Requires ≥60% of significant words (length > 2) to overlap.
   *
   *  The filter keeps 3-char tokens (e.g. "wan", "SD", "CFG") which are often
   *  the distinguishing part of a short title. Without them, "Wan Video" strips
   *  to just ["video"] and incorrectly matches "Video Game Assets". The old
   *  ≤2-word special case (threshold=1) is removed for the same reason: a
   *  2-word title with 60% = ceil(1.2) = 2 required matches is fine and
   *  avoids matching a page that shares only one word. */
  private async searchByTitle(
    proposedTitle: string,
    pages?: Map<string, string>,
  ): Promise<string[]> {
    const words = proposedTitle
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2);
    if (words.length === 0) return [];
    const paths = pages ? [...pages.keys()] : await this.listContentPaths();
    const matches: string[] = [];
    for (const rel of paths) {
      const { data } = fm.parse(await this.pageText(rel, pages));
      const existingTitle = String(data.title ?? pageStem(rel)).toLowerCase();
      const existingWords = new Set(existingTitle.split(/[^a-z0-9]+/).filter((w) => w.length > 0));
      const hits = words.filter((w) => existingWords.has(w)).length;
      const threshold = Math.ceil(words.length * 0.6);
      if (hits >= threshold) matches.push(rel);
    }
    return matches;
  }

  private async pageText(rel: string, pages?: Map<string, string>): Promise<string> {
    return pages?.get(rel) ?? (await readFileOr(this.abs(rel), ''));
  }

  /**
   * Ranked search over wiki content.
   *
   * - `'keyword'` — BM25 over page text; no provider required.
   * - `'semantic'` — embedding cosine similarity; requires a provider.
   * - `'hybrid'`   — both fused via Reciprocal Rank Fusion (default).
   */
  async semanticSearch(query: string, opts: SemanticSearchOptions = {}): Promise<RankedResult[]> {
    const limit = opts.limit ?? 10;
    const mode = opts.mode ?? (this.embeddingProvider ? 'hybrid' : 'keyword');
    const allPaths = await this.listContentPaths();

    if (allPaths.length === 0) return [];

    // Build page text map once (needed for keyword + semantic refresh).
    const pageTexts: Map<string, string> = new Map();
    for (const rel of allPaths) {
      pageTexts.set(rel, await readFileOr(this.abs(rel), ''));
    }

    // The kind filter narrows the candidate set up front, so ranking, the RRF
    // fallback rank and `limit` all see only pages of that kind. Filtering the
    // ranked list afterwards would let other kinds crowd the limit.
    const contentPaths = opts.kind
      ? allPaths.filter(
          (rel) => kindOfPage(rel, fm.parse(pageTexts.get(rel) ?? '').data.type) === opts.kind,
        )
      : allPaths;
    if (contentPaths.length === 0) return [];
    const candidates = new Set(contentPaths);

    // Helper: build a rank map from scored results (lower rank = better).
    const rankMap = (results: Array<{ path: string; score: number }>): Map<string, number> => {
      const sorted = [...results].sort((a, b) => b.score - a.score);
      const map = new Map<string, number>();
      sorted.forEach((r, i) => map.set(r.path, i + 1));
      return map;
    };

    let semanticRanks: Map<string, number> | null = null;
    let keywordRanks: Map<string, number> | null = null;

    if (mode === 'semantic' || mode === 'hybrid') {
      const provider = this.embeddingProvider;
      if (!provider) {
        throw new Error(
          `semanticSearch: mode '${mode}' requires an embeddingProvider. ` +
            `Pass one via LoadOptions or use mode 'keyword'.`,
        );
      }
      const index = await this.loadEmbeddingIndex(provider);

      // Re-embed stale pages.
      const stale = contentPaths.filter((rel) => {
        const raw = pageTexts.get(rel) ?? '';
        const sha = sha256Body(raw);
        return index.needsUpdate(rel, sha);
      });

      if (stale.length > 0) {
        const bodies = stale.map((rel) => {
          const raw = pageTexts.get(rel) ?? '';
          return extractBody(raw);
        });
        const vecs = await provider.embed(bodies);
        stale.forEach((rel, i) => {
          const raw = pageTexts.get(rel) ?? '';
          index.set(rel, sha256Body(raw), vecs[i] ?? []);
        });
        await index.save(this.basePath);
      }

      const [queryVec] = await provider.embed([query]);
      // The embedding index holds every page ever embedded (including removed
      // ones), so restrict it to this search's candidates.
      const semanticScores = index
        .getAll()
        .filter(({ relPath }) => candidates.has(relPath))
        .map(({ relPath, vec }) => ({
          path: relPath,
          score: cosineSimilarity(queryVec ?? [], vec),
        }));
      semanticRanks = rankMap(semanticScores);
    }

    if (mode === 'keyword' || mode === 'hybrid') {
      const docs = contentPaths.map((rel) => ({
        path: rel,
        text: extractBody(pageTexts.get(rel) ?? ''),
      }));
      const queryTerms = query
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length > 0);
      const bm25Results = bm25Score(queryTerms, docs);
      keywordRanks = rankMap(bm25Results);
    }

    // Reciprocal Rank Fusion (k = 60).
    const RRF_K = 60;
    const rrfScore = (path: string): number => {
      let score = 0;
      if (semanticRanks)
        score += 1 / (RRF_K + (semanticRanks.get(path) ?? contentPaths.length + 1));
      if (keywordRanks) score += 1 / (RRF_K + (keywordRanks.get(path) ?? contentPaths.length + 1));
      return score;
    };

    const ranked = contentPaths
      .map((rel) => ({ path: rel, score: rrfScore(rel) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return Promise.all(
      ranked.map(async ({ path: rel, score }) => {
        const raw = pageTexts.get(rel) ?? '';
        const { data } = fm.parse(raw);
        const title = String(data.title ?? pageStem(rel));
        const kind = kindOfPage(rel, data.type);
        const date =
          kind === 'episode'
            ? (normalizeDate(data.as_of) ??
              /^(\d{4}-\d{2}-\d{2})-/.exec(path.posix.basename(rel))?.[1])
            : normalizeDate(data.updated);
        return { path: rel, score, title, kind, ...(date ? { date } : {}) };
      }),
    );
  }

  /** List all content pages as parsed WikiFiles. */
  async listPages(): Promise<WikiFile[]> {
    const paths = await this.listContentPaths();
    return Promise.all(paths.map((rel) => this.readPage(rel)));
  }

  /** Read and parse a single page by its path relative to the wiki root. */
  async readPage(relPath: string): Promise<WikiFile> {
    this.assertInside(relPath);
    const raw = await fs.readFile(this.abs(relPath), 'utf8');
    const stat = await fs.stat(this.abs(relPath));
    const { data, body } = fm.parse(raw);
    const frontmatter = fm.toFrontmatter(data);
    return {
      filename: relPath,
      title: frontmatter.title || pageStem(relPath),
      type: frontmatter.type,
      frontmatter,
      content: body,
      sha: sha256Body(raw),
      created: stat.birthtime,
      lastModified: stat.mtime,
    };
  }

  /** Build a graph of nodes and edges from the wiki's pages and their links. */
  async buildGraph(opts: BuildGraphOptions = {}): Promise<GraphResult> {
    const pages = await this.listPages();
    const allPaths = pages.map((p) => p.filename);

    const nodes: GraphResult['nodes'] = [];
    const edges: GraphResult['edges'] = [];
    const edgeSet = new Set<string>();
    const sourceNodeMap = new Map<string, GraphResult['nodes'][number]>();

    const addEdge = (source: string, target: string, type: GraphEdge['type']) => {
      const key = `${source}|${target}|${type}`;
      if (!edgeSet.has(key)) {
        edgeSet.add(key);
        edges.push({ source, target, type });
      }
    };

    // Resolves a wikilink/contradiction slug that may carry a `wikiId:`
    // prefix into a namespaced target id, looking the target wiki up through
    // `opts.registry` when supplied. Returns null when the target doesn't
    // resolve (unknown wiki, unknown page, or no registry to check against).
    const resolveExternal = async (target: {
      wikiId: string;
      pagePath: string;
    }): Promise<string | null> => {
      if (!opts.registry) return null;
      const targetWiki = await opts.registry.load(target.wikiId).catch(() => null);
      if (!targetWiki) return null;
      const targetPaths = (await targetWiki.listPages()).map((p) => p.filename);
      const resolved = resolveLinkTarget(target.pagePath, targetPaths);
      return resolved ? `${target.wikiId}:${pageStem(resolved)}` : null;
    };

    for (const page of pages) {
      const id = `${this.wikiId}:${pageStem(page.filename)}`;
      const node: GraphNode = {
        id,
        title: page.title,
        type: page.type,
        tags: page.frontmatter.tags,
      };
      if (page.frontmatter.confidence !== undefined) node.confidence = page.frontmatter.confidence;
      if (page.frontmatter.contested !== undefined) node.contested = page.frontmatter.contested;
      nodes.push(node);

      for (const link of extractWikilinks(page.content)) {
        const ext = parseExternalRef(normalizeLink(link));
        if (ext) {
          const resolved = await resolveExternal(ext);
          if (resolved) addEdge(id, resolved, 'references');
          continue;
        }
        const resolved = resolveLinkTarget(link, allPaths);
        if (resolved && resolved !== page.filename) {
          addEdge(id, `${this.wikiId}:${pageStem(resolved)}`, 'references');
        }
      }

      for (const slug of page.frontmatter.contradictions ?? []) {
        const ext = parseExternalRef(normalizeLink(String(slug)));
        if (ext) {
          const resolved = await resolveExternal(ext);
          if (resolved) addEdge(id, resolved, 'contradicts');
          continue;
        }
        const resolved = resolveLinkTarget(String(slug), allPaths);
        if (resolved && resolved !== page.filename) {
          addEdge(id, `${this.wikiId}:${pageStem(resolved)}`, 'contradicts');
        }
      }

      if (opts.includeSources) {
        for (const sourcePath of page.frontmatter.sources.filter(Boolean)) {
          const sourceId = `${this.wikiId}:${pageStem(sourcePath)}`;
          if (!sourceNodeMap.has(sourceId)) {
            const basename = sourcePath.split('/').pop()?.replace(/\.md$/i, '') ?? sourceId;
            sourceNodeMap.set(sourceId, {
              id: sourceId,
              title: basename,
              type: 'source',
              tags: [],
            });
          }
          addEdge(id, sourceId, 'derived_from');
        }
      }
    }

    if (opts.includeSources) {
      for (const sourceNode of sourceNodeMap.values()) {
        nodes.push(sourceNode);
      }
    }

    return { nodes, edges };
  }

  // ── Ingest ────────────────────────────────────────────────────────────────

  /** Pre-flight checks before ingesting a source: hash, drift, existing pages. */
  async ingestPrep(input: IngestPrepInput): Promise<IngestPrep> {
    const today = isoToday();
    const sha256 = rawSourceSha(input.content);
    const url = input.url?.trim() ?? '';

    let existingRaw: string | null = null;
    let storedSha256: string | null = null;
    let drift = false;

    if (url) {
      const versions = await this.findRawsByUrl(url);
      existingRaw =
        versions.find((v) => v.sha256 === sha256)?.path ?? versions.at(-1)?.path ?? null;
      if (existingRaw) {
        const raw = await readFileOr(this.abs(existingRaw), '');
        const stored = String(fm.parse(raw).data.sha256 ?? '').trim();
        storedSha256 = stored || null;
        drift = Boolean(stored) && stored !== sha256;
      }
    }

    let keywords = (input.keywords ?? []).filter((k) => k.trim());
    if (keywords.length === 0 && input.filename) {
      const stem = (input.filename.split('/').pop() ?? '').replace(/\.md$/i, '');
      keywords = stem
        .split(/[-_\s]+/)
        .filter((p) => p.length > 2)
        .slice(0, 6);
    }

    const proposedTitle =
      input.title?.trim() || (input.content.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? '');

    return {
      sha256,
      isNew: existingRaw === null,
      drift,
      existingRaw,
      storedSha256,
      existingPages: await this.findSimilarPages(proposedTitle, keywords, input.content),
      suggestedRawPath: suggestRawPath({ url, filename: input.filename, today }),
    };
  }

  /** Re-establish the sha256 baseline for a raw source file whose body has changed. */
  async rebaselineRawSource(relPath: string): Promise<{ path: string }> {
    const raw = await this.readRawOrNull(relPath);
    if (raw === null)
      throw Object.assign(new Error(`Raw file not found: ${relPath}`), { code: 'ENOENT' });
    const { data, body } = fm.parse(raw);
    await this.writeFileRel(relPath, serializeRawSource(String(data.source_url ?? ''), body));
    this.logger.debug(`Rebaselined raw source ${relPath}`);
    return { path: relPath };
  }

  /**
   * Write an immutable raw source file with provenance frontmatter. An existing
   * file is never replaced: the same source is reused, a different one is saved
   * beside it. Returns the path actually used.
   */
  async saveRawSource(opts: SaveRawOptions): Promise<{ path: string }> {
    await this.assertNotArchived();
    const preferred = opts.path ?? suggestRawPath({ url: opts.sourceUrl, today: isoToday() });
    const content = serializeRawSource(opts.sourceUrl, opts.content);

    for (let attempt = 1; ; attempt++) {
      const rel = attempt === 1 ? preferred : preferred.replace(/(\.md)?$/, `-${attempt}$1`);
      const target = this.abs(rel);
      await fs.mkdir(path.dirname(target), { recursive: true });
      try {
        // `wx` fails if the file exists, so two concurrent saves cannot collide.
        await fs.writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
        this.logger.debug(`Saved raw source ${rel}`);
        return { path: rel };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
      if (isSameRawSource(await readFileOr(target, ''), content)) return { path: rel };
    }
  }

  // ── Write ─────────────────────────────────────────────────────────────────

  /**
   * Upsert one wiki page: write it, update index.md, append a log entry.
   * Soft violations (few links, unknown tags) return warnings; malformed input
   * throws. Lint remains the authoritative health check.
   */
  async commitPage(page: PageInput): Promise<CommitResult> {
    if (!page.title.trim()) {
      throw new Error('commitPage: page.title is required.');
    }
    const today = isoToday();

    // `as_of` is when the recorded event happened. Episodes always have one
    // (defaulting to today) because their filename leads with it; other types
    // carry it only when the caller supplies it.
    let asOf: string | undefined;
    if (page.asOf !== undefined) {
      asOf = normalizeDate(page.asOf);
      if (asOf === undefined) {
        throw new Error(`commitPage: asOf must be an ISO date (YYYY-MM-DD), got "${page.asOf}".`);
      }
    } else if (page.type === 'episode') {
      asOf = today;
    }
    const rel = page.relPath ?? pagePathFor(page.type, page.title, asOf);

    const existing = await this.readRawOrNull(rel);
    const created = existing === null;
    const priorData = existing ? fm.parse(existing).data : {};

    const mergedSources = unique([...asStringArray(priorData.sources), ...page.sources]);
    const frontmatter = pruneUndefined({
      title: page.title,
      created: created ? today : (normalizeDate(priorData.created) ?? today),
      updated: today,
      type: page.type,
      tags: page.tags,
      sources: mergedSources,
      confidence: page.confidence,
      contested: page.contested,
      contradictions: page.contradictions,
      as_of: asOf,
      git: page.git,
      supersedes: page.supersedes,
    });

    const missing = fm.missingRequired(frontmatter);
    if (missing.length) {
      throw new Error(`commitPage: missing required frontmatter: ${missing.join(', ')}.`);
    }

    await this.writeFileRel(rel, fm.serialize(frontmatter, page.body));

    // Update index.md with the new entry + refreshed meta.
    const paths = await this.listContentPaths();
    const summary = page.summary?.trim() || page.title;
    let index = await readFileOr(this.abs(INDEX_FILE), '');
    if (page.type === 'episode') {
      // Episodes are many and small: one pointer line, not a bullet each.
      index = nav.upsertEpisodePointer(index, await this.episodePointer(paths));
    } else {
      index = nav.upsertIndexEntry(index, {
        type: page.type,
        stem: pageStem(rel),
        title: page.title,
        summary,
      });
    }
    index = nav.setIndexMeta(index, { today, totalPages: paths.length });
    await this.writeFileRel(INDEX_FILE, index);

    await this.appendLog({
      action: created ? 'ingest' : 'update',
      subject: page.title,
      files: [rel],
    });

    if (this.embeddingProvider) {
      try {
        await this.updatePageEmbedding(rel, page.body, this.embeddingProvider);
      } catch (err) {
        // Embedding is best-effort. A provider failure (e.g. Ollama 404 when the
        // model isn't loaded) must not abort a successful page write.
        const reason = describeEmbeddingError(err);
        this.logger.warn(
          `commitPage: embedding update failed (${reason}) — page written, embeddings skipped`,
          { rel, err },
        );
      }
    }

    return { path: rel, created, warnings: this.pageWarnings(page, paths) };
  }

  /**
   * The episode count and the three most recent, for the index pointer line.
   * Episode filenames lead with their as-of date, so a descending sort by path
   * is newest first.
   */
  private async episodePointer(
    contentPaths: string[],
  ): Promise<{ count: number; recent: nav.EpisodePointerEntry[] }> {
    const episodes = contentPaths
      .filter((p) => p.startsWith(`${EPISODES_DIR}/`))
      .sort()
      .reverse();
    const recent: nav.EpisodePointerEntry[] = [];
    for (const rel of episodes.slice(0, 3)) {
      const raw = await this.readRawOrNull(rel);
      if (raw === null) continue;
      const data = fm.parse(raw).data;
      const datePrefix = /^(\d{4}-\d{2}-\d{2})-/.exec(path.posix.basename(rel))?.[1];
      recent.push({
        stem: pageStem(rel),
        title: String(data.title ?? pageStem(rel)),
        asOf: normalizeDate(data.as_of) ?? datePrefix ?? '',
      });
    }
    return { count: episodes.length, recent };
  }

  /** Insert a `[[wikilink]]` to `toPage` under `fromPage`'s Related Pages. */
  async addCrossLink(opts: { fromPage: string; toPage: string }): Promise<CommitResult> {
    const raw = await this.readRawOrNull(opts.fromPage);
    if (raw === null) {
      throw new Error(`addCrossLink: page not found: ${opts.fromPage}`);
    }
    const today = isoToday();
    const { data, body } = fm.parse(raw);
    const targetStem = pageStem(opts.toPage);
    const link = `[[${targetStem}]]`;

    const warnings: Warning[] = [];
    let newBody = body;
    if (body.includes(link)) {
      warnings.push({ code: 'missing-related', message: 'Cross-link already present.' });
    } else {
      newBody = insertRelatedLink(body, link);
    }

    const frontmatter = pruneUndefined({ ...data, updated: today });
    await this.writeFileRel(opts.fromPage, fm.serialize(frontmatter, newBody));
    await this.appendLog({
      action: 'update',
      subject: `cross-link ${pageStem(opts.fromPage)} → ${targetStem}`,
    });
    return { path: opts.fromPage, created: false, warnings };
  }

  // ── Delete ────────────────────────────────────────────────────────────────

  /** What deleting a page would affect. Writes nothing. */
  async previewDelete(relPath: string): Promise<DeletePreview> {
    const { title, isTarget, others } = await this.deleteContext(relPath);
    const backlinks: string[] = [];
    for (const rel of others) {
      const { data, body } = fm.parse(await readFileOr(this.abs(rel), ''));
      const refs = [
        ...extractWikilinks(body),
        ...asStringArray(data.contradictions),
        ...asStringArray(data.supersedes),
      ];
      if (refs.some((ref) => isTarget(normalizeLink(ref)))) backlinks.push(rel);
    }
    return { path: relPath, title, backlinks };
  }

  /**
   * Move a content page to `.trash/`, unlink the pages that reference it, and
   * update index.md and log.md. `raw/` sources are left in place.
   */
  async deletePage(relPath: string): Promise<DeleteResult> {
    await this.assertNotArchived();
    const { title, isTarget } = await this.deleteContext(relPath);
    const { backlinks } = await this.previewDelete(relPath);

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const trashPath = `.trash/${pageStem(relPath)}.${stamp}.md`;
    await fs.mkdir(path.dirname(this.abs(trashPath)), { recursive: true });
    await fs.rename(this.abs(relPath), this.abs(trashPath));

    for (const rel of backlinks) {
      const { data, body } = fm.parse(await fs.readFile(this.abs(rel), 'utf8'));
      for (const key of ['contradictions', 'supersedes']) {
        if (data[key] === undefined) continue;
        const kept = asStringArray(data[key]).filter((v) => !isTarget(normalizeLink(v)));
        if (kept.length) data[key] = kept;
        else delete data[key];
      }
      await this.writeFileRel(rel, fm.serialize(data, unlink(body, isTarget, title)));
    }

    const paths = await this.listContentPaths();
    let index = await readFileOr(this.abs(INDEX_FILE), '');
    index = unlink(nav.removeIndexEntry(index, isTarget), isTarget, title);
    index = nav.upsertEpisodePointer(index, await this.episodePointer(paths));
    index = nav.setIndexMeta(index, { today: isoToday(), totalPages: paths.length });
    await this.writeFileRel(INDEX_FILE, index);

    await this.appendLog({ action: 'delete', subject: title, files: [relPath, trashPath] });
    return { path: relPath, title, trashPath, editedPages: backlinks };
  }

  /** Pages here that link to another wiki's page as `[[wikiId:path]]`. */
  async findExternalReferences(
    targetWikiId: string,
    targetRel: string,
    targetPages: string[],
  ): Promise<string[]> {
    const out: string[] = [];
    for (const rel of await this.listContentPaths()) {
      const body = extractBody(await readFileOr(this.abs(rel), ''));
      const hit = extractWikilinks(body).some((link) => {
        const ext = parseExternalRef(normalizeLink(link));
        return (
          ext?.wikiId === targetWikiId && resolveLinkTarget(ext.pagePath, targetPages) === targetRel
        );
      });
      if (hit) out.push(rel);
    }
    return out;
  }

  /** Validates a delete target and builds the "does this link point at it" test. */
  private async deleteContext(relPath: string): Promise<{
    title: string;
    isTarget: (link: string) => boolean;
    others: string[];
  }> {
    const [dir = '', name = '', ...rest] = relPath.split('/');
    if (
      rest.length > 0 ||
      !(WIKI_SUBDIRS as readonly string[]).includes(dir) ||
      !name.endsWith('.md') ||
      /^[_.]/.test(name)
    ) {
      throw Object.assign(new Error(`Not a deletable page: ${relPath}`), { code: 'EINVAL' });
    }
    const pages = await this.listContentPaths();
    if (!pages.includes(relPath)) {
      throw Object.assign(new Error(`Page not found: ${relPath}`), { code: 'ENOENT' });
    }
    const { title } = await this.readPage(relPath);
    const isTarget = (link: string): boolean => {
      const ext = parseExternalRef(link);
      if (ext && ext.wikiId !== this.wikiId) return false;
      return resolveLinkTarget(ext ? ext.pagePath : link, pages) === relPath;
    };
    return { title, isTarget, others: pages.filter((p) => p !== relPath) };
  }

  // ── Curation edits ────────────────────────────────────────────────────────
  // Mechanical changes a reviewed decision needs. Unlike commitPage() they
  // keep frontmatter keys they do not know about.

  /** Hash of a file as it is now, or null when it does not exist. */
  async pageHash(relPath: string): Promise<string | null> {
    this.assertInside(relPath);
    const raw = await this.readRawOrNull(relPath);
    return raw === null ? null : sha256Body(raw);
  }

  /** Copy the whole wiki, bar dot files, under `.trash/curation-<runId>/`. */
  async backup(runId: string): Promise<string> {
    const rel = `.trash/curation-${runId}`;
    this.assertInside(rel);
    await fs.mkdir(this.abs(rel), { recursive: true });
    for (const name of await fs.readdir(this.basePath)) {
      if (name.startsWith('.')) continue;
      await fs.cp(this.abs(name), this.abs(`${rel}/${name}`), { recursive: true });
    }
    return rel;
  }

  /** Replace a page's body, frontmatter fields, or both. A `null` metadata
   *  value removes that field. */
  async updatePage(
    relPath: string,
    change: { body?: string; metadata?: Record<string, unknown> },
  ): Promise<void> {
    this.assertContentPath(relPath);
    const { data, body } = fm.parse(await fs.readFile(this.abs(relPath), 'utf8'));
    const merged: Record<string, unknown> = { ...data, updated: isoToday(), ...change.metadata };
    for (const [key, value] of Object.entries(merged)) {
      if (value === null || value === undefined) delete merged[key];
    }
    const missing = fm.missingRequired(merged);
    if (missing.length) {
      throw new Error(`updatePage: missing required frontmatter: ${missing.join(', ')}.`);
    }
    await this.writeFileRel(relPath, fm.serialize(merged, change.body ?? body));

    const title = String(merged.title);
    if (title !== String(data.title)) {
      const stem = pageStem(relPath);
      const index = await readFileOr(this.abs(INDEX_FILE), '');
      await this.writeFileRel(
        INDEX_FILE,
        index.split(`[[${stem}|${String(data.title)}]]`).join(`[[${stem}|${title}]]`),
      );
    }
    await this.appendLog({ action: 'update', subject: title, files: [relPath] });
  }

  /**
   * Point every reference to `target` (body wikilinks, `contradictions`,
   * `supersedes`) at `replacement`, or turn it into plain text when there is
   * none. `target` may live in another wiki; `target.pages` is that wiki's page
   * list, taken before the target is moved or deleted. Returns edited pages.
   */
  async rewriteLinks(
    target: PageRef & { pages: string[] },
    replacement: PageRef | null,
  ): Promise<string[]> {
    const matches = (link: string): boolean => {
      const ext = parseExternalRef(link);
      if ((ext?.wikiId ?? this.wikiId) !== target.wikiId) return false;
      return resolveLinkTarget(ext ? ext.pagePath : link, target.pages) === target.path;
    };
    const edited: string[] = [];
    for (const rel of await this.listContentPaths()) {
      // The replacement must not end up linking to itself.
      const self = replacement?.wikiId === this.wikiId && replacement.path === rel;
      const to = self ? null : replacement;
      if (await this.rewritePageLinks(rel, matches, to, pageStem(target.path))) edited.push(rel);
    }
    return edited;
  }

  /** Retarget one link, as written in `relPath`, or turn it into plain text. */
  async retargetLink(relPath: string, link: string, to: PageRef | null): Promise<void> {
    this.assertContentPath(relPath);
    const wanted = normalizeLink(link);
    const changed = await this.rewritePageLinks(relPath, (l) => l === wanted, to, wanted);
    if (!changed) throw new Error(`retargetLink: ${relPath} has no link to ${link}.`);
  }

  /** Rename a page and its index entry. Rewrite links with rewriteLinks() first. */
  async movePage(from: string, to: string): Promise<void> {
    this.assertContentPath(from);
    this.assertContentPath(to);
    await this.assertNotArchived();
    if ((await this.readRawOrNull(to)) !== null) {
      throw new Error(`movePage: ${to} already exists.`);
    }
    await fs.mkdir(path.dirname(this.abs(to)), { recursive: true });
    await fs.rename(this.abs(from), this.abs(to));

    const index = await readFileOr(this.abs(INDEX_FILE), '');
    const oldStem = pageStem(from);
    await this.writeFileRel(
      INDEX_FILE,
      nav.removeIndexEntry(index, (link) => link === oldStem),
    );
    await this.addToIndex(to);
    await this.appendLog({ action: 'update', subject: `move ${from} → ${to}`, files: [to] });
  }

  // ── Moving a page to another wiki ─────────────────────────────────────────
  // exportPage() here, importPage() there, then rewriteLinks() and deletePage().

  /** Read a page as it should look in `toWikiId`: without `dropTags`, and with
   *  its own links still pointing where they did. Writes nothing. */
  async exportPage(
    relPath: string,
    toWikiId: string,
    dropTags: string[] = [],
  ): Promise<ExportedPage> {
    this.assertContentPath(relPath);
    const { data, body } = fm.parse(await fs.readFile(this.abs(relPath), 'utf8'));
    const pages = await this.listContentPaths();

    /** The link as the other wiki must write it, or null to leave it alone. */
    const moved = (link: string): string | null => {
      const normalized = normalizeLink(link);
      const ext = parseExternalRef(normalized);
      if (ext?.wikiId === toWikiId) return ext.pagePath;
      if (ext && ext.wikiId !== this.wikiId) return null;
      const found = resolveLinkTarget(ext ? ext.pagePath : normalized, pages);
      if (!found) return null;
      return found === relPath ? pageStem(found) : `${this.wikiId}:${pageStem(found)}`;
    };

    for (const key of ['contradictions', 'supersedes']) {
      if (data[key] === undefined) continue;
      data[key] = asStringArray(data[key]).map((value) => moved(value) ?? value);
    }
    const newBody = body.replace(/\[\[([^\]]+)\]\]/g, (whole, inner: string) => {
      const next = moved(inner);
      if (next === null) return whole;
      const alias = inner.split('|').slice(1).join('|');
      return `[[${next}${alias ? `|${alias}` : ''}]]`;
    });

    const dropped = new Set(dropTags.map((t) => t.toLowerCase()));
    const tags = asStringArray(data.tags).filter((t) => !dropped.has(t.toLowerCase()));
    if (data.tags !== undefined) data.tags = tags;

    const sources: ExportedPage['sources'] = [];
    const raw = this.abs('raw') + path.sep;
    for (const source of unique(asStringArray(data.sources))) {
      if (!path.resolve(this.basePath, source).startsWith(raw)) continue;
      const bytes = await fs.readFile(this.abs(source)).catch(() => null);
      if (bytes) sources.push({ path: source, data: new Uint8Array(bytes) });
    }
    return { path: relPath, content: fm.serialize(data, newBody), tags, sources };
  }

  /** Why a page cannot be imported here, or null when it can. */
  async importProblem(page: ExportedPage): Promise<string | null> {
    this.assertContentPath(page.path);
    if ((await this.readRawOrNull(page.path)) !== null) return `${page.path} already exists.`;
    for (const source of page.sources) {
      this.assertInside(source.path);
      const existing = await fs.readFile(this.abs(source.path)).catch(() => null);
      if (existing && !existing.equals(source.data)) {
        return `A different ${source.path} already exists.`;
      }
    }
    return null;
  }

  /** Write an exported page and its sources. Overwrites nothing. */
  async importPage(page: ExportedPage): Promise<void> {
    await this.assertNotArchived();
    const problem = await this.importProblem(page);
    if (problem) throw new Error(`importPage: ${problem}`);
    for (const source of page.sources) {
      await fs.mkdir(path.dirname(this.abs(source.path)), { recursive: true });
      await fs.writeFile(this.abs(source.path), source.data);
    }
    await this.writeFileRel(page.path, page.content);
    await this.addToIndex(page.path);
    await this.appendLog({
      action: 'create',
      subject: `moved in ${page.path}`,
      files: [page.path],
    });
  }

  /** List a page in index.md under the section for its type. */
  async addToIndex(relPath: string): Promise<void> {
    this.assertContentPath(relPath);
    const { data } = fm.parse(await fs.readFile(this.abs(relPath), 'utf8'));
    const paths = await this.listContentPaths();
    const title = String(data.title ?? pageStem(relPath));
    let index = await readFileOr(this.abs(INDEX_FILE), '');
    if (kindOfPage(relPath, data.type) === 'episode') {
      index = nav.upsertEpisodePointer(index, await this.episodePointer(paths));
    } else {
      index = nav.upsertIndexEntry(index, {
        type: fm.toFrontmatter(data).type,
        stem: pageStem(relPath),
        title,
        summary: title,
      });
    }
    await this.writeFileRel(
      INDEX_FILE,
      nav.setIndexMeta(index, { today: isoToday(), totalPages: paths.length }),
    );
  }

  /**
   * Split a page by lines. The first part keeps the path, and links to the
   * rest. Every line lands in exactly one part, so nothing is lost silently.
   * Returns the new pages. Nothing is written if any part is invalid.
   */
  async splitPage(relPath: string, parts: SplitPart[]): Promise<string[]> {
    this.assertContentPath(relPath);
    await this.assertNotArchived();
    const { data, body } = fm.parse(await fs.readFile(this.abs(relPath), 'utf8'));
    // Trailing blank lines are not lines a person can see or assign.
    const lines = body.trimEnd().split('\n');

    let next = 1;
    for (const part of parts) {
      if (part.start !== next || part.end < part.start) {
        throw new Error(`splitPage: the parts must cover every line once (line ${next}).`);
      }
      next = part.end + 1;
    }
    if (next !== lines.length + 1) {
      throw new Error(`splitPage: the parts must cover all ${lines.length} lines.`);
    }
    const [first, ...rest] = parts;
    if (!first || first.drop) throw new Error('splitPage: the first part cannot be dropped.');
    if (first.type !== String(data.type)) {
      throw new Error('splitPage: the first part keeps its type, since it keeps its path.');
    }

    const textOf = (part: SplitPart & { text?: string }) =>
      part.text ?? lines.slice(part.start - 1, part.end).join('\n');
    const today = isoToday();
    const taken = new Set([relPath]);
    const made: { rel: string; part: Extract<SplitPart, { title: string }> }[] = [];
    for (const part of rest) {
      if (part.drop) continue;
      const asOf = part.type === 'episode' ? today : undefined;
      const rel = pagePathFor(part.type, part.title, asOf);
      this.assertContentPath(rel);
      if (taken.has(rel) || (await this.readRawOrNull(rel)) !== null) {
        throw new Error(`splitPage: ${rel} already exists.`);
      }
      taken.add(rel);
      made.push({ rel, part });
    }

    for (const { rel, part } of made) {
      await this.commitPage({
        relPath: rel,
        type: part.type,
        title: part.title,
        tags: part.tags,
        sources: asStringArray(data.sources),
        body: textOf(part),
      });
    }
    const related = made.map(({ rel }) => `[[${pageStem(rel)}]]`);
    const kept = textOf(first);
    await this.updatePage(relPath, {
      body: related.length
        ? related.reduce((text, link) => insertRelatedLink(text, link), kept)
        : kept,
      metadata: { title: first.title, tags: first.tags },
    });
    return made.map((m) => m.rel);
  }

  /** Add, rename or remove a tag in SCHEMA.md. Rename and remove also retag
   *  every page that carries it. */
  async editTaxonomy(change: TaxonomyChange): Promise<void> {
    const schema = await readFileOr(this.abs(SCHEMA_FILE), '');
    await this.writeFileRel(SCHEMA_FILE, fm.editTaxonomySection(schema, change));
    this.taxonomy = fm.parseTaxonomy(await readFileOr(this.abs(SCHEMA_FILE), ''));

    if (change.op !== 'add') {
      const old = (change.op === 'rename' ? change.from : change.tag).toLowerCase();
      for (const rel of await this.listContentPaths()) {
        const { data } = fm.parse(await fs.readFile(this.abs(rel), 'utf8'));
        const tags = asStringArray(data.tags);
        if (!tags.some((t) => t.toLowerCase() === old)) continue;
        const next = tags.flatMap((t) => {
          if (t.toLowerCase() !== old) return [t];
          return change.op === 'rename' ? [change.to] : [];
        });
        await this.updatePage(rel, { metadata: { tags: unique(next) } });
      }
    }
    await this.appendLog({ action: 'update', subject: `taxonomy ${change.op}` });
  }

  private async rewritePageLinks(
    rel: string,
    matches: (normalized: string) => boolean,
    to: PageRef | null,
    fallbackLabel: string,
  ): Promise<boolean> {
    const { data, body } = fm.parse(await fs.readFile(this.abs(rel), 'utf8'));
    const next =
      to === null
        ? null
        : `${to.wikiId === this.wikiId ? '' : `${to.wikiId}:`}${pageStem(to.path)}`;
    let changed = false;

    for (const key of ['contradictions', 'supersedes']) {
      const values = asStringArray(data[key]);
      if (!values.some((v) => matches(normalizeLink(v)))) continue;
      const kept = unique(
        values.flatMap((v) => (matches(normalizeLink(v)) ? (next ? [next] : []) : [v])),
      );
      if (kept.length) data[key] = kept;
      else delete data[key];
      changed = true;
    }

    let newBody = body;
    if (extractWikilinks(body).some((link) => matches(normalizeLink(link)))) {
      newBody =
        next === null
          ? unlink(body, matches, fallbackLabel)
          : body.replace(/\[\[([^\]]+)\]\]/g, (whole, inner: string) => {
              if (!matches(normalizeLink(inner))) return whole;
              const alias = inner.split('|').slice(1).join('|');
              return `[[${next}${alias ? `|${alias}` : ''}]]`;
            });
      changed = true;
    }

    if (changed) await this.writeFileRel(rel, fm.serialize(data, newBody));
    return changed;
  }

  /** Reject a path that leaves the wiki directory. */
  private assertInside(relPath: string): void {
    const full = path.resolve(this.basePath, relPath);
    if (!full.startsWith(this.basePath + path.sep)) {
      throw Object.assign(new Error(`Path is outside the wiki: ${relPath}`), { code: 'EINVAL' });
    }
  }

  /** Reject anything but `<page dir>/<name>.md`. */
  private assertContentPath(relPath: string): void {
    const [dir = '', name = '', ...rest] = relPath.split('/');
    if (
      rest.length > 0 ||
      !(WIKI_SUBDIRS as readonly string[]).includes(dir) ||
      !name.endsWith('.md') ||
      /^[_.]/.test(name)
    ) {
      throw Object.assign(new Error(`Not a wiki page path: ${relPath}`), { code: 'EINVAL' });
    }
  }

  // ── Bookkeeping / health ────────────────────────────────────────────────────

  /** Append a `## [date] action | subject` entry to log.md. */
  async log(opts: { action: string; subject: string; files?: string[] }): Promise<void> {
    await this.appendLog(opts);
  }

  /** Mark this wiki archived (index.md frontmatter `status: archived`),
   *  causing all subsequent writes to reject via writeFileRel()'s guard.
   *  Bypasses writeFileRel deliberately — the archival write itself must
   *  succeed even on an already-archived wiki (idempotent). */
  async archive(): Promise<void> {
    const raw = await readFileOr(this.abs(INDEX_FILE), '');
    const { data, body } = fm.parse(raw);
    await fs.writeFile(this.abs(INDEX_FILE), fm.serialize({ ...data, status: 'archived' }, body));
  }

  /** Run all applicable lint checks and return a structured report. */
  async lint(
    registry?: {
      wikiIds: string[];
      onDiskDirs: string[];
      externalPages?: Map<string, string[]>;
      externalInbound?: Set<string>;
    },
    /** `duplicates: false` skips the similarity search, the one costly check. */
    opts: { duplicates?: boolean } = {},
  ): Promise<LintReport> {
    const ctx = await this.buildLintContext(registry);
    if (opts.duplicates !== false) ctx.duplicates = await this.findDuplicatePairs(ctx.pages);
    return runLint(ctx);
  }

  /** The `targetPages` of wiki `targetWikiId` that this wiki links to. */
  async externalLinkTargets(targetWikiId: string, targetPages: string[]): Promise<string[]> {
    const out: string[] = [];
    for (const rel of await this.listContentPaths()) {
      const body = extractBody(await readFileOr(this.abs(rel), ''));
      for (const link of extractWikilinks(body)) {
        const ext = parseExternalRef(normalizeLink(link));
        if (ext?.wikiId !== targetWikiId) continue;
        const target = resolveLinkTarget(ext.pagePath, targetPages);
        if (target) out.push(target);
      }
    }
    return out;
  }

  /** Each likely duplicate pair once, by the same test as the duplicate check
   *  on write. Episodes are immutable records and are never compared. */
  private async findDuplicatePairs(pages: LintPage[]): Promise<[string, string][]> {
    const compared = pages.filter((p) => kindOfPage(p.relPath, p.frontmatter.type) !== 'episode');
    const texts = new Map(compared.map((p) => [p.relPath, p.content]));
    const pairs = new Map<string, [string, string]>();
    for (const page of compared) {
      const title = String(page.frontmatter.title ?? pageStem(page.relPath));
      const matches = await this.findSimilarPages(title, [], page.body, {
        pages: texts,
        exclude: page.relPath,
      });
      for (const match of matches) {
        const pair = [page.relPath, match].sort() as [string, string];
        pairs.set(pair.join('|'), pair);
      }
    }
    return [...pairs.values()];
  }

  /**
   * Re-embed all content pages whose SHA has changed since the last index run.
   * No-op when no embeddingProvider was supplied at load time.
   * Calls onProgress(done, total) after each batch so callers can track progress.
   */
  async reIndex(onProgress?: (done: number, total: number) => void): Promise<void> {
    const provider = this.embeddingProvider;
    if (!provider) return;

    const paths = await this.listContentPaths();
    const total = paths.length;
    if (total === 0) {
      onProgress?.(0, 0);
      return;
    }

    const index = await this.loadEmbeddingIndex(provider);

    const stale: Array<{ rel: string; sha: string; body: string }> = [];
    for (const rel of paths) {
      const raw = (await this.readRawOrNull(rel)) ?? '';
      const sha = sha256Body(raw);
      if (index.needsUpdate(rel, sha)) {
        stale.push({ rel, sha, body: extractBody(raw) });
      }
    }

    const BATCH_SIZE = 10;
    let done = 0;
    for (let i = 0; i < stale.length; i += BATCH_SIZE) {
      const batch = stale.slice(i, i + BATCH_SIZE);
      const vecs = await provider.embed(batch.map((p) => p.body));
      batch.forEach(({ rel, sha }, j) => index.set(rel, sha, vecs[j] ?? []));
      done += batch.length;
      onProgress?.(done, total);
    }

    if (stale.length > 0) await index.save(this.basePath);
    onProgress?.(total, total);
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  private abs(rel: string): string {
    return path.join(this.basePath, rel);
  }

  /** Throws if this wiki's index.md frontmatter marks it archived. Checked
   *  independently of any DB/registry state — see writeFileRel(). */
  private async assertNotArchived(): Promise<void> {
    const raw = await readFileOr(this.abs(INDEX_FILE), '');
    const { data } = fm.parse(raw);
    if (data.status === 'archived') {
      throw new Error('This wiki domain is archived — writes are not permitted.');
    }
  }

  private async writeFileRel(rel: string, content: string): Promise<void> {
    await this.assertNotArchived();
    const target = this.abs(rel);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
  }

  private async readRawOrNull(rel: string): Promise<string | null> {
    return readFileOrNull(this.abs(rel));
  }

  private async appendLog(opts: {
    action: string;
    subject: string;
    files?: string[];
  }): Promise<void> {
    const entry = nav.formatLogEntry({ today: isoToday(), ...opts });
    const current = await readFileOr(this.abs(LOG_FILE), '');
    const separator = current.endsWith('\n') || current === '' ? '' : '\n';
    await this.writeFileRel(LOG_FILE, `${current}${separator}\n${entry}`);
  }

  /** Content-page paths (relative) across all wiki subdirectories. */
  private async listContentPaths(): Promise<string[]> {
    const out: string[] = [];
    for (const subdir of WIKI_SUBDIRS) {
      const dir = this.abs(subdir);
      let names: string[];
      try {
        names = await fs.readdir(dir);
      } catch {
        continue;
      }
      for (const name of names.sort()) {
        if (name.endsWith('.md') && !name.startsWith('_')) out.push(`${subdir}/${name}`);
      }
    }
    return out;
  }

  /** Every saved version of a URL, oldest path name first. */
  private async findRawsByUrl(url: string): Promise<{ path: string; sha256: string }[]> {
    const found: { path: string; sha256: string }[] = [];
    const stack = [this.abs('raw')];
    while (stack.length) {
      const dir = stack.pop()!;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.name.endsWith('.md')) {
          const { data } = fm.parse(await readFileOr(full, ''));
          if (String(data.source_url ?? '').trim() === url) {
            found.push({
              path: path.relative(this.basePath, full),
              sha256: String(data.sha256 ?? '').trim(),
            });
          }
        }
      }
    }
    return found.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }

  private pageWarnings(page: PageInput, paths: string[]): Warning[] {
    const warnings: Warning[] = [];
    const rel = page.relPath ?? pagePathFor(page.type, page.title);
    if (outboundLinkCount(page.body, paths, rel) < MIN_OUTBOUND_LINKS) {
      warnings.push({
        code: 'few-wikilinks',
        message: `Page has fewer than ${MIN_OUTBOUND_LINKS} resolvable outbound wikilinks.`,
      });
    }
    if (this.taxonomy.size) {
      for (const tag of page.tags) {
        if (!this.taxonomy.has(tag.toLowerCase().trim())) {
          warnings.push({
            code: 'unknown-tag',
            message: `Tag "${tag}" is not in the SCHEMA.md taxonomy.`,
          });
        }
      }
    }
    return warnings;
  }

  private async buildLintContext(registry?: {
    wikiIds: string[];
    onDiskDirs: string[];
    externalPages?: Map<string, string[]>;
    externalInbound?: Set<string>;
  }): Promise<LintContext> {
    const paths = await this.listContentPaths();
    const pages: LintPage[] = [];
    for (const rel of paths) {
      const raw = await readFileOr(this.abs(rel), '');
      const { data, body } = fm.parse(raw);
      pages.push({
        relPath: rel,
        frontmatter: data,
        body,
        content: raw,
        lineCount: raw.split('\n').length,
      });
    }

    const [index, log] = await Promise.all([
      readFileOr(this.abs(INDEX_FILE), ''),
      readFileOr(this.abs(LOG_FILE), ''),
    ]);

    return {
      pages,
      indexContent: index,
      logEntryCount: nav.countLogEntries(log),
      taxonomy: this.taxonomy,
      rawFiles: await this.loadRawFiles(),
      today: isoToday(),
      registryWikiIds: registry?.wikiIds,
      onDiskWikiDirs: registry?.onDiskDirs,
      externalPages: registry?.externalPages,
      externalInbound: registry?.externalInbound,
    };
  }

  private async loadEmbeddingIndex(provider: EmbeddingAdapter): Promise<EmbeddingIndex> {
    if (!this.embeddingIndex || this.embeddingIndex.model !== provider.model) {
      this.embeddingIndex = await EmbeddingIndex.load(this.basePath, provider.model);
    }
    return this.embeddingIndex;
  }

  private async updatePageEmbedding(
    rel: string,
    body: string,
    provider: EmbeddingAdapter,
  ): Promise<void> {
    const index = await this.loadEmbeddingIndex(provider);
    const sha = sha256Body(body);
    if (!index.needsUpdate(rel, sha)) return;
    const [vec] = await provider.embed([body]);
    index.set(rel, sha, vec ?? []);
    await index.save(this.basePath);
    this.logger.debug(`Updated embedding for ${rel}`);
  }

  private async loadRawFiles(): Promise<LintRawFile[]> {
    const rawDir = this.abs('raw');
    const out: LintRawFile[] = [];
    const stack = [rawDir];
    while (stack.length) {
      const dir = stack.pop()!;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          stack.push(full);
        } else if (entry.name.endsWith('.md')) {
          const raw = await readFileOr(full, '');
          const stored = String(fm.parse(raw).data.sha256 ?? '').trim();
          out.push({
            relPath: path.relative(this.basePath, full),
            storedSha: stored || null,
            actualSha: sha256Body(raw),
          });
        }
      }
    }
    return out;
  }
}

// ── Module-level helpers ──────────────────────────────────────────────────────

async function writeIfAbsent(target: string, content: string): Promise<void> {
  try {
    await fs.access(target);
  } catch {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content, 'utf8');
  }
}

async function readFileOr(target: string, fallback: string): Promise<string> {
  return (await readFileOrNull(target)) ?? fallback;
}

/** Lowercased, de-duplicated set of a text's significant words (length > 2),
 *  used by lexical duplicate-detection comparisons. */
function significantWords(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 2),
  );
}

async function readFileOrNull(target: string): Promise<string | null> {
  try {
    return await fs.readFile(target, 'utf8');
  } catch {
    return null;
  }
}

function unique<T>(items: T[]): T[] {
  return [...new Set(items)];
}

/** Produce a human-readable reason string from an embedding provider error.
 * The OpenAI SDK (used by both OllamaEmbeddingProvider and
 * OpenAIEmbeddingProvider) surfaces HTTP failures as objects with a numeric
 * `status` field; network-level failures surface as Node.js ErrnoExceptions
 * with a `code` field. */
function describeEmbeddingError(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    if (typeof e['status'] === 'number') {
      if (e['status'] === 404) {
        return 'embedding model not found — check that the model is loaded in Ollama (status 404)';
      }
      if (e['status'] === 503 || e['status'] === 502) {
        return `embedding service unavailable (status ${e['status']})`;
      }
      return `HTTP ${e['status']} from embedding provider`;
    }
    if (typeof e['code'] === 'string') {
      if (e['code'] === 'ECONNREFUSED') return 'embedding service not reachable (ECONNREFUSED)';
      if (e['code'] === 'ENOTFOUND') return 'embedding service host not found (ENOTFOUND)';
      return `network error: ${e['code']}`;
    }
    if (typeof e['message'] === 'string') return e['message'];
  }
  return String(err);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function pruneUndefined<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined)) as T;
}

/** Insert a link under a `## Related Pages` section, creating one if absent. */
function insertRelatedLink(body: string, link: string): string {
  const bullet = `- ${link}`;
  const lines = body.split('\n');
  const headingIdx = lines.findIndex((l) => /^#{2,3}\s+Related Pages\s*$/i.test(l));
  if (headingIdx === -1) {
    const trimmed = body.replace(/\n+$/, '');
    return `${trimmed}\n\n## Related Pages\n${bullet}\n`;
  }
  let insertAt = headingIdx + 1;
  if (lines[insertAt]?.trim() === '') insertAt++;
  lines.splice(insertAt, 0, bullet);
  return lines.join('\n');
}

// Re-export the slug helper for consumers that derive paths themselves.
export { slugify };
