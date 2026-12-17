import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { LLMResult } from '@langchain/core/outputs';
import { extractUsage, type TokenUsage } from '@tkottke90/evaluations';

export interface UsageCounter {
  /** Tokens reported since the last reset, or undefined if no call reported any. */
  read(): TokenUsage | undefined;
  reset(): void;
}

// The Judge's calls happen inside the rubric executor, which does not return
// token usage. A callback on the model sees every response instead, so the
// executor's signature stays as it is. Trials run one at a time, so a reset
// before each Trial attributes the count to it.
export function attachUsageCounter(model: BaseChatModel): UsageCounter {
  let total: TokenUsage | undefined;
  const handler = {
    handleLLMEnd(output: LLMResult): void {
      for (const generation of output.generations.flat()) {
        const usage = extractUsage((generation as { message?: unknown }).message);
        if (!usage) continue;
        total = {
          inputTokens: (total?.inputTokens ?? 0) + usage.inputTokens,
          outputTokens: (total?.outputTokens ?? 0) + usage.outputTokens,
        };
      }
    },
  };
  model.callbacks = [...(Array.isArray(model.callbacks) ? model.callbacks : []), handler];
  return {
    read: () => total,
    reset: () => {
      total = undefined;
    },
  };
}
