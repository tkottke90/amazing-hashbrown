/**
 * Individual lint checks. Each is a pure function of a preloaded LintContext,
 * returning findings. No filesystem access here — the context is built once by
 * the caller and shared across all checks.
 */

import type { LintFinding } from '../../types.js';
import {
  extractWikilinks,
  normalizeLink,
  parseExternalRef,
  resolveLinkTarget,
  pageStem,
  pageBasename,
} from '../wikilinks.js';
import { missingRequired } from '../frontmatter.js';
import { normalizeDate } from '../dates.js';
import { kindOfPage } from '../paths.js';

/** A content page, preloaded for linting. */
export interface LintPage {
  /** Path relative to the wiki root (e.g. `entities/foo.md`). */
  relPath: string;
  frontmatter: Record<string, unknown>;
  body: string;
  /** Full file content (frontmatter + body), used for wikilink scanning. */
  content: string;
  lineCount: number;
}

/** A `raw/` source file, preloaded for drift detection. */
export interface LintRawFile {
  relPath: string;
  storedSha: string | null;
  actualSha: string;
}

/** Everything the checks need, loaded once. */
export interface LintContext {
  pages: LintPage[];
  indexContent: string;
  logEntryCount: number;
  taxonomy: Set<string>;
  rawFiles: LintRawFile[];
  /** ISO `YYYY-MM-DD`; anchors the staleness window. */
  today: string;
  /** Registry wiki ids — present only when linting through WikiRegistry. */
  registryWikiIds?: string[];
  /** Wiki directory names found on disk under the wiki root. */
  onDiskWikiDirs?: string[];
  /** Other registered wikis' page paths, keyed by wiki id — present only
   *  when linting through WikiRegistry. Used by checkCrossWikiLinks. */
  externalPages?: Map<string, string[]>;
  /** Pages of this wiki that another registered wiki links to — present only
   *  when linting through WikiRegistry. */
  externalInbound?: Set<string>;
  /** Likely duplicate page pairs. Computed by the caller, since comparing
   *  content needs the (async) similarity search. */
  duplicates?: [string, string][];
}

const LOG_ROTATION_LIMIT = 500;
const PAGE_SIZE_LIMIT = 200;
// Pages past this character count trigger the read-threshold truncation in
// wiki_read_page. A wiki entry that long is a structure problem, not a
// retrieval one — the warn nudges authors to split before the truncation
// becomes the first symptom anyone notices.
const READ_THRESHOLD_CHARS = 8000;
const STALE_DAYS = 90;
const TOMBSTONE_TAG = 'tombstone';

function pagePaths(ctx: LintContext): string[] {
  return ctx.pages.map((p) => p.relPath);
}

