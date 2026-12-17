import { useSignal } from '@preact/signals';
import { Layout } from '@/components/layout';
import { Button } from '@/components/ui/button';
import { CAPABILITY_LABELS } from '@/components/evaluations/labels';
import { useTitle } from '@/hooks/use-title';
import { stopBatch } from '@/services/evaluations-api';
import type { BatchStopReason, RunProgress } from '@/services/evaluations-types';
import { batchProgress } from './batch-state';
import { useEvaluationBatch } from './use-evaluation-batch';

const STOP_MESSAGES: Record<BatchStopReason, string> = {
  user: 'You stopped this run. The tries that finished are kept.',
  provider_failures:
    'Stopped after three provider errors in a row. Check that the model is reachable.',
  spend_guard: 'Stopped because spending passed twice the estimate.',
  interrupted:
    'The app restarted during this run, so it was interrupted. The tries that finished are kept.',
};

function RunRow({ run, waiting }: { run: RunProgress; waiting: boolean }) {
  const t = run.trials;
  const name = run.capability ? CAPABILITY_LABELS[run.capability] : run.evaluationId;
  return (
    <li class="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm">
      <span class="min-w-40 flex-1 font-medium">{name}</span>
      <span class="text-xs text-muted-foreground">
        {waiting
          ? 'Waiting for the model…'
          : run.status === 'running'
            ? 'Running'
            : run.status === 'queued'
              ? 'Queued'
              : run.status === 'complete'
                ? 'Done'
                : run.status === 'stopped'
                  ? 'Stopped'
                  : 'Interrupted'}
      </span>
      <span class="tabular-nums text-xs" aria-label="Tries so far">
        {t.passed} passed · {t.failed} failed
        {t.errored > 0 ? ` · ${t.errored} errored` : ''}
        {t.unscored > 0 ? ` · ${t.unscored} not scored` : ''}
      </span>
    </li>
  );
}

// path prop is consumed by preact-iso's Router; `id` comes from /evaluations/batches/:id
export function EvaluationBatchView({ id }: { path?: string; id?: string }) {
  useTitle('Evaluation run');
  const batchId = id ?? '';
  const { view, error } = useEvaluationBatch(batchId);
  const stopping = useSignal(false);
  const batch = view.value.batch;

  async function stop() {
    stopping.value = true;
    try {
      await stopBatch(batchId);
    } catch {
      // Already finished between the click and the request; the stream says so.
    } finally {
      stopping.value = false;
    }
  }

  const reportKey = batch?.runs[0]?.setupKey;

  return (
    <Layout>
      <div class="flex h-full flex-col overflow-y-auto">
        <div class="mx-auto w-full max-w-3xl space-y-4 px-6 pt-6 pb-10">
          <a href="/evaluations" class="text-sm text-muted-foreground hover:underline">
            ← Evaluations
          </a>
          <h1 class="text-xl font-semibold">Checking your model</h1>

          {error.value && (
            <p role="alert" class="text-sm text-destructive">
              {error.value}
            </p>
          )}
          {!batch && !error.value && <p class="text-sm text-muted-foreground">Loading…</p>}

          {batch && (
            <>
              {!batch.finished && (
                <p class="text-sm text-muted-foreground">
                  You can leave this page; the run continues. {batchProgress(batch).done} of{' '}
                  {batchProgress(batch).total} evaluations done.
                </p>
              )}
              {batch.finished && batch.stopReason && (
                <p role="status" class="text-sm text-amber-600 dark:text-amber-400">
                  {STOP_MESSAGES[batch.stopReason]}
                </p>
              )}
              {batch.finished && !batch.stopReason && (
                <p role="status" class="text-sm text-green-600 dark:text-green-400">
                  The run finished.
                </p>
              )}

              <ul class="space-y-2">
                {batch.runs.map((run) => (
                  <RunRow
                    key={run.runId}
                    run={run}
                    waiting={view.value.waiting[run.runId] === true}
                  />
                ))}
              </ul>

              <div class="flex gap-2">
                {!batch.finished && (
                  <Button variant="outline" disabled={stopping.value} onClick={() => void stop()}>
                    {stopping.value ? 'Stopping…' : 'Stop'}
                  </Button>
                )}
                {reportKey && (
                  <a
                    href={`/evaluations/reports/${reportKey}`}
                    class="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground"
                  >
                    {batch.finished ? 'Open the report' : 'Open the report so far'}
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
