import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { CostStore, ObservabilityStore, ToolCallSpanRow } from '@tkottke90/observability';
import type { WorkspaceStore } from '../workspace-store.js';
import type { MetricDeps } from '../metric.js';
import { harnessDocsZeroResultRateMetric } from './harness-docs-zero-result-rate.metric.js';

function makeDeps(rows: ToolCallSpanRow[]): MetricDeps {
  return {
    observabilityStore: { queryToolCallSpans: () => rows } as unknown as ObservabilityStore,
    workspaceStore: {} as unknown as WorkspaceStore,
    usageStore: {} as unknown as CostStore,
    checkForUpdates: false,
  };
}

const row = (output: string): ToolCallSpanRow => ({
  startedAt: '2026-01-01T00:00:00.000Z',
  inputPreview: '{"query":"q"}',
  outputPreview: output,
});
const HIT = '## Widget';
const MISS = 'No harness documentation found matching "q".';
const FAIL = 'search_harness_docs failed: boom';

describe('services/metrics/harness-docs-zero-result-rate.metric', () => {
  it('has no value when nothing has been searched, rather than showing 0% [unit]', async () => {
    const result = await harnessDocsZeroResultRateMetric.resolve(makeDeps([]));
    expect(result).to.deep.equal({ displayType: 'big-number', unit: '%' });
  });

  it('reports zero-result calls as a percentage of non-error calls [unit]', async () => {
    const result = await harnessDocsZeroResultRateMetric.resolve(
      makeDeps([row(HIT), row(HIT), row(HIT), row(MISS)]),
    );
    expect(result).to.deep.equal({ displayType: 'big-number', value: 25, unit: '%' });
  });

  it('does not let errors move the rate in either direction [unit]', async () => {
    const result = await harnessDocsZeroResultRateMetric.resolve(
      makeDeps([row(HIT), row(MISS), row(FAIL), row(FAIL), row(FAIL)]),
    );
    expect(result).to.deep.equal({ displayType: 'big-number', value: 50, unit: '%' });
  });

  it('has no value when every call errored [unit]', async () => {
    const result = await harnessDocsZeroResultRateMetric.resolve(makeDeps([row(FAIL)]));
    expect(result).to.deep.equal({ displayType: 'big-number', unit: '%' });
  });

  it('rounds to one decimal place [unit]', async () => {
    const result = await harnessDocsZeroResultRateMetric.resolve(
      makeDeps([row(MISS), row(HIT), row(HIT)]),
    );
    expect(result).to.deep.equal({ displayType: 'big-number', value: 33.3, unit: '%' });
  });
});
