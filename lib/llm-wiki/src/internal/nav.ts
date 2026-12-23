/** index.md and log.md manipulation. Pure string transforms. */

import type { LogEntry, PageType } from '../types.js';
import { normalizeLink } from './wikilinks.js';

/** Index section heading for a page type. */
const TYPE_SECTION: Record<PageType, string> = {
  entity: 'Entities',
  concept: 'Concepts',
  summary: 'Concepts',
  comparison: 'Comparisons',
  query: 'Queries',
  // Runbooks are listed one bullet per page. Episodes never get a per-page
  // bullet (see upsertEpisodePointer); this entry only keeps the record total.
  runbook: 'Runbooks',
  episode: 'Episodes',
  index: 'Concepts',
  log: 'Concepts',
};

export interface IndexEntry {
  type: PageType;
  /** Page path relative to the wiki root, without `.md`. */
  stem: string;
  title: string;
  summary: string;
}

/**
 * Insert (or leave, if already present) a bullet for a page under its section
 * heading. Returns the updated index content.
 */
export function upsertIndexEntry(indexContent: string, entry: IndexEntry): string {
  const bullet = `- [[${entry.stem}|${entry.title}]] — ${entry.summary}`;
  if (indexContent.includes(`[[${entry.stem}|`) || indexContent.includes(`[[${entry.stem}]]`)) {
    return indexContent; // already catalogued
  }

  const section = TYPE_SECTION[entry.type];
  const lines = indexContent.split('\n');
  const headingIdx = lines.findIndex(
    (l) => l.trim().toLowerCase() === `## ${section}`.toLowerCase(),
  );

  if (headingIdx === -1) {
    // No such section — append one at the end.
    return `${indexContent.replace(/\n+$/, '')}\n\n## ${section}\n${bullet}\n`;
  }

  // Insert directly after the section heading.
  lines.splice(headingIdx + 1, 0, bullet);
  return lines.join('\n');
}

/** Drop index bullets whose leading link is a page `isTarget` accepts. */
export function removeIndexEntry(
  indexContent: string,
  isTarget: (normalized: string) => boolean,
): string {
  return indexContent
    .split('\n')
    .filter((line) => {
      const lead = /^- \[\[([^\]]+)\]\]/.exec(line);
      return !(lead && isTarget(normalizeLink(lead[1]!)));
    })
    .join('\n');
}

export interface EpisodePointerEntry {
  /** Page path relative to the wiki root, without `.md`. */
  stem: string;
  title: string;
  /** ISO date the episode records. */
  asOf: string;
}

const EPISODE_POINTER_RE = /^\*\*Episodes:\*\*.*$/m;

/**
 * Set the single pointer line that stands in for episodes in the index: the
 * total count and the most recent few as date-prefixed links. Episodes are many
 * and small, so listing each would crowd facts out of the truncated orientation
 * view. The line sits directly under the index header, above every `## `
 * section, because truncation drops lines from the end. With no episodes the
 * line is removed.
 */
export function upsertEpisodePointer(
  indexContent: string,
  pointer: { count: number; recent: EpisodePointerEntry[] },
): string {
  if (pointer.count <= 0) {
    return indexContent.replace(/\n?\*\*Episodes:\*\*.*\n?/m, '\n').replace(/\n{3,}/g, '\n\n');
  }
  const recent = pointer.recent.map((e) => `[[${e.stem}|${e.asOf} ${e.title}]]`).join(', ');
  const line = `**Episodes:** ${pointer.count} recorded${recent ? `; most recent: ${recent}` : ''}`;

  if (EPISODE_POINTER_RE.test(indexContent)) {
    return indexContent.replace(EPISODE_POINTER_RE, line);
  }

  // First pointer: insert after the header block (the `# ` heading plus any
  // `>` meta lines that follow it), before the first `## ` section.
  const lines = indexContent.split('\n');
  const firstSection = lines.findIndex((l) => l.startsWith('## '));
  let insertAt = firstSection === -1 ? lines.length : firstSection;
  while (insertAt > 0 && lines[insertAt - 1]!.trim() === '') insertAt--;
  lines.splice(insertAt, 0, '', line);
  return lines.join('\n');
}

/** Update the `> Last updated: ... | Total pages: N` meta line, if present. */
export function setIndexMeta(
  indexContent: string,
  meta: { today: string; totalPages: number },
): string {
  return indexContent.replace(
    /^>\s*Last updated:.*$/m,
    `> Last updated: ${meta.today} | Total pages: ${meta.totalPages}`,
  );
}

/** Format a log heading line: `## [YYYY-MM-DD] action | subject`. */
export function formatLogEntry(opts: {
  today: string;
  action: string;
  subject: string;
  files?: string[];
}): string {
  const heading = `## [${opts.today}] ${opts.action} | ${opts.subject}`;
  if (!opts.files || opts.files.length === 0) return `${heading}\n`;
  const list = opts.files.map((f) => `- ${f}`).join('\n');
  return `${heading}\n${list}\n`;
}

const LOG_HEADING_RE = /^##\s*\[(\d{4}-\d{2}-\d{2})\]\s*([^|]+?)\s*\|\s*(.*)$/;

/** Count the `## [date] action | subject` entries in a log. */
export function countLogEntries(logContent: string): number {
  return logContent.split('\n').filter((l) => LOG_HEADING_RE.test(l)).length;
}

/** Parse the last `n` log entries (most recent last, as written). */
export function parseRecentLog(logContent: string, n: number): LogEntry[] {
  const entries: LogEntry[] = [];
  for (const line of logContent.split('\n')) {
    const m = LOG_HEADING_RE.exec(line);
    if (m) {
      entries.push({
        date: m[1]!,
        action: m[2]!.trim(),
        subject: m[3]!.trim(),
        raw: line,
      });
    }
  }
  return entries.slice(-n);
}
