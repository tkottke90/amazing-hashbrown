import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Layout } from '@/components/layout';
import { Button } from '@/components/ui/button';
import {
  CAPABILITY_IDS,
  CAPABILITY_LABELS,
  NOT_ASSESSED_REASONS,
  formatPercent,
} from '@/components/evaluations/labels';
import { RecommendationPill } from '@/components/evaluations/recommendation-pill';
import { hasSampling, suggestionLink } from '@/pages/settings/model-settings-prefill';
import { SetupDifferences } from '@/components/evaluations/setup-differences';
import { TrialDots, type TrialDot } from '@/components/evaluations/trial-dots';
import { VerdictPill } from '@/components/evaluations/verdict-pill';
import { useTitle } from '@/hooks/use-title';
import {
  deleteReport,
  exportReportYaml,
  getReport,
  getTrialDetails,
} from '@/services/evaluations-api';
import { downloadYaml } from '@/lib/download-file';
import type {
  CapabilityId,
  ReportDetail,
  ScenarioRow,
  TrialDetailRow,
} from '@/services/evaluations-types';
import { runTimeLabel } from './batch-state';
import { readTrialDetails } from './trial-details';

function TrialPanel({ row }: { row: TrialDetailRow }) {
  const readable = readTrialDetails(row.details);
  return (
    <div data-testid="trial-panel" class="space-y-2 rounded-md bg-muted/40 p-3 text-sm">
      <div class="font-medium">
        Try {row.trialNumber}: {row.result}
        {row.errorKind ? ` (${row.errorKind.replace('_', ' ')})` : ''}
      </div>
      {readable.error && (
        <p role="alert" class="text-xs text-destructive">
          {readable.error}
        </p>
      )}
      {readable.response && (
        <div>
          <div class="text-xs text-muted-foreground">What the model said</div>
          <pre class="mt-1 max-h-60 overflow-auto whitespace-pre-wrap text-xs">
            {readable.response}
          </pre>
        </div>
      )}
      {readable.checks.length > 0 && (
        <ul class="space-y-1">
          {readable.checks.map((c) => (
            <li key={c.text}>
              <span aria-hidden="true">{c.passed === null ? '–' : c.passed ? '✓' : '✗'}</span>{' '}
              {c.text}
              {c.reason && <span class="text-muted-foreground"> — {c.reason}</span>}
            </li>
          ))}
        </ul>
      )}
      {!readable.response && !readable.error && readable.checks.length === 0 && readable.raw && (
        <pre class="max-h-60 overflow-auto text-xs">{readable.raw}</pre>
      )}
      {!readable.raw && <p class="text-muted-foreground">No details were stored for this try.</p>}
    </div>
  );
}

function ScenarioLine({ setupKey, row }: { setupKey: string; row: ScenarioRow }) {
  const open = useSignal<TrialDetailRow | null>(null);
  const failed = useSignal<string | null>(null);

  async function select(trial: TrialDot) {
    try {
      const rows = await getTrialDetails(setupKey, row.scenarioId);
      open.value =
        rows.find(
          (r) => r.evaluationId === row.evaluationId && r.trialNumber === trial.trialNumber,
        ) ?? null;
      failed.value = open.value ? null : 'No details for that try.';
    } catch (err) {
      failed.value = err instanceof Error ? err.message : 'Could not load that try';
    }
  }

  return (
    <li class="space-y-2">
      <div class="flex items-center gap-3 text-sm">
        <span class="min-w-40 flex-1 truncate" title={row.scenarioId}>
          {row.scenarioId}
        </span>
        <TrialDots trials={row.trials} onSelect={(t) => void select(t)} />
      </div>
      {failed.value && <p class="text-xs text-destructive">{failed.value}</p>}
      {open.value && <TrialPanel row={open.value} />}
    </li>
  );
}

