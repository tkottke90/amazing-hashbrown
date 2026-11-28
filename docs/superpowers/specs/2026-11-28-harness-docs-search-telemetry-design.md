# search_harness_docs telemetry — design

Issue #455. Vocabulary: **Harness Docs Search Outcome**, **Zero-Result Rate**, **Telemetry Endpoint**, **Metric** (see `GLOSSARY.md`). Counters follow ADR-0077 (derived from stored data at scrape time).

## Goal

Answer: what queries do agents ask `search_harness_docs`, and what share of successful calls return zero results.

## Decisions

- **Storage**: none new. Every call already writes a `tool-call` span (`name = 'search_harness_docs'`). The query is parsed from `input_preview` (`{"query": "..."}`); the outcome from `output_preview`.
- **Classification**: the tool exports its two message prefixes as constants from a side-effect-free module. A span is _zero-result_ if its output starts with the zero-result prefix, _error_ if it starts with the error prefix, otherwise _results_. The tool returns its error as a string, so `span.error` is null on that path; tool behaviour is unchanged. Spans with a null `output_preview` (operator set `observability.spanOutputPreviewChars = 0`) or an unparseable input are skipped and counted in no outcome.
- **Rate**: zero-result ÷ (results + zero-result). Errors are excluded from numerator and denominator. No relevance signal in this issue.
- **Retention**: inherited from spans (currently never pruned). If span pruning is added, the counter drops (ADR-0077 consequence).
- **Prometheus**: one counter `hashbrown_harness_docs_searches_total{outcome="results|zero_results|error"}`. Query text is never a label. Windowed rate is a PromQL `increase()` ratio.
- **Dashboard**: two all-time Metrics — `harness-docs-zero-result-rate` (big number) and `harness-docs-queries` (markdown table: query, times asked, zero-result count, last asked; most recent first; ≤50 rows).
- **Grouping**: `trim → lowercase → collapse whitespace`; display the most recent original spelling. No stemming.
- **Out of scope**: new REST route, Metric window parameters, relevance signal, query-specific retention or scrubbing. Queries stay local like all observability data.

## Components

1. `search-harness-docs.constants.ts` — tool name and the two prefixes.
2. `ObservabilityStore.queryToolCallSpans(name)` — `{ startedAt, inputPreview, outputPreview }[]`, newest first.
3. `summarizeHarnessDocsSearches(rows)` — pure; shared by the collector and both Metrics.
4. Telemetry collector registered in `telemetry/registry.ts`.
5. Two Metrics registered in `metric-registry.ts`.
