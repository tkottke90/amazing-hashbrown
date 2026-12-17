import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { batchEventsUrl } from '@/services/evaluations-api';
import type { BatchStreamMessage } from '@/services/evaluations-types';
import { applyBatchMessage, emptyBatchView, type BatchView } from './batch-state';

// Follows one Batch over its progress stream. The stream opens with a snapshot
// and ends itself after batch_finished, so EventSource's own reconnect is safe.
export function useEvaluationBatch(batchId: string) {
  const view = useSignal<BatchView>(emptyBatchView);
  const error = useSignal<string | null>(null);

  useEffect(() => {
    view.value = emptyBatchView;
    error.value = null;
    if (!batchId) return;
    const source = new EventSource(batchEventsUrl(batchId));
    source.onmessage = (e: MessageEvent<string>) => {
      let message: BatchStreamMessage;
      try {
        message = JSON.parse(e.data) as BatchStreamMessage;
      } catch {
        return;
      }
      view.value = applyBatchMessage(view.value, message);
      // The server ends the stream after the last message; without this
      // EventSource would reconnect and replay a snapshot forever.
      if (message.type === 'batch_finished' || (message.type === 'snapshot' && message.finished)) {
        source.close();
      }
    };
    source.onerror = () => {
      // A Batch that does not exist answers 404, which EventSource reports as an error and retries.
      if (source.readyState === EventSource.CLOSED)
        error.value = 'Lost the connection to this run.';
    };
    return () => source.close();
  }, [batchId]);

  return { view, error };
}
