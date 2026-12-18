import { useSignal } from '@preact/signals';
import { useLocation } from 'preact-iso';
import { Button } from '@/components/ui/button';
import { runTimeLabel } from './batch-state';
import { RecommendationPill } from '@/components/evaluations/recommendation-pill';
import type { PartialReason, Report } from '@/services/evaluations-types';

const PARTIAL_LABELS: Record<PartialReason, string> = {
  stopped: 'Stopped',
  interrupted: 'Interrupted',
  running: 'Running',
  no_judge: 'No judge',
};

// Every Report, newest first, with two checkboxes to pick a Compare pair.
export function RecentReports({ reports }: { reports: Report[] }) {
  const { route } = useLocation();
  const picked = useSignal<string[]>([]);

  function toggle(setupKey: string) {
    picked.value = picked.value.includes(setupKey)
      ? picked.value.filter((k) => k !== setupKey)
      : [...picked.value, setupKey].slice(-2);
  }

  if (reports.length === 0) return null;

  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between">
        <h2 class="text-base font-semibold">Recent reports</h2>
        <Button
          size="sm"
          variant="outline"
          disabled={picked.value.length !== 2}
          onClick={() => route(`/evaluations/compare?a=${picked.value[0]}&b=${picked.value[1]}`)}
        >
          Compare selected
        </Button>
      </div>
      {reports.map((r) => (
        <div
          key={r.setupKey}
          class="flex flex-wrap items-center gap-3 rounded-lg border border-border p-3 text-sm"
        >
          <input
            type="checkbox"
            aria-label={`Select ${r.candidate.model} from ${r.startedAt} to compare`}
            checked={picked.value.includes(r.setupKey)}
            onChange={() => toggle(r.setupKey)}
          />
          <a class="min-w-40 flex-1 hover:underline" href={`/evaluations/reports/${r.setupKey}`}>
            {r.candidate.model}
            <span class="ml-2 text-xs text-muted-foreground">
              {new Date(r.startedAt).toLocaleString()}
            </span>
          </a>
          <RecommendationPill recommendation={r.recommendation} />
          {runTimeLabel(r) && (
            <span class="text-xs text-muted-foreground" data-testid="report-time">
              {runTimeLabel(r)}
            </span>
          )}
          {r.partialReasons.map((reason) => (
            <span key={reason} class="text-xs text-amber-600 dark:text-amber-400">
              Partial · {PARTIAL_LABELS[reason]}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}
