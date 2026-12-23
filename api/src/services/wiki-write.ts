import { promises as fs } from 'node:fs';
import path from 'node:path';
import { WIKI_SUBDIRS } from '@tkottke90/llm-wiki';
import type {
  DeletePreview,
  DeleteResult,
  GitAnchor,
  LlmWiki,
  PageType,
  Warning,
  WikiRegistry,
} from '@tkottke90/llm-wiki';
import { getWikiRegistry } from './wiki.js';
import { getWorkspaceStore, type WorkspaceStore } from './workspace-store.js';
import { isWikiDomainArchived } from './wiki-archive-guard.js';
import { checkWikiWrite, type WikiWriteDenial, type WikiWriteScope } from './wiki-write-scope.js';
import { stampGitAnchor } from './wiki-git-anchor.js';

export interface WikiWriteResult {
  path: string; // relative to the wiki root
  title: string;
  created: boolean;
  warnings: Warning[];
}

// allowedWikiId is set only for a 'locked' denial — it names the one wiki
// the conversation may write to, so the agent can retry against it.
export interface WikiForbiddenResult {
  status: 'wiki_forbidden';
  wikiId: string;
  reason: WikiWriteDenial;
  allowedWikiId?: string;
}

export type CreateWikiPageResult =
  | { status: 'written'; result: WikiWriteResult }
  | { status: 'dry_run'; title: string; wikiId: string; section: PageType }
  | { status: 'duplicate'; existingPath: string; existingTitle: string }
  | { status: 'wiki_unavailable' }
  | { status: 'unknown_wiki'; wikiId: string }
  | WikiForbiddenResult
  | { status: 'wiki_archived'; wikiId: string }
  // Every path in `supersedes` must name an existing page in this wiki; these did not.
  | { status: 'invalid_supersedes'; paths: string[] };

export interface CreateWikiPageParams {
  wikiId: string;
  title: string;
  content: string;
  section: PageType; // 'entity' | 'concept' | 'comparison' | 'query' | 'summary' | 'episode' | 'runbook'
  tags?: string[];
  sources?: string[];
  summary?: string;
  confidence?: 'high' | 'medium' | 'low';
  contested?: boolean;
  contradictions?: string[];
  dryRun?: boolean;
  // Skip duplicate detection — only use after reading the blocking page and
  // confirming these are genuinely different documents.
  force?: boolean;
  // The workspace this write happens from. Its repository, if it has one, is
  // what the page's Git Anchor is stamped against; without it no anchor is set.
  workspaceId?: string;
  // ISO date (YYYY-MM-DD) the recorded event happened, for an episode. Defaults to today.
  asOf?: string;
  // Repository files the page is about. Code keeps only the ones git recognizes.
  gitPaths?: string[];
  // Older pages (wiki-relative) this page follows or replaces. Each must exist.
  supersedes?: string[];
}

// A `supersedes` entry must name a content page that exists in this wiki. The
// value comes from a model, so it is checked the same way updateWikiPage checks
// an agent-supplied `path`: it must resolve inside the wiki, in a content
// directory, to a file that exists. The `.md` may be omitted. Returns the
// normalized pages, and the entries that did not qualify.
async function resolveSupersedes(
  wikiBasePath: string,
  entries: string[],
): Promise<{ valid: string[]; invalid: string[] }> {
  const base = path.resolve(wikiBasePath);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const entry of entries) {
    const rel = (entry.endsWith('.md') ? entry : `${entry}.md`).replace(/^(\.\/)+/, '');
    const segments = rel.split('/');
    const target = path.resolve(base, rel);
    const inContentDir =
      segments.length === 2 &&
      (WIKI_SUBDIRS as readonly string[]).includes(segments[0]!) &&
      target.startsWith(base + path.sep);
    let exists = false;
    if (inContentDir) {
      try {
        exists = (await fs.stat(target)).isFile();
      } catch {
        exists = false;
      }
    }
    if (exists) {
      if (!valid.includes(rel)) valid.push(rel);
    } else {
      invalid.push(entry);
    }
  }
  return { valid, invalid };
}

export function scopeDenial(scope: WikiWriteScope, wikiId: string): WikiForbiddenResult | null {
  const check = checkWikiWrite(scope, wikiId);
  if (check.allowed) return null;
  return {
    status: 'wiki_forbidden',
    wikiId,
    reason: check.reason,
    ...(scope.kind === 'locked' ? { allowedWikiId: scope.wikiId } : {}),
  };
}

