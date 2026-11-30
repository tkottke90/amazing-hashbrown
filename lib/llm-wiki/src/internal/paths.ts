/** Path, slug, and directory-layout helpers. Pure — no filesystem access. */

import type { PageKind, PageType } from '../types.js';
import { normalizeDate } from './dates.js';

/** Wiki page subdirectories that hold linkable content pages. */
export const WIKI_SUBDIRS = [
  'entities',
  'concepts',
  'comparisons',
  'queries',
  'episodes',
  'runbooks',
] as const;

/** Directory episodes live in; a path under it is an episode page. */
export const EPISODES_DIR = 'episodes';

/** All directories created when a wiki is scaffolded. */
export const WIKI_DIRS = ['raw', ...WIKI_SUBDIRS] as const;

/** Special files at the wiki root. */
export const SCHEMA_FILE = 'SCHEMA.md';
export const INDEX_FILE = 'index.md';
export const LOG_FILE = 'log.md';

/** Map a content page type to its subdirectory. */
const TYPE_DIR: Record<PageType, string> = {
  entity: 'entities',
  concept: 'concepts',
  comparison: 'comparisons',
  query: 'queries',
  summary: 'concepts',
  episode: EPISODES_DIR,
  runbook: 'runbooks',
  index: '',
  log: '',
};

/**
 * What a page of each type is *for*. Every semantic type is a `fact`; the
 * catalog files (`index`, `log`) are read as current state, so also `fact`.
 */
const KIND_BY_TYPE: Record<PageType, PageKind> = {
  entity: 'fact',
  concept: 'fact',
  comparison: 'fact',
  query: 'fact',
  summary: 'fact',
  episode: 'episode',
  runbook: 'runbook',
  index: 'fact',
  log: 'fact',
};

/** The kind of a page type. */
export function kindOf(type: PageType): PageKind {
  return KIND_BY_TYPE[type];
}

/**
 * The kind of a page, from its frontmatter `type`. A page with a missing or
 * unrecognised type falls back to its directory, so a hand-written page under
 * `episodes/` is still read as an episode.
 */
export function kindOfPage(relPath: string, type: unknown): PageKind {
  if (typeof type === 'string' && Object.prototype.hasOwnProperty.call(KIND_BY_TYPE, type)) {
    return KIND_BY_TYPE[type as PageType];
  }
  if (relPath.startsWith(`${EPISODES_DIR}/`)) return 'episode';
  if (relPath.startsWith('runbooks/')) return 'runbook';
  return 'fact';
}

/** Every page type that has the given kind. */
export function typesOfKind(kind: PageKind): PageType[] {
  return (Object.keys(KIND_BY_TYPE) as PageType[]).filter((t) => KIND_BY_TYPE[t] === kind);
}

/** Lowercase, hyphenate, strip non-alphanumerics; used for filenames. */
export function slugify(input: string, maxLength = 60): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');
}

/**
 * Derive a wiki page path (relative to the wiki root) from a type + title.
 * Episode filenames lead with their as-of date (`episodes/2026-11-28-<slug>.md`)
 * so the date reaches the model on every search hit; `asOf` defaults to today.
 */
export function pagePathFor(type: PageType, title: string, asOf?: string): string {
  const dir = TYPE_DIR[type];
  const slug = slugify(title) || 'untitled';
  if (type === 'episode') {
    const date = normalizeDate(asOf) ?? isoToday();
    return `${dir}/${date}-${slug}.md`;
  }
  return dir ? `${dir}/${slug}.md` : `${slug}.md`;
}

/**
 * Suggest a `raw/` path for a source, matching the skill's naming:
 *   - from a filename: `raw/articles/<slug>.md`
 *   - from a URL:      `raw/articles/<slug>-<date>.md`
 *   - fallback:        `raw/articles/source-<date>.md`
 */
export function suggestRawPath(opts: { url?: string; filename?: string; today: string }): string {
  const { url, filename, today } = opts;
  if (filename) {
    const base = filename.split('/').pop() ?? filename;
    const stem = slugify(base.replace(/\.md$/i, ''));
    return `raw/articles/${stem || 'source'}.md`;
  }
  if (url) {
    const stripped = url.replace(/^https?:\/\/(www\.)?/i, '');
    const slug = slugify(stripped, 50);
    return `raw/articles/${slug || 'source'}-${today}.md`;
  }
  return `raw/articles/source-${today}.md`;
}

/** Today's date as an ISO `YYYY-MM-DD` string. */
export function isoToday(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