function CapabilitySection({
  capability,
  detail,
}: {
  capability: CapabilityId;
  detail: ReportDetail;
}) {
  const { report } = detail;
  const assessment = report.capabilities?.[capability];
  if (!assessment) return null;
  const lever = detail.levers.find((l) => l.capability === capability);
  const evaluations = report.evaluations.filter((e) => e.capability === capability);

  return (
    <details class="rounded-lg border border-border p-3" data-testid={`capability-${capability}`}>
      <summary class="flex cursor-pointer flex-wrap items-center gap-3">
        <span class="min-w-48 flex-1 font-medium">{CAPABILITY_LABELS[capability]}</span>
        <VerdictPill
          verdict={assessment.verdict}
          title={
            assessment.notAssessedReason
              ? NOT_ASSESSED_REASONS[assessment.notAssessedReason]
              : undefined
          }
        />
        <span class="w-14 text-right text-sm tabular-nums">
          {formatPercent(assessment.passRate)}
        </span>
        {assessment.errored > 0 && (
          <span class="text-xs text-amber-600 dark:text-amber-400">
            {assessment.errored} errored
          </span>
        )}
      </summary>
      <div class="mt-3 space-y-3">
        {assessment.notAssessedReason && (
          <p class="text-sm text-muted-foreground">
            {NOT_ASSESSED_REASONS[assessment.notAssessedReason]}
          </p>
        )}
        {lever && <p class="text-sm">{lever.sentence}</p>}
        {evaluations.map((ev) => (
          <div key={ev.evaluationId} class="space-y-2">
            <div class="text-sm font-medium">
              {ev.evaluationId}{' '}
              <span class="font-normal text-muted-foreground">
                {formatPercent(ev.passRate)} · {ev.passed} passed, {ev.failed} failed
              </span>
            </div>
            <ul class="space-y-2">
              {detail.scenarios
                .filter((s) => s.evaluationId === ev.evaluationId)
                .map((s) => (
                  <ScenarioLine key={s.scenarioId} setupKey={report.setupKey} row={s} />
                ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}

// path prop is consumed by preact-iso's Router; `setupKey` comes from /evaluations/reports/:setupKey
export function EvaluationReportView({ setupKey }: { path?: string; setupKey?: string }) {
  useTitle('Evaluation report');
  const { route } = useLocation();
  const detail = useSignal<ReportDetail | null>(null);
  const error = useSignal<string | null>(null);
  const confirming = useSignal(false);
  const exportError = useSignal<string | null>(null);

  useEffect(() => {
    detail.value = null;
    error.value = null;
    getReport(setupKey ?? '')
      .then((d) => (detail.value = d))
      .catch(
        (err: unknown) => (error.value = err instanceof Error ? err.message : 'Could not load'),
      );
  }, [setupKey]);

  async function remove() {
    try {
      await deleteReport(setupKey ?? '');
      route('/evaluations');
    } catch (err) {
      confirming.value = false;
      error.value = err instanceof Error ? err.message : 'Could not delete';
    }
  }

  async function exportYaml() {
    exportError.value = null;
    try {
      const { filename, yaml } = await exportReportYaml(setupKey ?? '');
      downloadYaml(filename, yaml);
    } catch (err) {
      exportError.value = err instanceof Error ? err.message : 'Could not export';
    }
  }

  const d = detail.value;
  const report = d?.report;

  return (
    <Layout>
      <div class="flex h-full flex-col overflow-y-auto">
        <div class="mx-auto w-full max-w-4xl space-y-5 px-6 pt-6 pb-10">
          <a href="/evaluations" class="text-sm text-muted-foreground hover:underline">
            ← Evaluations
          </a>
          {error.value && (
            <p role="alert" class="text-sm text-destructive">
              {error.value}
            </p>
          )}
          {!d && !error.value && <p class="text-sm text-muted-foreground">Loading…</p>}

          {d && report && (
            <>
              <header class="space-y-2">
                <h1 class="text-xl font-semibold">{report.candidate.model}</h1>
                <div class="flex flex-wrap items-center gap-2">
                  <RecommendationPill recommendation={report.recommendation} />
                  {runTimeLabel(report) && (
                    <span class="text-xs text-muted-foreground" data-testid="report-time">
                      {runTimeLabel(report)}
                    </span>
                  )}
                  {report.partialReasons.length > 0 && (
                    <span class="text-xs text-amber-600 dark:text-amber-400">Partial report</span>
                  )}
                </div>
                {hasSampling(report.candidate) && (
                  <a
                    href={suggestionLink(
                      report.candidate.provider,
                      report.candidate.model,
                      report.candidate,
                    )}
                    class="text-xs text-muted-foreground underline"
                  >
                    Use these settings in Providers
                  </a>
                )}
                <div class="space-y-1">
                  <Button variant="outline" size="sm" onClick={() => void exportYaml()}>
                    Export YAML
                  </Button>
                  <p class="text-xs text-muted-foreground">
                    Includes the model's responses and tool calls. Check it for anything private
                    before sharing.
                  </p>
                  {exportError.value && (
                    <p role="alert" class="text-xs text-destructive">
                      {exportError.value}
                    </p>
                  )}
                </div>
                <p data-testid="headline" class="text-sm">
                  {d.headline}
                </p>
                <dl class="flex flex-wrap gap-x-8 gap-y-1 text-sm text-muted-foreground">
                  <div>
                    <dt class="inline">Fit score </dt>
                    <dd class="inline text-foreground">
                      {report.fitScore === null ? '—' : `${Math.round(report.fitScore)} / 100`}
                    </dd>
                  </div>
                  <div>
                    <dt class="inline">Judge </dt>
                    <dd class="inline text-foreground">
                      {report.judge ? `${report.judge.model} · ${report.judge.provider}` : 'none'}
                    </dd>
                  </div>
                  <div>
                    <dt class="inline">Tries per scenario </dt>
                    <dd class="inline text-foreground">{report.trialsPerScenario}</dd>
                  </div>
                  <div>
                    <dt class="inline">Cost </dt>
                    <dd class="inline text-foreground">
                      {report.totalCostUsd === null
                        ? 'unknown'
                        : `$${report.totalCostUsd.toFixed(2)}${report.costIncomplete ? ' (incomplete)' : ''}`}
                    </dd>
                  </div>
                </dl>
                {d.judgeCheck && (
                  <p
                    class={`text-xs ${d.judgeCheck.warn ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'}`}
                  >
                    Judge agreed on {d.judgeCheck.agreed} of {d.judgeCheck.total} known answers
                  </p>
                )}
                {report.judge &&
                  report.judge.provider === report.candidate.provider &&
                  report.judge.model === report.candidate.model && (
                    <p class="text-xs text-amber-600 dark:text-amber-400">
                      Self-judged: this model marked its own work, which tends to inflate scores.
                    </p>
                  )}
              </header>

              {d.skillChanged && (
                <p role="note" class="text-sm text-amber-600 dark:text-amber-400">
                  The skill changed since this run.
                </p>
              )}

              {d.regression && (
                <section
                  data-testid="regression"
                  class="space-y-2 rounded-lg border border-amber-500/50 p-3"
                >
                  <h2 class="text-sm font-semibold">Worse than the previous report</h2>
                  <ul class="text-sm">
                    {d.regression.findings.map((f) => (
                      <li key={f.capability}>
                        {CAPABILITY_LABELS[f.capability]}: {formatPercent(f.from.passRate)} →{' '}
                        {formatPercent(f.to.passRate)}
                      </li>
                    ))}
                  </ul>
                  <h3 class="text-xs font-medium text-muted-foreground">
                    What changed in the setup
                  </h3>
                  <SetupDifferences differences={d.regression.setupChanges} />
                </section>
              )}

              {report.capabilities && (
                <section class="space-y-2">
                  <h2 class="text-base font-semibold">Where it is strong and weak</h2>
                  {CAPABILITY_IDS.map((id) => (
                    <CapabilitySection key={id} capability={id} detail={d} />
                  ))}
                </section>
              )}

              {!report.capabilities && (
                <section class="space-y-2">
                  <h2 class="text-base font-semibold">Evaluations</h2>
                  {report.evaluations.map((ev) => (
                    <div key={ev.evaluationId} class="rounded-lg border border-border p-3">
                      <div class="text-sm font-medium">
                        {ev.evaluationId} · {formatPercent(ev.passRate)}
                      </div>
                      <ul class="mt-2 space-y-2">
                        {d.scenarios
                          .filter((s) => s.evaluationId === ev.evaluationId)
                          .map((s) => (
                            <ScenarioLine key={s.scenarioId} setupKey={report.setupKey} row={s} />
                          ))}
                      </ul>
                    </div>
                  ))}
                </section>
              )}

              <footer class="flex items-center gap-2 border-t border-border pt-4">
                {confirming.value ? (
                  <>
                    <span class="text-sm">Delete this report and all its tries?</span>
                    <Button variant="destructive" size="sm" onClick={() => void remove()}>
                      Delete
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => (confirming.value = false)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => (confirming.value = true)}>
                    Delete report
                  </Button>
                )}
              </footer>
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