/** Episodes are immutable records: nothing is expected to link to them, list them or age them out. */
function isEpisode(page: LintPage): boolean {
  return kindOfPage(page.relPath, page.frontmatter.type) === 'episode';
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** Resolve a `supersedes` entry to a page in this wiki, with or without the `.md`. */
function resolveSupersedes(target: string, paths: Set<string>): string | null {
  if (paths.has(target)) return target;
  if (paths.has(`${target}.md`)) return `${target}.md`;
  return null;
}

/**
 * Older page -> the pages that supersede it, read from each page's `supersedes`.
 * The older page itself is never edited, so this is the only place that fact lives.
 * Cross-wiki references and self-references are ignored.
 */
function successorsByPage(ctx: LintContext): Map<string, string[]> {
  const paths = new Set(pagePaths(ctx));
  const successors = new Map<string, string[]>();
  for (const page of ctx.pages) {
    for (const target of stringList(page.frontmatter.supersedes)) {
      if (parseExternalRef(normalizeLink(target))) continue;
      const older = resolveSupersedes(target, paths);
      if (!older || older === page.relPath) continue;
      successors.set(older, [...(successors.get(older) ?? []), page.relPath]);
    }
  }
  return successors;
}

/** Tells whether a page in this wiki or another links to a given page. */
function linkedPages(ctx: LintContext): (page: LintPage) => boolean {
  const paths = pagePaths(ctx);
  const inbound = new Map<string, Set<string>>(paths.map((p) => [p, new Set()]));
  for (const page of ctx.pages) {
    for (const link of extractWikilinks(page.content)) {
      const target = resolveLinkTarget(link, paths);
      if (target && target !== page.relPath) inbound.get(target)!.add(page.relPath);
    }
  }
  return (p) => inbound.get(p.relPath)!.size > 0 || (ctx.externalInbound?.has(p.relPath) ?? false);
}

export function checkOrphans(ctx: LintContext): LintFinding[] {
  const isLinked = linkedPages(ctx);
  return ctx.pages
    .filter((p) => !isEpisode(p) && !isLinked(p))
    .map((p) => ({
      check: 'orphans' as const,
      severity: 'warn' as const,
      page: p.relPath,
      message: 'No inbound wikilinks from any other page.',
    }));
}

export function checkBrokenLinks(ctx: LintContext): LintFinding[] {
  const paths = pagePaths(ctx);
  const findings: LintFinding[] = [];
  for (const page of ctx.pages) {
    for (const link of extractWikilinks(page.content)) {
      // A wikiId:pagePath reference is validated by checkCrossWikiLinks
      // instead — it will never resolve against this wiki's own page list
      // (no real page path contains a colon), so flagging it here would
      // mark every syntactically valid cross-wiki reference as broken.
      if (parseExternalRef(normalizeLink(link))) continue;
      if (!resolveLinkTarget(link, paths)) {
        findings.push({
          check: 'broken_links',
          severity: 'error',
          page: page.relPath,
          message: `Wikilink [[${link}]] points to a page that does not exist.`,
          detail: { kind: 'link', link },
        });
      }
    }
  }
  return findings;
}

/** Validates `[[wikiId:pagePath]]` references (in body wikilinks and the
 *  `contradictions` frontmatter field) against other registered wikis' page
 *  lists. Only runs when linted through WikiRegistry — without
 *  `ctx.externalPages` there is nothing to validate against, so this
 *  silently reports no findings rather than flagging every external
 *  reference as broken. */
export function checkCrossWikiLinks(ctx: LintContext): LintFinding[] {
  if (!ctx.externalPages) return [];
  const externalPages = ctx.externalPages;
  const findings: LintFinding[] = [];

  const checkRef = (page: LintPage, raw: string): void => {
    const ext = parseExternalRef(normalizeLink(raw));
    if (!ext) return;
    const pages = externalPages.get(ext.wikiId);
    if (!pages) {
      findings.push({
        check: 'cross_wiki_links',
        severity: 'error',
        page: page.relPath,
        message: `Reference [[${raw}]] points to unknown wiki "${ext.wikiId}".`,
        detail: { kind: 'link', link: raw },
      });
      return;
    }
    if (!resolveLinkTarget(ext.pagePath, pages)) {
      findings.push({
        check: 'cross_wiki_links',
        severity: 'error',
        page: page.relPath,
        message: `Reference [[${raw}]] points to a page that does not exist in wiki "${ext.wikiId}".`,
        detail: { kind: 'link', link: raw },
      });
    }
  };

  for (const page of ctx.pages) {
    for (const link of extractWikilinks(page.content)) {
      checkRef(page, link);
    }
    const contradictions = Array.isArray(page.frontmatter.contradictions)
      ? page.frontmatter.contradictions
      : [];
    for (const slug of contradictions) {
      checkRef(page, String(slug));
    }
  }

  return findings;
}

export function checkIndex(ctx: LintContext): LintFinding[] {
  const index = ctx.indexContent;
  return ctx.pages
    .filter((p) => !isEpisode(p))
    .filter((p) => !index.includes(pageStem(p.relPath)) && !index.includes(pageBasename(p.relPath)))
    .map((p) => ({
      check: 'index' as const,
      severity: 'warn' as const,
      page: p.relPath,
      message: 'Page is not listed in index.md.',
    }));
}

export function checkFrontmatter(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const page of ctx.pages) {
    const missing = missingRequired(page.frontmatter);
    if (missing.length) {
      findings.push({
        check: 'frontmatter',
        severity: 'error',
        page: page.relPath,
        message: `Missing or malformed required frontmatter: ${missing.join(', ')}.`,
      });
    }
  }
  return findings;
}

