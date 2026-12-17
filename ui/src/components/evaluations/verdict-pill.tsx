import { cn } from '@/lib/utils';
import type { CapabilityVerdict } from '@/services/evaluations-types';
import { VERDICT_LABELS } from './labels';

const STYLES: Record<CapabilityVerdict, string> = {
  works_well: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
  unreliable: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  doesnt_work: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
  not_assessed: 'bg-muted text-muted-foreground',
};

// Verdicts live on Capabilities only; an Evaluation shows its Pass Rate instead.
export function VerdictPill({ verdict, title }: { verdict: CapabilityVerdict; title?: string }) {
  return (
    <span
      data-slot="verdict-pill"
      data-verdict={verdict}
      title={title}
      class={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        STYLES[verdict],
      )}
    >
      {VERDICT_LABELS[verdict]}
    </span>
  );
}
