import { z } from 'zod';
import type { ToolCallSpanRow } from '@tkottke90/observability';
import { ERROR_PREFIX, ZERO_RESULT_PREFIX } from '../agents/tools/search-harness-docs.constants.js';

export type HarnessDocsSearchOutcome = 'results' | 'zero_results' | 'error';

export interface HarnessDocsQueryStat {
  /** Most recent original spelling of the query. */
  query: string;
  asked: number;
  zeroResults: number;
  /** ISO timestamp of the most recent call with this query. */
  lastAsked: string;
}

export interface HarnessDocsSearchSummary {
  counts: Record<HarnessDocsSearchOutcome, number>;
  /** Grouped by normalized query, most recently asked first. */
  queries: HarnessDocsQueryStat[];
}

const InputSchema = z.object({ query: z.string() });

function parseQuery(inputPreview: string | null): string | null {
  if (inputPreview === null) return null;
  try {
    const parsed = InputSchema.safeParse(JSON.parse(inputPreview));
    return parsed.success ? parsed.data.query : null;
  } catch {
    return null;
  }
}

function classify(outputPreview: string): HarnessDocsSearchOutcome {
  if (outputPreview.startsWith(ERROR_PREFIX)) return 'error';
  if (outputPreview.startsWith(ZERO_RESULT_PREFIX)) return 'zero_results';
  return 'results';
}

function normalize(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Reads `search_harness_docs` tool-call spans into outcome counts and a
 * per-query breakdown (see GLOSSARY.md "Harness Docs Search Outcome"). A span
 * whose input doesn't parse to `{ query: string }`, or whose output preview is
 * absent (`observability.spanOutputPreviewChars = 0`), can't be classified and
 * is left out of every count. Errors are counted but never enter `queries`,
 * so the per-query zero-result figure matches the Zero-Result Rate's basis.
 */
export function summarizeHarnessDocsSearches(rows: ToolCallSpanRow[]): HarnessDocsSearchSummary {
  const counts: Record<HarnessDocsSearchOutcome, number> = {
    results: 0,
    zero_results: 0,
    error: 0,
  };
  const byQuery = new Map<string, HarnessDocsQueryStat>();

  for (const row of rows) {
    const query = parseQuery(row.inputPreview);
    if (query === null || row.outputPreview === null) continue;

    const outcome = classify(row.outputPreview);
    counts[outcome] += 1;
    if (outcome === 'error') continue;

    const key = normalize(query);
    const existing = byQuery.get(key);
    const zero = outcome === 'zero_results' ? 1 : 0;
    if (!existing) {
      byQuery.set(key, { query, asked: 1, zeroResults: zero, lastAsked: row.startedAt });
    } else {
      existing.asked += 1;
      existing.zeroResults += zero;
      if (row.startedAt > existing.lastAsked) {
        existing.lastAsked = row.startedAt;
        existing.query = query;
      }
    }
  }

  const queries = [...byQuery.values()].sort((a, b) => b.lastAsked.localeCompare(a.lastAsked));
  return { counts, queries };
}

/** Zero-result calls as a percentage of non-error calls, or null with none. */
export function zeroResultRate(counts: HarnessDocsSearchSummary['counts']): number | null {
  const denominator = counts.results + counts.zero_results;
  return denominator === 0 ? null : (counts.zero_results / denominator) * 100;
}