export function checkPageSize(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const p of ctx.pages) {
    if (p.lineCount > PAGE_SIZE_LIMIT) {
      findings.push({
        check: 'page_size' as const,
        severity: 'info' as const,
        page: p.relPath,
        message: `Page is ${p.lineCount} lines (> ${PAGE_SIZE_LIMIT}); consider splitting.`,
      });
    }
    if (p.content.length > READ_THRESHOLD_CHARS) {
      findings.push({
        check: 'page_size' as const,
        severity: 'warn' as const,
        page: p.relPath,
        message: `Page is ${p.content.length.toLocaleString()} characters (> ${READ_THRESHOLD_CHARS.toLocaleString()}); it will be truncated when read by the agent. Split into focused sub-pages.`,
      });
    }
  }
  return findings;
}

export function checkTagAudit(ctx: LintContext): LintFinding[] {
  if (ctx.taxonomy.size === 0) return [];
  const findings: LintFinding[] = [];
  for (const page of ctx.pages) {
    const tags = Array.isArray(page.frontmatter.tags) ? page.frontmatter.tags : [];
    for (const tag of tags) {
      const t = String(tag).toLowerCase().trim();
      // The tombstone tag is a marker, reported by its own check.
      if (t && t !== TOMBSTONE_TAG && !ctx.taxonomy.has(t)) {
        findings.push({
          check: 'tag_audit',
          severity: 'warn',
          page: page.relPath,
          message: `Tag "${tag}" is not in the SCHEMA.md taxonomy.`,
          detail: { kind: 'tag', tag: String(tag) },
        });
      }
    }
  }
  return findings;
}

export function checkSourceDrift(ctx: LintContext): LintFinding[] {
  return ctx.rawFiles
    .filter((r) => r.storedSha !== null && r.storedSha !== r.actualSha)
    .map((r) => ({
      check: 'source_drift' as const,
      severity: 'warn' as const,
      page: r.relPath,
      message: 'Stored sha256 does not match file contents (raw/ was modified).',
    }));
}

export function checkLogRotation(ctx: LintContext): LintFinding[] {
  if (ctx.logEntryCount <= LOG_ROTATION_LIMIT) return [];
  return [
    {
      check: 'log_rotation',
      severity: 'info',
      message: `log.md has ${ctx.logEntryCount} entries (> ${LOG_ROTATION_LIMIT}); rotate to log-YYYY.md.`,
    },
  ];
}

function daysBetween(fromIso: string, toIso: string): number | null {
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (Number.isNaN(from) || Number.isNaN(to)) return null;
  return Math.floor((to - from) / 86_400_000);
}

/**
 * Age is the weakest staleness signal, so it applies only to a page with no
 * better evidence: never to an episode (it records what happened and does not
 * become false), never to a page with a Git Anchor (drift decides), and never
 * to a superseded page (the `superseded` check reports it, at any age).
 */
export function checkStale(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  const superseded = successorsByPage(ctx);
  for (const page of ctx.pages) {
    if (isEpisode(page)) continue;
    if (page.frontmatter.git !== undefined && page.frontmatter.git !== null) continue;
    if (superseded.has(page.relPath)) continue;
    const updated = normalizeDate(page.frontmatter.updated);
    if (updated === undefined) continue;
    const age = daysBetween(updated, ctx.today);
    if (age !== null && age > STALE_DAYS) {
      findings.push({
        check: 'stale',
        severity: 'info',
        page: page.relPath,
        message: `Not updated in ${age} days (> ${STALE_DAYS}).`,
      });
    }
  }
  return findings;
}

export function checkQuality(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const page of ctx.pages) {
    if (page.frontmatter.confidence === 'low') {
      findings.push({
        check: 'quality',
        severity: 'info',
        page: page.relPath,
        message: 'Page has low confidence.',
      });
    }
    if (page.frontmatter.contested === true) {
      findings.push({
        check: 'quality',
        severity: 'warn',
        page: page.relPath,
        message: 'Page is marked contested.',
        detail: { kind: 'contested' },
      });
    }
  }
  return findings;
}

