import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { Button } from '@/components/ui/button';
import { formatRelativeTime } from '@/lib/format-relative-time';
import {
  deleteCalibration,
  getCalibration,
  startCalibration,
  stopCalibration,
} from '@/services/evaluations-api';
import type { CalibrationStatus } from '@/services/evaluations-types';
import { formatElapsed } from './batch-state';
import {
  CALIBRATION_POLL_MS,
  describeCalibration,
  formatCallTime,
  stepProgress,
} from './calibration-state';

// Timeout Calibration for the model picked above: time a tiny, a normal and a
// large call, and use the result as that model's limit in every Trial.
export function CalibrationCard({ provider, model }: { provider: string; model: string }) {
  const status = useSignal<CalibrationStatus | null>(null);
  const problem = useSignal<string | null>(null);
  const now = useSignal(Date.now());

  async function refresh(): Promise<void> {
    try {
      status.value = await getCalibration(provider, model);
    } catch {
      // A failed poll keeps the last known state; the next one corrects it.
    }
  }

  useEffect(() => {
    status.value = null;
    problem.value = null;
    void refresh();
  }, [provider, model]);

  const running = status.value?.running ?? null;
  useEffect(() => {
    if (!running) return;
    const poll = setInterval(() => void refresh(), CALIBRATION_POLL_MS);
    const tick = setInterval(() => (now.value = Date.now()), 1000);
    return () => {
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [provider, model, running !== null]);

  async function act(run: () => Promise<unknown>): Promise<void> {
    problem.value = null;
    try {
      await run();
    } catch (err) {
      problem.value = err instanceof Error ? err.message : 'That did not work';
    }
    await refresh();
  }

  const s = status.value;
  if (!s) return null;
  const c = s.calibration;

  return (
    <div data-testid="calibration" class="space-y-1.5 rounded-md border border-border p-3 text-sm">
      <div class="font-medium">Timeout</div>

      {running ? (
        <>
          <p role="status">
            {stepProgress(running.step)} · {formatElapsed(running.stepStartedAt, now.value)}
          </p>
          <p class="text-xs text-muted-foreground">
            A slow machine can take several minutes. Checks on this provider wait until it ends.
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => void act(stopCalibration)}
          >
            Stop
          </Button>
        </>
      ) : (
        <>
          {c ? (
            <p>
              <span class="font-medium">{formatCallTime(c.timeoutMs)}</span> per call, calibrated{' '}
              {formatRelativeTime(c.measuredAt)}
              <span class="block text-xs text-muted-foreground">
                {describeCalibration(c)}. Loading the model took {formatCallTime(c.coldLoadMs)}.
                Each time is a single measurement, so it can be noisy.
              </span>
            </p>
          ) : (
            <p class="text-muted-foreground">
              Using the default limit from Settings. Calibrating measures this model's speed so a
              slow machine is not failed for being slow.
            </p>
          )}
          {s.failed && (
            <p role="alert" class="text-xs text-destructive">
              The last calibration stopped at "{stepProgress(s.failed.step)}": {s.failed.error}
            </p>
          )}
          {s.busyWithOther && (
            <p class="text-xs text-muted-foreground">
              Another model is being calibrated; wait for it to finish.
            </p>
          )}
          <div class="flex gap-2">
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={s.busyWithOther}
              onClick={() => void act(() => startCalibration(provider, model))}
            >
              {c ? 'Calibrate again' : 'Calibrate timeout'}
            </Button>
            {c && (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => void act(() => deleteCalibration(provider, model))}
              >
                Clear
              </Button>
            )}
          </div>
        </>
      )}
      {problem.value && (
        <p role="alert" class="text-xs text-destructive">
          {problem.value}
        </p>
      )}
    </div>
  );
}
