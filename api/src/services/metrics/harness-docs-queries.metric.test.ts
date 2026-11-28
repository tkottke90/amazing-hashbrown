import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { CostStore, ObservabilityStore, ToolCallSpanRow } from '@tkottke90/observability';
import type { WorkspaceStore } from '../workspace-store.js';
import type { MetricDeps } from '../metric.js';
import { harnessDocsQueriesMetric, MAX_ROWS } from './harness-docs-queries.metric.js';

function makeDeps(rows: ToolCallSpanRow[]): MetricDeps {
  return {
    observabilityStore: { queryToolCallSpans: () => rows } as unknown as ObservabilityStore,
    workspaceStore: {} as unknown as WorkspaceStore,
    usageStore: {} as unknown as CostStore,
    checkForUpdates: false,
  };
}

const row = (query: string, output: string, startedAt: string): ToolCallSpanRow => ({
  startedAt,
  inputPreview: JSON.stringify({ query }),
  outputPreview: output,
});
const HIT = '## Widget';
const MISS = 'No harness documentation found matching "q".';

describe('services/metrics/harness-docs-queries.metric', () => {
  it('returns a markdown placeholder when nothing has been searched [unit]', async () => {
    const result = await harnessDocsQueriesMetric.resolve(makeDeps([]));
    expect(result).to.deep.equal({
      displayType: 'markdown',
      content: '_No harness docs searches recorded yet._',
    });
  });

  it('lists each query with its ask count, zero-result count and last-asked time, newest first [unit]', async () => {
    const result = await harnessDocsQueriesMetric.resolve(
      makeDeps([
        row('what is a widget', HIT, '2026-01-01T00:00:00.000Z'),
        row('what is a widget', MISS, '2026-01-02T00:00:00.000Z'),
        row('wiki domain', HIT, '2026-01-03T00:00:00.000Z'),
      ]),
    );
    expect(result).to.deep.equal({
      displayType: 'markdown',
      content: [
        '| Query | Asked | Zero-result | Last asked |',
        '| ----- | ----- | ----------- | ---------- |',
        '| wiki domain | 1 | 0 | 2026-01-03T00:00:00.000Z |',
        '| what is a widget | 2 | 1 | 2026-01-02T00:00:00.000Z |',
      ].join('\n'),
    });
  });

  it('escapes pipes and flattens newlines so agent-written text cannot break the table [unit]', async () => {
    const result = await harnessDocsQueriesMetric.resolve(
      makeDeps([row('a | b\nc', HIT, '2026-01-01T00:00:00.000Z')]),
    );
    expect(result).to.have.property('content').that.includes('| a \\| b c | 1 | 0 |');
  });

  it('truncates very long queries [unit]', async () => {
    const result = await harnessDocsQueriesMetric.resolve(
      makeDeps([row('x'.repeat(500), HIT, '2026-01-01T00:00:00.000Z')]),
    );
    expect(result)
      .to.have.property('content')
      .that.includes(`${'x'.repeat(120)}…`);
  });

  it('caps the table at MAX_ROWS rows, keeping the most recent [unit]', async () => {
    const rows = Array.from({ length: MAX_ROWS + 5 }, (_, i) =>
      row(`q${i}`, HIT, new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString()),
    );
    const result = await harnessDocsQueriesMetric.resolve(makeDeps(rows));
    const lines = (result as { content: string }).content.split('\n');
    expect(lines).to.have.length(2 + MAX_ROWS);
    expect(lines[2]).to.include(`q${MAX_ROWS + 4}`);
  });
});
