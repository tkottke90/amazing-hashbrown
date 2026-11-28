// Kept apart from search-harness-docs.tool.ts (which loads LlmWiki/env and
// instantiates the tool at import) so telemetry can classify the tool's
// outputs without importing the tool itself. The tool builds its outputs from
// these constants, and its tests pin that — see search-harness-docs.tool.test.ts.

export const SEARCH_HARNESS_DOCS_TOOL_NAME = 'search_harness_docs';

/** Start of the string returned when a query matches no harness documentation. */
export const ZERO_RESULT_PREFIX = 'No harness documentation found';

/** Start of the string returned when the lookup itself fails. */
export const ERROR_PREFIX = `${SEARCH_HARNESS_DOCS_TOOL_NAME} failed:`;
