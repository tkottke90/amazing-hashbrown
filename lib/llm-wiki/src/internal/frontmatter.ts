/** Frontmatter parse/serialize (via gray-matter) + validation. Pure on strings. */

import matter from 'gray-matter';
import type { PageFrontmatter, PageType, TaxonomyChange } from '../types.js';
import { normalizeDate } from './dates.js';

/** Frontmatter fields every content page must define. */
export const REQUIRED_FRONTMATTER = [
  'title',
  'created',
  'updated',
  'type',
  'tags',
  'sources',
] as const;

export interface ParsedPage {
  data: Record<string, unknown>;
  body: string;
}

/** Split a markdown document into frontmatter data + body. */
export function parse(raw: string): ParsedPage {
  const { data, content } = matter(raw);
  return { data, body: content };
}

/** Serialize frontmatter + body back into a markdown document. */
export function serialize(frontmatter: Record<string, unknown>, body: string): string {
  // gray-matter appends a trailing newline; normalize the body's leading space.
  return matter.stringify(body.replace(/^\n+/, ''), frontmatter);
}

/** Missing required frontmatter fields (empty array = valid). */
export function missingRequired(data: Record<string, unknown>): string[] {
  return REQUIRED_FRONTMATTER.filter((key) => {
    const value = data[key];
    if (value === undefined || value === null || value === '') return true;
    if ((key === 'tags' || key === 'sources') && !Array.isArray(value)) return true;
    return false;
  });
}

/** Coerce parsed data into a typed PageFrontmatter (best-effort). */
export function toFrontmatter(data: Record<string, unknown>): PageFrontmatter {
  const asOf = normalizeDate(data.as_of);
  const result: PageFrontmatter = {
    ...data,
    title: String(data.title ?? ''),
    created: String(data.created ?? ''),
    updated: String(data.updated ?? ''),
    type: (data.type as PageType) ?? 'concept',
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    sources: Array.isArray(data.sources) ? data.sources.map(String) : [],
  };
  // An unquoted `as_of: 2026-11-28` is parsed to a Date; hand callers a string.
  if (asOf !== undefined) result.as_of = asOf;
  else delete result.as_of;
  return result;
}

/**
 * Extract the tag taxonomy from a SCHEMA.md string. Tags are read from the
 * `## Tag Taxonomy` section: any comma/space-separated tokens after an optional
 * `Group:` label on each `- ` bullet. Returns a lowercase set.
 */
export function parseTaxonomy(schema: string): Set<string> {
  const tags = new Set<string>();
  const section = /##\s*Tag Taxonomy\s*\n([\s\S]*?)(?=\n##\s|\n#\s|$)/.exec(schema);
  if (!section) return tags;
  for (const line of section[1]!.split('\n')) {
    const bullet = /^\s*-\s+(.*)$/.exec(line);
    if (!bullet) continue;
    let rest = bullet[1]!;
    // Drop a leading "Group:" label if present (e.g. "Hosts: host, vm").
    const colon = rest.indexOf(':');
    if (colon !== -1) rest = rest.slice(colon + 1);
    for (const token of rest.split(',')) {
      const tag = token.trim().toLowerCase();
      if (tag && !tag.startsWith('(')) tags.add(tag);
    }
  }
  return tags;
}

/**
 * Apply one tag change to the `## Tag Taxonomy` section of a SCHEMA.md,
 * keeping any `Group:` labels. The section is created when missing.
 */
export function editTaxonomySection(schema: string, change: TaxonomyChange): string {
  const lines = schema.split('\n');
  let start = lines.findIndex((l) => /^##\s*Tag Taxonomy\s*$/.test(l));
  if (start === -1) {
    lines.push('', '## Tag Taxonomy', '');
    start = lines.length - 2;
  }
  let end = lines.findIndex((l, i) => i > start && /^##?\s/.test(l));
  if (end === -1) end = lines.length;

  const target = (change.op === 'rename' ? change.from : change.tag).trim().toLowerCase();
  // The scaffold's "(define 10-20 tags…)" bullet is not a tag.
  const section = lines.slice(start + 1, end).filter((l) => !/^\s*-\s*\(define /.test(l));

  const edited = section.flatMap((line) => {
    const bullet = /^(\s*-\s+)([^:]*:\s*)?(.*)$/.exec(line);
    if (!bullet || change.op === 'add') return [line];
    const [, dash = '', label = '', rest = ''] = bullet;
    const tokens = rest.split(',').map((t) => t.trim());
    if (!tokens.some((t) => t.toLowerCase() === target)) return [line];
    const next = tokens.flatMap((t) => {
      if (t.toLowerCase() !== target) return [t];
      return change.op === 'rename' ? [change.to] : [];
    });
    return next.length ? [`${dash}${label}${next.join(', ')}`] : [];
  });

  if (change.op === 'add' && !parseTaxonomy(schema).has(target)) {
    let last = edited.length;
    while (last > 0 && edited[last - 1]!.trim() === '') last--;
    edited.splice(last, 0, `- ${change.tag.trim()}`);
  }

  return [...lines.slice(0, start + 1), ...edited, ...lines.slice(end)].join('\n');
}
