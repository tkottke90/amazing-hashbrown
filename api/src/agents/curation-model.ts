// Production wiring for the analyzer: the run's provider and model, a
// background slot in the provider queue, and a trace per call.
import { resolveTurnModel, startTurnObservability } from './turn-observability.js';
import type { StructuredInvoke } from './curation-analyzer.js';
import { formatCallerLabel } from '../services/caller-identity.js';
import { createProvider } from '../services/provider-factory.js';
import { getProviderQueue } from '../services/provider-queue.js';
import type { CurationRun } from '../services/curation-store.js';

export function createCurationInvoker(run: CurationRun): StructuredInvoke {
  const { provider, model } = resolveTurnModel(run.provider ?? undefined, run.model ?? undefined);
  const chat = createProvider(provider, model);
  const caller = {
    threadId: run.threadId,
    kind: 'curation' as const,
    label: formatCallerLabel('curation', 'Wiki curation'),
  };

  return (prompt, schema, signal) =>
    getProviderQueue().withSlot(
      provider,
      'async',
      async () => {
        const turn = startTurnObservability({
          threadId: run.threadId,
          provider,
          model,
          source: 'wiki-curation',
          systemPrompt: prompt,
        });
        let error: string | null = null;
        try {
          return await chat
            .withStructuredOutput(schema)
            .invoke(prompt, { signal, callbacks: [turn.obsHandler] });
        } catch (err) {
          error = (err as Error).message;
          throw err;
        } finally {
          await turn.end(error);
        }
      },
      { signal, caller },
    );
}
