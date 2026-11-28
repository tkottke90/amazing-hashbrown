import { Counter, type Registry } from '@prometheus-io/client';
import type { ObservabilityStore } from '@tkottke90/observability';
import { SEARCH_HARNESS_DOCS_TOOL_NAME } from '../../agents/tools/search-harness-docs.constants.js';
import { summarizeHarnessDocsSearches } from '../harness-docs-search-stats.js';

/**
 * Registers `search_harness_docs` call counts by outcome, derived at scrape
 * time from the tool's call spans (ADR-0077). `outcome` is a closed
 * three-value label; the free-text query is never a label. The zero-result
 * rate over a window is left to PromQL: `increase(zero_results) /
 * (increase(results) + increase(zero_results))` — errors stay out of it.
 */
export function registerHarnessDocsSearchesCollector(
  registry: Registry,
  getStore: () => ObservabilityStore,
): void {
  new Counter({
    name: 'hashbrown_harness_docs_searches_total',
    help: 'Cumulative search_harness_docs calls by outcome (results, zero_results, error).',
    labelNames: ['outcome'],
    registers: [registry],
    collect() {
      this.reset();
      const { counts } = summarizeHarnessDocsSearches(
        getStore().queryToolCallSpans(SEARCH_HARNESS_DOCS_TOOL_NAME),
      );
      for (const [outcome, total] of Object.entries(counts)) {
        this.inc({ outcome }, total);
      }
    },
  });
}
