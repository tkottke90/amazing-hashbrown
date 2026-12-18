import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { getActiveBatch } from '@/services/evaluations-api';
import type { BatchSnapshot } from '@/services/evaluations-types';

// The Batch running right now, or null. Polled rather than streamed so the
// sidebar and the Evaluations page can show "something is running" without
// knowing a Batch id. One timer is shared by every component that uses it.
export const activeBatch = signal<BatchSnapshot | null>(null);

const POLL_MS = 5000;
let users = 0;
let timer: ReturnType<typeof setInterval> | undefined;

export async function refreshActiveBatch(): Promise<void> {
  try {
    activeBatch.value = (await getActiveBatch()).batch;
  } catch {
    // A failed poll must not flash the indicator off; the next poll corrects it.
  }
}

function poll(): void {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  void refreshActiveBatch();
}

export function useActiveEvaluation(): typeof activeBatch {
  useEffect(() => {
    users++;
    poll();
    if (users === 1) timer = setInterval(poll, POLL_MS);
    return () => {
      users--;
      if (users === 0 && timer) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  }, []);
  return activeBatch;
}
