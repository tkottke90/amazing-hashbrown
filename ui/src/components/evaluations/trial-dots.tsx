import { cn } from '@/lib/utils';
import type { TrialErrorKind, TrialResult } from '@/services/evaluations-types';

const STYLES: Record<TrialResult, string> = {
  passed: 'bg-green-500',
  failed: 'bg-red-500',
  errored: 'bg-amber-500',
  unscored: 'bg-muted-foreground/40',
};

const LABELS: Record<TrialResult, string> = {
  passed: 'passed',
  failed: 'failed',
  errored: 'errored',
  unscored: 'not scored',
};

export interface TrialDot {
  trialNumber: number;
  result: TrialResult;
  errorKind?: TrialErrorKind;
}

// One dot per try. Errored tries are a different colour from failed ones: an
// error says nothing about the model's quality.
export function TrialDots({
  trials,
  onSelect,
}: {
  trials: TrialDot[];
  onSelect?: (trial: TrialDot) => void;
}) {
  return (
    <span data-slot="trial-dots" class="inline-flex items-center gap-1">
      {trials.map((t) => {
        const label = `Try ${t.trialNumber}: ${LABELS[t.result]}${t.errorKind === 'timed_out' ? ' (timed out)' : ''}`;
        return (
          <button
            key={t.trialNumber}
            type="button"
            aria-label={label}
            title={label}
            data-result={t.result}
            disabled={!onSelect}
            onClick={() => onSelect?.(t)}
            class={cn('size-3 rounded-full', STYLES[t.result], onSelect && 'cursor-pointer')}
          />
        );
      })}
    </span>
  );
}
