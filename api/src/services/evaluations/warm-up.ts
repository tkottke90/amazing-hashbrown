import { HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

// Local models cold-load for minutes on their first call. One untimed, uncounted
// call before the first scored one keeps that load out of every Trial's latency
// and timeout (spec 6a). It is neither stored nor billed to the estimate, and a
// failure here is not fatal: the first real Trial will surface the same error.
//
// With timeoutMs the call is cancelled after that long, so a hung load shows up
// as a failed warm-up instead of freezing the Batch.
export async function warmUp(
  model: BaseChatModel,
  signal?: AbortSignal,
  timeoutMs?: number,
): Promise<boolean> {
  const controller = new AbortController();
  const abort = (): void => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
  const timer = timeoutMs ? setTimeout(abort, timeoutMs) : undefined;
  try {
    await model.invoke([new HumanMessage('Reply with the single word: ready')], {
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
