import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { ToolCallSpanRow } from '@tkottke90/observability';
import { summarizeHarnessDocsSearches, zeroResultRate } from './harness-docs-search-stats.js';

function span(
  query: string | null,
  output: string | null,
  startedAt = '2026-01-01T00:00:00.000Z',
): ToolCallSpanRow {
  return {
    startedAt,
    inputPreview: query === null ? null : JSON.stringify({ query }),
    outputPreview: output,
  };
}

const HIT = '## Widget\nbody';
const MISS = 'No harness documentation found matching "x".';
const FAIL = 'search_harness_docs failed: boom';

describe('services/harness-docs-search-stats', () => {
  describe('summarizeHarnessDocsSearches', () => {
    it('counts each outcome separately, keeping errors out of results and zero-results [unit]', () => {
      const { counts } = summarizeHarnessDocsSearches([
        span('a', HIT),
        span('b', MISS),
        span('c', FAIL),
        span('d', HIT),
      ]);
      expect(counts).to.deep.equal({ results: 2, zero_results: 1, error: 1 });
    });

    it('returns zeroed counts and no queries for no spans [unit]', () => {
      expect(summarizeHarnessDocsSearches([])).to.deep.equal({
        counts: { results: 0, zero_results: 0, error: 0 },
        queries: [],
      });
    });

    it('skips spans whose input is not a JSON { query } object [unit]', () => {
      const { counts, queries } = summarizeHarnessDocsSearches([
        { startedAt: 't', inputPreview: 'not json', outputPreview: HIT },
        { startedAt: 't', inputPreview: '{"q":"x"}', outputPreview: HIT },
        { startedAt: 't', inputPreview: null, outputPreview: HIT },
      ]);
      expect(counts).to.deep.equal({ results: 0, zero_results: 0, error: 0 });
      expect(queries).to.deep.equal([]);
    });

    it('skips spans with no output preview, since their outcome cannot be known [unit]', () => {
      const { counts } = summarizeHarnessDocsSearches([span('a', null)]);
      expect(counts).to.deep.equal({ results: 0, zero_results: 0, error: 0 });
    });

    it('groups queries that differ only by case and whitespace, showing the most recent spelling [unit]', () => {
      const { queries } = summarizeHarnessDocsSearches([
        span('What is a  Widget', HIT, '2026-01-01T00:00:00.000Z'),
        span('  what is a widget ', MISS, '2026-01-02T00:00:00.000Z'),
      ]);
      expect(queries).to.deep.equal([
        {
          query: '  what is a widget ',
          asked: 2,
          zeroResults: 1,
          lastAsked: '2026-01-02T00:00:00.000Z',
        },
      ]);
    });

    it('does not merge queries that only share a stem [unit]', () => {
      const { queries } = summarizeHarnessDocsSearches([span('widget', HIT), span('widgets', HIT)]);
      expect(queries).to.have.length(2);
    });

    it('orders queries most recently asked first regardless of input order [unit]', () => {
      const { queries } = summarizeHarnessDocsSearches([
        span('old', HIT, '2026-01-01T00:00:00.000Z'),
        span('new', HIT, '2026-01-03T00:00:00.000Z'),
        span('mid', HIT, '2026-01-02T00:00:00.000Z'),
      ]);
      expect(queries.map((q) => q.query)).to.deep.equal(['new', 'mid', 'old']);
    });

    it('leaves errored calls out of the per-query breakdown [unit]', () => {
      const { queries } = summarizeHarnessDocsSearches([span('a', FAIL)]);
      expect(queries).to.deep.equal([]);
    });
  });

  describe('zeroResultRate', () => {
    it('is zero-results over non-error calls, ignoring errors [unit]', () => {
      expect(zeroResultRate({ results: 3, zero_results: 1, error: 50 })).to.equal(25);
    });

    it('is null when there are no non-error calls to divide by [unit]', () => {
      expect(zeroResultRate({ results: 0, zero_results: 0, error: 4 })).to.equal(null);
    });
  });
});
