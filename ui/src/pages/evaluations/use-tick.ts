import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';

// The current time, refreshed every second while `active`, for live timers.
export function useTick(active: boolean): number {
  const now = useSignal(Date.now());
  useEffect(() => {
    if (!active) return;
    now.value = Date.now();
    const id = setInterval(() => (now.value = Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now.value;
}
