import { useSignal } from '@preact/signals';
import { Button } from '@/components/ui/button';
import { CAPABILITY_IDS, CAPABILITY_LABELS } from '@/components/evaluations/labels';
import { RecommendationPill } from '@/components/evaluations/recommendation-pill';
import { VerdictPill } from '@/components/evaluations/verdict-pill';
import { deleteCandidate } from '@/services/evaluations-api';
import type { LeaderboardRow } from '@/services/evaluations-types';

// One row per Candidate: its latest complete Report (spec 8). A Candidate with
// only partial Reports is shown as Incomplete rather than hidden.
export function Leaderboard({
  rows,
  onChanged,
}: {
  rows: LeaderboardRow[];
  onChanged: () => void;
}) {
  const confirming = useSignal<string | null>(null);
  const error = useSignal<string | null>(null);

  async function remove(candidateKey: string) {
    try {
      await deleteCandidate(candidateKey);
      confirming.value = null;
      onChanged();
    } catch (err) {
      confirming.value = null;
      error.value = err instanceof Error ? err.message : 'Could not delete';
    }
  }

  if (rows.length === 0) {
    return (
      <p class="text-sm text-muted-foreground">
        Nothing has been checked yet. Pick a model above and start a check.
      </p>
    );
  }

  return (
    <div data-testid="leaderboard" class="space-y-2">
      {error.value && (
        <p role="alert" class="text-sm text-destructive">
          {error.value}
        </p>
      )}
      {rows.map((row) => (
        <div
          key={row.candidateKey}
          class="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3"
        >
          <div class="min-w-40 flex-1">
            <a
              class="font-medium hover:underline"
              href={`/evaluations/reports/${row.report.setupKey}`}
            >
              {row.candidate.model}
            </a>
            <div class="text-xs text-muted-foreground">{row.candidate.provider}</div>
          </div>
          <RecommendationPill recommendation={row.report.recommendation} />
          <span class="w-16 text-sm tabular-nums" title="Fit score">
            {row.report.fitScore === null ? '—' : `${Math.round(row.report.fitScore)} / 100`}
          </span>
          <div class="flex flex-wrap gap-1">
            {CAPABILITY_IDS.map((id) => (
              <span key={id} title={CAPABILITY_LABELS[id]}>
                <VerdictPill verdict={row.report.capabilities?.[id].verdict ?? 'not_assessed'} />
              </span>
            ))}
          </div>
          {row.state === 'incomplete' && (
            <span class="text-xs text-amber-600 dark:text-amber-400">Incomplete</span>
          )}
          {row.olderCatalog && <span class="text-xs text-muted-foreground">older catalog</span>}
          {confirming.value === row.candidateKey ? (
            <span class="flex items-center gap-2">
              <span class="text-xs">Delete every report for {row.candidate.model}?</span>
              <Button size="xs" variant="destructive" onClick={() => void remove(row.candidateKey)}>
                Delete
              </Button>
              <Button size="xs" variant="ghost" onClick={() => (confirming.value = null)}>
                Cancel
              </Button>
            </span>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              aria-label={`Delete ${row.candidate.model}`}
              onClick={() => (confirming.value = row.candidateKey)}
            >
              Delete
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}
