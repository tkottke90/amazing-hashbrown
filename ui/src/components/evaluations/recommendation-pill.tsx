import { cn } from '@/lib/utils';
import type { Recommendation } from '@/services/evaluations-types';
import { RECOMMENDATION_LABELS } from './labels';

const STYLES: Record<Recommendation, string> = {
  full_agent: 'bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-300',
  sub_agent: 'bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300',
  not_recommended: 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
};

// null means a Recommendation cannot be given yet (a Capability is not assessed).
export function RecommendationPill({ recommendation }: { recommendation: Recommendation | null }) {
  if (recommendation === null) {
    return (
      <span
        data-slot="recommendation-pill"
        class="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground"
      >
        No recommendation yet
      </span>
    );
  }
  return (
    <span
      data-slot="recommendation-pill"
      data-recommendation={recommendation}
      class={cn(
        'inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        STYLES[recommendation],
      )}
    >
      {RECOMMENDATION_LABELS[recommendation]}
    </span>
  );
}