export function checkContradictions(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  for (const page of ctx.pages) {
    const c = page.frontmatter.contradictions;
    if (Array.isArray(c) && c.length > 0) {
      findings.push({
        check: 'contradictions',
        severity: 'warn',
        page: page.relPath,
        message: `Declares contradictions with: ${c.map(String).join(', ')}.`,
      });
    }
  }
  return findings;
}

/**
 * Supersession cleanup list. A page named by another page's `supersedes` is
 * reported whatever its age, so a cleanup candidate never needs to be old. A
 * `supersedes` entry that names no page in this wiki is a mistake on the newer
 * page and is reported there.
 */
export function checkSuperseded(ctx: LintContext): LintFinding[] {
  const findings: LintFinding[] = [];
  const paths = new Set(pagePaths(ctx));
  for (const page of ctx.pages) {
    for (const target of stringList(page.frontmatter.supersedes)) {
      if (parseExternalRef(normalizeLink(target))) continue;
      if (!resolveSupersedes(target, paths)) {
        findings.push({
          check: 'superseded',
          severity: 'warn',
          page: page.relPath,
          message: `Supersedes "${target}", which is not a page in this wiki.`,
          detail: { kind: 'link', link: target },
        });
      }
    }
  }
  const successors = successorsByPage(ctx);
  for (const page of ctx.pages) {
    const newer = successors.get(page.relPath);
    if (!newer) continue;
    findings.push({
      check: 'superseded',
      severity: 'info',
      page: page.relPath,
      message: `Superseded by ${newer.join(', ')}.`,
    });
  }
  return findings;
}

export function checkRegistrySync(ctx: LintContext): LintFinding[] {
  if (!ctx.registryWikiIds || !ctx.onDiskWikiDirs) return [];
  const registered = new Set(ctx.registryWikiIds);
  return ctx.onDiskWikiDirs
    .filter((dir) => !registered.has(dir))
    .map((dir) => ({
      check: 'registry_sync' as const,
      severity: 'warn' as const,
      message: `Wiki directory "${dir}" is on disk but missing from the registry.`,
      detail: { kind: 'wiki' as const, wikiId: dir },
    }));
}

/** A page kept only to mark that something is gone: it still costs search and context. */
export function checkTombstone(ctx: LintContext): LintFinding[] {
  return ctx.pages
    .filter(
      (p) =>
        p.body.trim() === '' ||
        stringList(p.frontmatter.tags).some((t) => t.toLowerCase().trim() === TOMBSTONE_TAG),
    )
    .map((p) => ({
      check: 'tombstone' as const,
      severity: 'warn' as const,
      page: p.relPath,
      message: 'Page is a tombstone (empty, or tagged tombstone); consider deleting it.',
    }));
}

/** An episode that a newer page replaced, or that is old and that nothing links to. */
export function checkStaleEpisode(ctx: LintContext): LintFinding[] {
  const superseded = successorsByPage(ctx);
  const isLinked = linkedPages(ctx);
  return ctx.pages.filter(isEpisode).flatMap((p): LintFinding[] => {
    let reason: string | null = null;
    if (superseded.has(p.relPath)) {
      reason = 'it has been superseded';
    } else if (!isLinked(p)) {
      const date = normalizeDate(p.frontmatter.as_of) ?? normalizeDate(p.frontmatter.created);
      const age = date === undefined ? null : daysBetween(date, ctx.today);
      if (age !== null && age > STALE_DAYS) reason = `it is ${age} days old with no inbound links`;
    }
    if (!reason) return [];
    return [
      {
        check: 'stale_episode',
        severity: 'warn',
        page: p.relPath,
        message: `Stale episode: ${reason}.`,
      },
    ];
  });
}

export function checkDuplicate(ctx: LintContext): LintFinding[] {
  return (ctx.duplicates ?? []).map(([page, other]) => ({
    check: 'duplicate' as const,
    severity: 'warn' as const,
    page,
    message: `Looks like a duplicate of ${other}.`,
    detail: { kind: 'page' as const, page: other },
  }));
}
