// Finds tool calls whose name is not any registered tool — e.g. gpt-oss on
// Ollama occasionally emits `wiki_search?` (a stray trailing `?`) where
// `wiki_search` was meant. The provider passes the name through unchanged
// (Ollama logs "harmony parser: no reverse mapping found for function name"),
// so the harness sees a structurally valid tool call to a tool that does not
// exist. Left unlabelled it reads as "the model chose the wrong tool", which
// hides a model/provider output-format defect behind a reasoning failure.
// Pure and synchronous, like malformed-tool-call.ts: no LangChain imports.

// `registeredToolNames` must be the full harness catalog, not the subset bound
// for one scenario — a real tool hidden by excludeTools/skill gating is a
// different situation (the model called something that does exist) and is not
// "unregistered". An empty catalog means we cannot tell, so nothing is flagged
// rather than every call.
export function detectUnregisteredToolCalls(
  calledToolNames: string[],
  registeredToolNames: string[],
): string[] {
  if (registeredToolNames.length === 0) return [];
  const registered = new Set(registeredToolNames);
  return [...new Set(calledToolNames.filter((name) => !registered.has(name)))];
}

// Issue #454: a scenario that expects (or forbids) a tool the harness never
// offers cannot test model behaviour — a "call X" scenario can only fail for
// reasons unrelated to the model, and a "don't call X" scenario passes
// vacuously. Returns the expected tool names (leading `!` stripped, deduped)
// that exist in no catalog. Names starting with `__` are deliberate fakes
// (e.g. suites/loop-guard.yaml's `__never_called__`) and are exempt, as is an
// empty catalog (we cannot tell, same convention as detectUnregisteredToolCalls).
export function findUnknownExpectedTools(
  expectedToolNames: string[],
  catalogToolNames: string[],
): string[] {
  if (catalogToolNames.length === 0) return [];
  const catalog = new Set(catalogToolNames);
  const unknown = expectedToolNames
    .map((name) => (name.startsWith('!') ? name.slice(1) : name))
    .filter((name) => !name.startsWith('__') && !catalog.has(name));
  return [...new Set(unknown)];
}
