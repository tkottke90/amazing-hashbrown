// The split being edited. A part only records where it starts, so the parts
// always cover every line once. Pure.
import type { SplitPart } from '@/services/curation-api';

export interface Segment {
  start: number;
  title: string;
  type: string;
  tags: string[];
  drop: boolean;
  /** Set once the user has rewritten these lines, which locks the boundaries. */
  text: string | null;
}

/** As the API numbers them: trailing blank lines do not count. */
export const bodyLines = (content: string) => content.trimEnd().split('\n');

export const endOf = (segs: Segment[], i: number, total: number) =>
  i + 1 < segs.length ? segs[i + 1]!.start - 1 : total;

export const textOf = (segs: Segment[], i: number, lines: string[]) =>
  lines.slice(segs[i]!.start - 1, endOf(segs, i, lines.length)).join('\n');

export const isLocked = (segs: Segment[], i: number) => segs[i]?.text != null;

export function fromParts(parts: SplitPart[]): Segment[] {
  return parts.map((part) =>
    part.drop
      ? {
          start: part.start,
          title: 'Dropped lines',
          type: 'concept',
          tags: [],
          drop: true,
          text: null,
        }
      : {
          start: part.start,
          title: part.title,
          type: part.type,
          tags: part.tags,
          drop: false,
          text: part.text ?? null,
        },
  );
}

export function toParts(segs: Segment[], total: number): SplitPart[] {
  return segs.map((seg, i) => {
    const range = { start: seg.start, end: endOf(segs, i, total) };
    if (seg.drop) return { ...range, drop: true };
    const { title, type, tags, text } = seg;
    return { ...range, title, type, tags, ...(text === null ? {} : { text }) };
  });
}

/** Start part `i` at `line`, keeping at least one line on both sides. */
export function moveStart(segs: Segment[], i: number, line: number, total: number): Segment[] {
  if (i <= 0 || isLocked(segs, i) || isLocked(segs, i - 1)) return segs;
  const start = Math.max(segs[i - 1]!.start + 1, Math.min(endOf(segs, i, total), line));
  return segs.map((seg, at) => (at === i ? { ...seg, start } : seg));
}

export function cutAt(segs: Segment[], line: number, lines: string[]): Segment[] {
  const i = segs.filter((seg) => seg.start <= line).length - 1;
  const seg = segs[i];
  if (!seg || seg.start === line || seg.text !== null) return segs;
  const title =
    lines[line - 1]!.replace(/^[#\s]+|^\d+\.\s*/, '').trim() || `${seg.title} (continued)`;
  const next = { ...seg, start: line, title, drop: false };
  return [...segs.slice(0, i + 1), next, ...segs.slice(i + 1)];
}

/** Give part `i`'s lines to the part before it. */
export function mergeUp(segs: Segment[], i: number): Segment[] {
  if (i <= 0 || isLocked(segs, i) || isLocked(segs, i - 1)) return segs;
  return segs.filter((_, at) => at !== i);
}

export interface PartEdit {
  title: string;
  type: string;
  tags: string[];
  drop: boolean;
  first: number;
  last: number;
  text: string;
}

export function editPart(segs: Segment[], i: number, edit: PartEdit, lines: string[]): Segment[] {
  const { title, type, tags, drop, first, last, text } = edit;
  const total = lines.length;
  // Text is compared before any boundary moves; edited text pins the range.
  const changed = text !== textOf(segs, i, lines);
  let next = segs.map((seg, at) =>
    at === i ? { ...seg, title, type, tags, drop: i > 0 && drop } : seg,
  );
  if (changed) return next.map((seg, at) => (at === i ? { ...seg, text } : seg));
  next = next.map((seg, at) => (at === i ? { ...seg, text: null } : seg));
  if (first !== next[i]!.start) next = moveStart(next, i, first, total);
  if (i + 1 < next.length && last !== endOf(next, i, total)) {
    next = moveStart(next, i + 1, last + 1, total);
  }
  return next;
}
