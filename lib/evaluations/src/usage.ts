export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

// Reads the token counts LangChain attaches to a chat model response as
// `usage_metadata` (input_tokens / output_tokens). Returns undefined when the
// provider reported none — callers must treat that as "not reported", never
// as zero, so a missing figure can't look like a free call.
export function extractUsage(response: unknown): TokenUsage | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const meta = (response as { usage_metadata?: unknown }).usage_metadata;
  if (!meta || typeof meta !== 'object') return undefined;
  const { input_tokens, output_tokens } = meta as {
    input_tokens?: unknown;
    output_tokens?: unknown;
  };
  if (typeof input_tokens !== 'number' || typeof output_tokens !== 'number') return undefined;
  return { inputTokens: input_tokens, outputTokens: output_tokens };
}
