import type { Metric } from '../metric.js';
import { SEARCH_HARNESS_DOCS_TOOL_NAME } from '../../agents/tools/search-harness-docs.constants.js';
import { summarizeHarnessDocsSearches } from '../harness-docs-search-stats.js';

export const MAX_ROWS = 50;
const MAX_QUERY_CHARS = 120;

// Queries are agent-written free text rendered into a markdown table: keep a
// stray pipe or newline from breaking the row, and bound very long ones.
function cell(query: string): string {
  const flat = query.replace(/\s+/g, ' ').trim().replace(/\|/g, '\\|');
  return flat.length > MAX_QUERY_CHARS ? `${flat.slice(0, MAX_QUERY_CHARS)}…` : flat;
}

/** What agents ask `search_harness_docs`, most recent first (all-time). */
export const harnessDocsQueriesMetric: Metric = {
  id: 'harness-docs-queries',
  label: 'Harness Docs Queries',
  displayType: 'markdown',
  async resolve({ observabilityStore }) {
    const { queries } = summarizeHarnessDocsSearches(
      observabilityStore.queryToolCallSpans(SEARCH_HARNESS_DOCS_TOOL_NAME),
    );
    if (queries.length === 0) {
      return { displayType: 'markdown', content: '_No harness docs searches recorded yet._' };
    }

    const lines = queries
      .slice(0, MAX_ROWS)
      .map((q) => `| ${cell(q.query)} | ${q.asked} | ${q.zeroResults} | ${q.lastAsked} |`);
    const content = [
      '| Query | Asked | Zero-result | Last asked |',
      '| ----- | ----- | ----------- | ---------- |',
      ...lines,
    ].join('\n');
    return { displayType: 'markdown', content };
  },
};
