import { describe, it } from 'mocha';
import { expect } from 'chai';
import { Registry } from '@prometheus-io/client';
import type { ObservabilityStore, ToolCallSpanRow } from '@tkottke90/observability';
import { registerHarnessDocsSearchesCollector } from './harness-docs-searches.collector.js';

function setup(rows: ToolCallSpanRow[]) {
  const asked: string[] = [];
  const store = {
    queryToolCallSpans: (name: string) => {
      asked.push(name);
      return rows;
    },
  } as unknown as ObservabilityStore;
  const registry = new Registry();
  registerHarnessDocsSearchesCollector(registry, () => store);
  return { registry, asked };
}

const row = (output: string): ToolCallSpanRow => ({
  startedAt: '2026-01-01T00:00:00.000Z',
  inputPreview: '{"query":"q"}',
  outputPreview: output,
});

describe('services/telemetry/harness-docs-searches.collector', () => {
  it('emits one series per outcome with its call count [unit]', async () => {
    const { registry } = setup([
      row('## Widget'),
      row('## Widget'),
      row('No harness documentation found matching "q".'),
      row('search_harness_docs failed: boom'),
    ]);
    const out = await registry.metrics();
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="results"} 2');
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="zero_results"} 1');
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="error"} 1');
  });

  it('still emits all three series at zero when the tool has never been called [unit]', async () => {
    const { registry } = setup([]);
    const out = await registry.metrics();
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="results"} 0');
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="zero_results"} 0');
    expect(out).to.include('hashbrown_harness_docs_searches_total{outcome="error"} 0');
  });

  it('reads spans for the search_harness_docs tool only [unit]', async () => {
    const { registry, asked } = setup([]);
    await registry.metrics();
    expect(asked).to.deep.equal(['search_harness_docs']);
  });

  it('never exposes query text as a label [unit]', async () => {
    const { registry } = setup([row('## Widget')]);
    expect(await registry.metrics()).to.not.include('"q"');
  });

  it('reports the same totals on consecutive scrapes rather than double counting [unit]', async () => {
    const { registry } = setup([row('## Widget')]);
    await registry.metrics();
    const second = await registry.metrics();
    expect(second).to.include('hashbrown_harness_docs_searches_total{outcome="results"} 1');
  });
});
