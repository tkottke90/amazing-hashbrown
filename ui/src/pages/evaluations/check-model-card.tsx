import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { formatDuration, formatUsd } from '@/components/evaluations/labels';
import { providers, fetchProviders, type ProviderInfo } from '@/hooks/use-providers';
import { estimateBatch, runJudgeCheck, startBatch } from '@/services/evaluations-api';
import type {
  BatchScope,
  EstimateResponse,
  JudgeIdentity,
  StoredJudgeCheck,
} from '@/services/evaluations-types';
import { RequestError } from '@/utils/fetch.utils';
import { ModelPickerButton } from '@/components/model-picker-button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { CalibrationModal } from './calibration-modal';
import {
  buildBatchRequest,
  clampTrials,
  DEFAULT_TRIALS,
  type CheckInput,
  type SamplingPreset,
} from './check-model-state';

// Option values are URI-encoded so provider and model names can hold any character.
const pair = (provider: string, model: string): string =>
  `${encodeURIComponent(provider)}/${encodeURIComponent(model)}`;
const unpair = (value: string): { provider: string; model: string } => {
  const [provider = '', model = ''] = value.split('/');
  return { provider: decodeURIComponent(provider), model: decodeURIComponent(model) };
};

function ownSamplingOf(all: ProviderInfo[], provider: string, model: string) {
  return all.find((p) => p.name === provider)?.models.find((m) => m.id === model)?.sampling;
}

function CostLine({ response }: { response: EstimateResponse }) {
  const { estimate } = response;
  const cost =
    estimate.total.kind === 'free'
      ? '$0.00 on a local model'
      : estimate.total.kind === 'unknown'
        ? 'cost unknown (no price configured)'
        : `${formatUsd(estimate.total.lowUsd)} to ${formatUsd(estimate.total.highUsd)}`;
  const time = estimate.duration
    ? `about ${formatDuration(estimate.duration.lowMs)} to ${formatDuration(estimate.duration.highMs)}`
    : 'time unknown until this model has run once';
  return (
    <p data-testid="estimate-line" class="text-sm text-muted-foreground">
      Runs {response.evaluations.length} evaluations and {response.scenarioCount} scenarios (
      {estimate.totalCalls} model calls), {time}, {cost}.
    </p>
  );
}

function JudgeCheckLine({
  judge,
  check,
  onCheck,
  checking,
}: {
  judge: JudgeIdentity;
  check: StoredJudgeCheck | null;
  onCheck: () => void;
  checking: boolean;
}) {
  return (
    <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {check ? (
        <span class={check.warn ? 'text-amber-600 dark:text-amber-400' : ''}>
          {check.warn ? 'Warning: ' : ''}Agreed on {check.agreed} of {check.total} known answers
        </span>
      ) : (
        <span>
          {judge.model} has not been checked yet. The check asks it {6} questions with known
          answers.
        </span>
      )}
      <Button type="button" size="xs" variant="outline" disabled={checking} onClick={onCheck}>
        {checking ? 'Checking…' : check ? 'Check again' : 'Check this judge'}
      </Button>
    </div>
  );
}