// Test-only escape hatch on both functions below: an already-constructed
// registry, used in place of getWikiRegistry(). Production callers never
// set this — same pattern as after-agent.ts's `llm?` param on
// runAfterAgentPipeline(). getWikiRegistry() is a lazy, process-wide
// singleton bound to env.wikiRoot with no other way to redirect it to a
// temp test directory.
export async function createWikiPage(
  params: CreateWikiPageParams,
  registry?: WikiRegistry,
  // Which wikis this conversation may write to — see wiki-write-scope.ts.
  // Left undefined (evals, unit tests), writes are unrestricted.
  scope?: WikiWriteScope,
  // Test-injection escape hatch, same rationale as `registry` above.
  store?: WorkspaceStore,
): Promise<CreateWikiPageResult> {
  const {
    wikiId,
    title,
    content,
    section,
    tags = [],
    sources = [],
    summary,
    confidence,
    contested,
    contradictions,
    dryRun,
    force,
    workspaceId,
    asOf,
    gitPaths,
    supersedes,
  } = params;

  let reg = registry;
  if (!reg) {
    try {
      reg = await getWikiRegistry();
    } catch {
      return { status: 'wiki_unavailable' };
    }
  }

  let wiki;
  try {
    wiki = await reg.load(wikiId);
  } catch {
    return { status: 'unknown_wiki', wikiId };
  }

  const forbidden = scope && scopeDenial(scope, wikiId);
  if (forbidden) return forbidden;

  if (isWikiDomainArchived(wikiId, store ?? getWorkspaceStore())) {
    return { status: 'wiki_archived', wikiId };
  }

  // Checked before the dry run so a preview reports a bad `supersedes` too.
  let validSupersedes: string[] | undefined;
  if (supersedes?.length) {
    const resolved = await resolveSupersedes(wiki.basePath, supersedes);
    if (resolved.invalid.length) return { status: 'invalid_supersedes', paths: resolved.invalid };
    validSupersedes = resolved.valid;
  }

  // Episodes are never merged into an existing page, so two similar episodes
  // are not duplicates: the duplicate check does not apply to them.
  const prep =
    section === 'episode' ? undefined : await wiki.ingestPrep({ content, title, keywords: tags });
  if (!force && prep?.existingPages[0]) {
    const blockingPath = prep.existingPages[0];
    let existingTitle = blockingPath.split('/').pop()?.replace(/\.md$/, '') ?? blockingPath;
    try {
      const blockingPage = await wiki.readPage(blockingPath);
      existingTitle = String(blockingPage.frontmatter.title ?? existingTitle);
    } catch {
      // leave existingTitle as the filename stem
    }
    return { status: 'duplicate', existingPath: blockingPath, existingTitle };
  }

  if (dryRun) {
    return { status: 'dry_run', title, wikiId, section };
  }

  const git = await stampGitAnchor({
    store: store ?? getWorkspaceStore(),
    workspaceId,
    proposedPaths: gitPaths,
  });

  const result = await wiki.commitPage({
    type: section,
    title,
    tags,
    sources,
    body: content,
    summary,
    confidence,
    contested,
    contradictions,
    asOf,
    git,
    supersedes: validSupersedes,
    relPath: undefined,
  });

  return { status: 'written', result: { ...result, title } };
}

export type UpdateWikiPageResult =
  | { status: 'written'; result: WikiWriteResult; deletedSections: string[] }
  | { status: 'dry_run'; path: string; existingBody: string; proposedBody: string }
  | { status: 'not_found' }
  | { status: 'invalid_path' }
  | { status: 'wiki_unavailable' }
  | { status: 'unknown_wiki'; wikiId: string }
  | WikiForbiddenResult
  | { status: 'wiki_archived'; wikiId: string };

export interface UpdateWikiPageParams {
  wikiId: string;
  path: string;
  content: string;
  // 'replace' (default): content replaces the entire page body.
  // 'append': content is appended after the existing body. Pass only the new
  // sections — no need to read and repeat the existing page.
  mode?: 'replace' | 'append';
  tags?: string[]; // omitted -> reuse existing page's tags
  sources?: string[]; // omitted -> reuse existing page's sources
  summary?: string;
  confidence?: 'high' | 'medium' | 'low'; // omitted -> reuse existing page's value
  contested?: boolean; // omitted -> reuse existing page's value
  contradictions?: string[]; // omitted -> reuse existing page's value
  dryRun?: boolean;
  // Used to re-stamp the page's Git Anchor on a full rewrite ('replace' mode).
  // An 'append' never re-stamps: it adds to a page whose other claims were not
  // rechecked, so it must not make the whole page look freshly verified.
  workspaceId?: string;
  // Repository files the rewritten page is about. Code keeps only the ones git recognizes.
  gitPaths?: string[];
}

