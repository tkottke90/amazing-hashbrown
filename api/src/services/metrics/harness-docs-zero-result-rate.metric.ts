import type { Metric } from '../metric.js';
import { SEARCH_HARNESS_DOCS_TOOL_NAME } from '../../agents/tools/search-harness-docs.constants.js';
import { summarizeHarnessDocsSearches, zeroResultRate } from '../harness-docs-search-stats.js';

/** All-time Zero-Result Rate for `search_harness_docs` (see GLOSSARY.md). */
export const harnessDocsZeroResultRateMetric: Metric = {
  id: 'harness-docs-zero-result-rate',
  label: 'Harness Docs Zero-Result Rate',
  displayType: 'big-number',
  async resolve({ observabilityStore }) {
    const { counts } = summarizeHarnessDocsSearches(
      observabilityStore.queryToolCallSpans(SEARCH_HARNESS_DOCS_TOOL_NAME),
    );
    const rate = zeroResultRate(counts);
    return {
      displayType: 'big-number',
      ...(rate === null ? {} : { value: Math.round(rate * 10) / 10 }),
      unit: '%',
    };
  },
};
