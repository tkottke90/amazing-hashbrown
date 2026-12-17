import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Layout } from '@/components/layout';
import { CAPABILITY_LABELS, formatPercent } from '@/components/evaluations/labels';
import { RecommendationPill } from '@/components/evaluations/recommendation-pill';
import { SetupDifferences } from '@/components/evaluations/setup-differences';
import { VerdictPill } from '@/components/evaluations/verdict-pill';
import { useTitle } from '@/hooks/use-title';
import { compareReports } from '@/services/evaluations-api';
import type { Comparison } from '@/services/evaluations-types';

const signed = (n: number | null): string =>
  n === null ? '—' : `${n > 0 ? '+' : ''}${Math.round(n * 10) / 10}`;

// path prop is consumed by preact-iso's Router; the two Reports come from ?a=&b=
export function EvaluationCompareView(_props: { path?: string }) {
  useTitle('Compare evaluations');
  const { query } = useLocation();
  const a = query['a'] ?? '';
  const b = query['b'] ?? '';
  const data = useSignal<Comparison | null>(null);
  const error = useSignal<string | null>(null);

  useEffect(() => {
    data.value = null;
    error.value = null;
    if (!a || !b) {
      error.value = 'Pick two reports to compare.';
      return;
    }
    compareReports(a, b)
      .then((c) => (data.value = c))
      .catch(
        (err: unknown) => (error.value = err instanceof Error ? err.message : 'Could not compare'),
      );
  }, [a, b]);

  const c = data.value;

  return (
    <Layout>
      <div class="flex h-full flex-col overflow-y-auto">
        <div class="mx-auto w-full max-w-4xl space-y-5 px-6 pt-6 pb-10">
          <a href="/evaluations" class="text-sm text-muted-foreground hover:underline">
            ← Evaluations
          </a>
          <h1 class="text-xl font-semibold">Compare</h1>
          {error.value && (
            <p role="alert" class="text-sm text-destructive">
              {error.value}
            </p>
          )}
          {c && (
            <>
              {!c.directlyComparable && (
                <p role="note" class="text-sm text-amber-600 dark:text-amber-400">
                  Not directly comparable: these reports used a different judge or catalog version.
                </p>
              )}
              <div class="grid grid-cols-3 gap-3 text-sm">
                <div />
                <div class="font-medium">Report A</div>
                <div class="font-medium">Report B</div>
                <div class="text-muted-foreground">Recommendation</div>
                <RecommendationPill recommendation={c.recommendation.a} />
                <RecommendationPill recommendation={c.recommendation.b} />
                <div class="text-muted-foreground">Fit score</div>
                <div>{c.fitScore.a === null ? '—' : Math.round(c.fitScore.a)}</div>
                <div>
                  {c.fitScore.b === null ? '—' : Math.round(c.fitScore.b)}{' '}
                  <span class="text-muted-foreground">({signed(c.fitScore.delta)})</span>
                </div>
              </div>

              <table class="w-full text-sm" data-testid="compare-table">
                <thead class="text-left text-xs text-muted-foreground">
                  <tr>
                    <th class="py-1 font-normal">Capability</th>
                    <th class="font-normal">A</th>
                    <th class="font-normal">B</th>
                    <th class="font-normal">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {c.capabilities.map((row) => (
                    <tr key={row.capability} class="border-t border-border">
                      <td class="py-2">{CAPABILITY_LABELS[row.capability]}</td>
                      <td>
                        <VerdictPill verdict={row.a.verdict} /> {formatPercent(row.a.passRate)}
                      </td>
                      <td>
                        <VerdictPill verdict={row.b.verdict} /> {formatPercent(row.b.passRate)}
                      </td>
                      <td class="tabular-nums">{signed(row.passRateDeltaPoints)} points</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <section class="space-y-1">
                <h2 class="text-sm font-semibold">Setup differences</h2>
                <SetupDifferences differences={c.setupDifferences} />
              </section>
            </>
          )}
        </div>
      </div>
    </Layout>
  );
}
