/** Turn wikilinks to a page that is going away into plain text. Pure. */

import { normalizeLink } from './wikilinks.js';

const LINK_RE = /\[\[([^\]]+)\]\]/g;
const LINK_ONLY_ITEM_RE = /^\s*[-*+]\s+\[\[([^\]]+)\]\]\s*$/;
const RELATED_HEADING_RE = /^#{2,3}\s+Related Pages\s*$/i;

/**
 * Replace every link `isTarget` accepts with its alias, or `fallbackLabel`.
 * A list item holding only such a link is removed, as is a `Related Pages`
 * heading left with nothing under it.
 */
export function unlink(
  body: string,
  isTarget: (normalized: string) => boolean,
  fallbackLabel: string,
): string {
  let droppedItem = false;
  const lines = body.split('\n').flatMap((line) => {
    const only = LINK_ONLY_ITEM_RE.exec(line);
    if (only && isTarget(normalizeLink(only[1]!))) {
      droppedItem = true;
      return [];
    }
    return [
      line.replace(LINK_RE, (match, inner: string) => {
        if (!isTarget(normalizeLink(inner))) return match;
        return inner.split('|').slice(1).join('|').trim() || fallbackLabel;
      }),
    ];
  });
  return (droppedItem ? dropEmptyRelated(lines) : lines).join('\n');
}

function dropEmptyRelated(lines: string[]): string[] {
  return lines.filter((line, i) => {
    if (!RELATED_HEADING_RE.test(line)) return true;
    const next = lines.slice(i + 1).find((l) => l.trim() !== '');
    return next !== undefined && !/^#{1,6}\s/.test(next);
  });
}
