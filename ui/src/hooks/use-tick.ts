import { signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

/** Current time in epoch ms, refreshed once a second while any `useTick(true)` consumer is mounted. */
export const now = signal(Date.now());

let subscribers = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/**
 * Keeps the shared `now` signal ticking while `active`. One interval serves every
 * consumer; it starts with the first and is cleared when the last goes inactive.
 */
export function useTick(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    now.value = Date.now();
    if (subscribers++ === 0) {
      timer = setInterval(() => {
        now.value = Date.now();
      }, 1000);
    }
    return () => {
      if (--subscribers === 0) {
        clearInterval(timer);
        timer = undefined;
      }
    };
  }, [active]);
}