function extractH2Sections(body: string): string[] {
  return body
    .split('\n')
    .filter((line) => /^## /.test(line))
    .map((line) => line.replace(/^## /, '').trim());
}

export async function updateWikiPage(
  params: UpdateWikiPageParams,
  registry?: WikiRegistry,
  // Which wikis this conversation may write to — see wiki-write-scope.ts.
  // Left undefined (evals, unit tests), writes are unrestricted.
  scope?: WikiWriteScope,
  // Test-injection escape hatch, same rationale as `registry` above.
  store?: WorkspaceStore,
): Promise<UpdateWikiPageResult> {
  const {
    wikiId,
    path: relPath,
    content,
    mode = 'replace',
    tags,
    sources,
    summary,
    confidence,
    contested,
    contradictions,
    dryRun,
    workspaceId,
    gitPaths,
  } = params;

  let reg = registry;
  if (!reg) {
    try {
      reg = await getWikiRegistry();
    } catch {
      return { status: 'wiki_unavailable' };
    }
  }

  let wiki;
  try {
    wiki = await reg.load(wikiId);
  } catch {
    return { status: 'unknown_wiki', wikiId };
  }

  const forbidden = scope && scopeDenial(scope, wikiId);
  if (forbidden) return forbidden;

  if (isWikiDomainArchived(wikiId, store ?? getWorkspaceStore())) {
    return { status: 'wiki_archived', wikiId };
  }

  // Path-escape guard — LlmWiki's own abs() is a bare path.join with no
  // traversal check. This is the first write path that accepts an
  // arbitrary agent-supplied `path`, so the guard lives here. Compares
  // against base + path.sep (not a bare startsWith) so a sibling dir
  // sharing the base as a string prefix (e.g. /tmp/wiki vs /tmp/wiki-evil)
  // can't slip through.
  const base = path.resolve(wiki.basePath);
  const target = path.resolve(wiki.basePath, relPath);
  if (target !== base && !target.startsWith(base + path.sep)) {
    return { status: 'invalid_path' };
  }

  let existing;
  try {
    existing = await wiki.readPage(relPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { status: 'not_found' };
    }
    throw err; // unexpected I/O error — not a modeled result variant
  }

  // In append mode, combine bodies here so the rest of the function (carry-
  // forward, dryRun, deletedSections, commitPage) all see the merged body.
  const effectiveContent = mode === 'append' ? `${existing.content}\n\n${content}` : content;

  // Carry forward tags/sources when omitted. commitPage() unions `sources`
  // internally regardless of what's passed, so this is redundant-but-
  // harmless for sources — but tags is a straight overwrite in
  // commitPage(), so this is the only thing preventing an omitted `tags`
  // from silently wiping the page's existing tags. Doing both explicitly
  // keeps the two params symmetric.
  const effectiveTags = tags ?? existing.frontmatter.tags;
  const effectiveSources = sources ?? existing.frontmatter.sources;
  const effectiveConfidence =
    confidence !== undefined
      ? confidence
      : (existing.frontmatter.confidence as 'high' | 'medium' | 'low' | undefined);
  const effectiveContested =
    contested !== undefined ? contested : (existing.frontmatter.contested as boolean | undefined);
  const effectiveContradictions =
    contradictions !== undefined
      ? contradictions
      : (existing.frontmatter.contradictions as string[] | undefined);

  if (dryRun) {
    return {
      status: 'dry_run',
      path: relPath,
      existingBody: existing.content,
      proposedBody: effectiveContent,
    };
  }

  const existingSections = new Set(extractH2Sections(existing.content));
  const newSections = new Set(extractH2Sections(effectiveContent));
  const deletedSections = [...existingSections].filter((s) => !newSections.has(s));

  // as_of and supersedes are never re-stamped: they record what the page was
  // when written. The Git Anchor is re-stamped only by a full rewrite of a
  // non-episode page (the agent reconsidered the whole page against the current
  // subject). An append keeps the old anchor, and an episode is immutable, so
  // its anchor is stamped once. When there is nothing to stamp against (a
  // rewrite from a workspace with no repository) the existing anchor is kept
  // rather than dropped.
  const isEpisode = existing.frontmatter.type === 'episode';
  const restamped =
    mode === 'replace' && !isEpisode
      ? await stampGitAnchor({
          store: store ?? getWorkspaceStore(),
          workspaceId,
          proposedPaths: gitPaths,
        })
      : undefined;
  const effectiveGit: GitAnchor | undefined =
    restamped ?? (existing.frontmatter.git as GitAnchor | undefined);

  const result = await wiki.commitPage({
    type: existing.frontmatter.type,
    title: existing.title,
    tags: effectiveTags,
    sources: effectiveSources,
    body: effectiveContent,
    summary,
    confidence: effectiveConfidence,
    contested: effectiveContested,
    contradictions: effectiveContradictions,
    asOf: existing.frontmatter.as_of,
    git: effectiveGit,
    supersedes: existing.frontmatter.supersedes,
    relPath,
  });

  return { status: 'written', result: { ...result, title: existing.title }, deletedSections };
}

export type WikiDeleteFailure =
  | { status: 'not_found' }
  | { status: 'invalid_path' }
  | { status: 'wiki_unavailable' }
  | { status: 'unknown_wiki'; wikiId: string }
  | WikiForbiddenResult
  | { status: 'wiki_archived'; wikiId: string };

export interface ExternalLink {
  wikiId: string;
  path: string;
}

export type PreviewWikiDeleteResult = { status: 'ok'; preview: DeletePreview } | WikiDeleteFailure;

export type DeleteWikiPageResult =
  | { status: 'deleted'; result: DeleteResult & { externalLinks: ExternalLink[] } }
  | WikiDeleteFailure;

export interface DeleteWikiPageParams {
  wikiId: string;
  path: string;
}

// The guards both delete entry points share, in updateWikiPage's order. Path
// safety is the library's: it only accepts a file it lists as a content page.
async function loadForDelete(
  wikiId: string,
  registry?: WikiRegistry,
  scope?: WikiWriteScope,
  store?: WorkspaceStore,
): Promise<{ status: 'ok'; reg: WikiRegistry; wiki: LlmWiki } | WikiDeleteFailure> {
  let reg = registry;
  if (!reg) {
    try {
      reg = await getWikiRegistry();
    } catch {
      return { status: 'wiki_unavailable' };
    }
  }

  let wiki;
  try {
    wiki = await reg.load(wikiId);
  } catch {
    return { status: 'unknown_wiki', wikiId };
  }

  const forbidden = scope && scopeDenial(scope, wikiId);
  if (forbidden) return forbidden;

  if (isWikiDomainArchived(wikiId, store ?? getWorkspaceStore())) {
    return { status: 'wiki_archived', wikiId };
  }
  return { status: 'ok', reg, wiki };
}

function deleteFailure(err: unknown): WikiDeleteFailure {
  const code = (err as NodeJS.ErrnoException).code;
  if (code === 'EINVAL') return { status: 'invalid_path' };
  if (code === 'ENOENT') return { status: 'not_found' };
  throw err; // unexpected I/O error — not a modeled result variant
}

// Links from other wikis are reported, never edited: the delete was only
// authorised for this one. A wiki that cannot be read is skipped.
async function findExternalLinks(
  reg: WikiRegistry,
  wikiId: string,
  pagePath: string,
  pages: string[],
): Promise<ExternalLink[]> {
  const links: ExternalLink[] = [];
  for (const domain of reg.list()) {
    if (domain.id === wikiId) continue;
    try {
      const other = await reg.load(domain.id);
      const found = await other.findExternalReferences(wikiId, pagePath, pages);
      links.push(...found.map((path) => ({ wikiId: domain.id, path })));
    } catch {
      // skip
    }
  }
  return links;
}

/** What a delete would affect, after the same guards. Writes nothing. */
export async function previewWikiDelete(
  params: DeleteWikiPageParams,
  registry?: WikiRegistry,
  scope?: WikiWriteScope,
  store?: WorkspaceStore,
): Promise<PreviewWikiDeleteResult> {
  const loaded = await loadForDelete(params.wikiId, registry, scope, store);
  if (loaded.status !== 'ok') return loaded;
  try {
    return { status: 'ok', preview: await loaded.wiki.previewDelete(params.path) };
  } catch (err) {
    return deleteFailure(err);
  }
}

export async function deleteWikiPage(
  params: DeleteWikiPageParams,
  registry?: WikiRegistry,
  scope?: WikiWriteScope,
  store?: WorkspaceStore,
): Promise<DeleteWikiPageResult> {
  const { wikiId, path: pagePath } = params;
  const loaded = await loadForDelete(wikiId, registry, scope, store);
  if (loaded.status !== 'ok') return loaded;

  let pages: string[];
  let result: DeleteResult;
  try {
    // Read before deleting: other wikis' links resolve against this list.
    pages = (await loaded.wiki.listPages()).map((p) => p.filename);
    result = await loaded.wiki.deletePage(pagePath);
  } catch (err) {
    return deleteFailure(err);
  }
  const externalLinks = await findExternalLinks(loaded.reg, wikiId, pagePath, pages);
  return { status: 'deleted', result: { ...result, externalLinks } };
}
