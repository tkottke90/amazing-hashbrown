import { HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';

// Local models cold-load for minutes on their first call. One untimed, uncounted
// call before the first scored one keeps that load out of every Trial's latency
// and timeout (spec 6a). It is neither stored nor billed to the estimate, and a
// failure here is not fatal: the first real Trial will surface the same error.
export async function warmUp(model: BaseChatModel, signal?: AbortSignal): Promise<boolean> {
  try {
    await model.invoke([new HumanMessage('Reply with the single word: ready')], { signal });
    return true;
  } catch {
    return false;
  }
}