// First check (spec 3): pick a model, optionally a Judge, see what it will cost,
// start. Everything else is under Customize.
export function CheckModelCard({
  initial,
  scope,
  title = 'Check a model',
  intro = "Find out whether a model can run this app's agents, and in what role.",
}: {
  initial?: { provider: string; model: string };
  scope?: BatchScope;
  title?: string;
  intro?: string;
}) {
  const { route } = useLocation();
  const model = useSignal(initial ? pair(initial.provider, initial.model) : '');
  const judgeChoice = useSignal<string>('default'); // 'default' | 'none' | pair
  const trials = useSignal(DEFAULT_TRIALS);
  const preset = useSignal<SamplingPreset>('own');
  const estimate = useSignal<EstimateResponse | null>(null);
  const problem = useSignal<string | null>(null);
  const confirming = useSignal<EstimateResponse | null>(null);
  const starting = useSignal(false);
  const checking = useSignal(false);
  const judgeCheck = useSignal<StoredJudgeCheck | null>(null);

  useEffect(() => {
    void fetchProviders();
  }, []);

  const picked = model.value ? unpair(model.value) : null;
  const pickedJudge =
    judgeChoice.value !== 'default' && judgeChoice.value !== 'none'
      ? unpair(judgeChoice.value)
      : null;

  function input(): CheckInput | null {
    if (!picked) return null;
    const judge =
      judgeChoice.value === 'default'
        ? 'default'
        : judgeChoice.value === 'none'
          ? null
          : unpair(judgeChoice.value);
    return {
      provider: picked.provider,
      model: picked.model,
      judge,
      trials: trials.value,
      preset: preset.value,
      ownSampling: ownSamplingOf(providers.value, picked.provider, picked.model),
      custom: {},
      scope,
    };
  }

  // Re-estimate whenever the choice changes, so the line always matches what
  // Start would run.
  useEffect(() => {
    const current = input();
    estimate.value = null;
    problem.value = null;
    if (!current) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      estimateBatch(buildBatchRequest(current))
        .then((r) => {
          if (cancelled) return;
          estimate.value = r;
          judgeCheck.value = r.judgeCheck;
        })
        .catch((err: unknown) => {
          if (!cancelled) problem.value = describe(err);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    model.value,
    judgeChoice.value,
    trials.value,
    preset.value,
    providers.value,
    scope?.kind === 'skill' ? `${scope.skill}:${scope.custom}` : 'builtin',
  ]);

  async function start(confirmed: boolean) {
    const current = input();
    if (!current) return;
    starting.value = true;
    problem.value = null;
    try {
      const { batchId } = await startBatch(buildBatchRequest(current, confirmed));
      route(`/evaluations/batches/${batchId}`);
    } catch (err) {
      if (err instanceof RequestError && err.code === 'confirmation_required' && estimate.value) {
        confirming.value = estimate.value;
      } else {
        problem.value = describe(err);
      }
    } finally {
      starting.value = false;
    }
  }

  async function checkJudge() {
    const judge = estimate.value?.judge;
    if (!judge) return;
    checking.value = true;
    try {
      judgeCheck.value = await runJudgeCheck(judge, true);
    } catch (err) {
      problem.value = describe(err);
    } finally {
      checking.value = false;
    }
  }

  const response = estimate.value;

  return (
    <Card data-testid="check-model-card">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <p class="text-sm text-muted-foreground">{intro}</p>
      </CardHeader>
      <CardContent class="space-y-4">
        <div class="space-y-1.5">
          <label class="text-sm font-medium" htmlFor="eval-model">
            Model under test
          </label>
          <ModelPickerButton
            id="eval-model"
            label={picked ? `${picked.model} · ${picked.provider}` : 'Choose a model…'}
            active={picked}
            onSelect={(provider, id) => (model.value = pair(provider, id))}
          />
        </div>

        {picked && (
          <CalibrationModal
            provider={picked.provider}
            model={picked.model}
            trigger={
              <Button type="button" size="xs" variant="outline">
                Timeout and calibration
              </Button>
            }
          />
        )}

        <div class="space-y-1.5">
          <label class="text-sm font-medium" htmlFor="eval-judge">
            Judge{' '}
            <span class="font-normal text-muted-foreground">
              (scores the checks a script can't, like "does this summary read well")
            </span>
          </label>
          <ModelPickerButton
            id="eval-judge"
            label={
              judgeChoice.value === 'default'
                ? 'Default judge'
                : judgeChoice.value === 'none'
                  ? 'No judge: skip those checks'
                  : `${pickedJudge!.model} · ${pickedJudge!.provider}`
            }
            active={pickedJudge}
            onSelect={(provider, id) => (judgeChoice.value = pair(provider, id))}
            leading={
              <>
                <DropdownMenuItem onSelect={() => (judgeChoice.value = 'default')}>
                  Default judge
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => (judgeChoice.value = 'none')}>
                  No judge: skip those checks
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            }
          />
          {response?.judge && (
            <JudgeCheckLine
              judge={response.judge}
              check={judgeCheck.value}
              checking={checking.value}
              onCheck={() => void checkJudge()}
            />
          )}
          {response?.selfJudging && (
            <p role="note" class="text-sm text-amber-600 dark:text-amber-400">
              Self-judging. This model would mark its own work, which tends to inflate scores. You
              can still run it; the Report carries this notice.
            </p>
          )}
          {response && response.judge === null && (
            <p role="note" class="text-sm text-amber-600 dark:text-amber-400">
              No judge. Checks that need one stay unscored, so some capabilities will show "Not
              assessed" and there will be no Recommendation.
            </p>
          )}
        </div>

        <details class="rounded-md border border-border p-3">
          <summary class="cursor-pointer text-sm font-medium">Customize</summary>
          <div class="mt-3 grid gap-3 sm:grid-cols-2">
            <div class="space-y-1.5">
              <label class="text-sm" htmlFor="eval-trials">
                Tries per scenario
              </label>
              <input
                id="eval-trials"
                type="number"
                min={1}
                max={10}
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={trials.value}
                onInput={(e) =>
                  (trials.value = clampTrials(Number((e.target as HTMLInputElement).value)))
                }
              />
            </div>
            <div class="space-y-1.5">
              <label class="text-sm" htmlFor="eval-sampling">
                Sampling
              </label>
              <select
                id="eval-sampling"
                class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={preset.value}
                onChange={(e) =>
                  (preset.value = (e.target as HTMLSelectElement).value as SamplingPreset)
                }
              >
                <option value="own">Use this model's settings from Providers</option>
                <option value="reproducible">Reproducible: temperature 0</option>
              </select>
            </div>
          </div>
        </details>

        {response && <CostLine response={response} />}
        {problem.value && (
          <p role="alert" class="text-sm text-destructive">
            {problem.value}
          </p>
        )}

        {confirming.value ? (
          <div
            role="alertdialog"
            aria-label="Confirm run"
            class="space-y-2 rounded-md border border-amber-500/50 p-3"
          >
            <p class="text-sm">
              {confirming.value.estimate.total.kind === 'unknown'
                ? 'The cost of this run is unknown because no price is set for a hosted model. Start anyway?'
                : `This run could cost up to ${
                    confirming.value.estimate.total.kind === 'priced'
                      ? formatUsd(confirming.value.estimate.total.highUsd)
                      : '$0.00'
                  }. Start anyway?`}
            </p>
            <div class="flex gap-2">
              <Button type="button" disabled={starting.value} onClick={() => void start(true)}>
                Start anyway
              </Button>
              <Button type="button" variant="ghost" onClick={() => (confirming.value = null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <Button
            type="button"
            disabled={!picked || starting.value || !response}
            onClick={() => void start(false)}
          >
            {starting.value ? 'Starting…' : 'Start check'}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function describe(err: unknown): string {
  if (err instanceof RequestError && err.code === 'catalog_empty') {
    return 'The Built-In catalog has no evaluations yet, so there is nothing to run.';
  }
  return err instanceof Error ? err.message : 'Something went wrong';
}
