import { FlaskConical } from 'lucide-preact';
import { useEffect } from 'preact/hooks';
import { useLocation } from 'preact-iso';
import { Layout } from '@/components/layout';
import {
  evaluationsError,
  evaluationsLoaded,
  leaderboard,
  refreshEvaluations,
  reports,
} from '@/hooks/use-evaluations';
import { useTitle } from '@/hooks/use-title';
import { CheckModelCard } from './check-model-card';
import { Leaderboard } from './leaderboard';
import { RecentReports } from './recent-reports';

// path prop is consumed by preact-iso's Router for route matching
export function EvaluationsView(_props: { path?: string }) {
  useTitle('Evaluations');
  const { query } = useLocation();

  useEffect(() => {
    void refreshEvaluations();
  }, []);

  // "Check this model" from Providers links here with the model pre-selected.
  const initial =
    query['provider'] && query['model']
      ? { provider: query['provider'], model: query['model'] }
      : undefined;

  return (
    <Layout>
      <div class="flex h-full flex-col overflow-y-auto">
        <div class="mx-auto w-full max-w-4xl space-y-6 px-6 pt-6 pb-10">
          <div class="flex items-center gap-2">
            <FlaskConical class="size-5 text-muted-foreground" />
            <div>
              <h1 class="text-xl font-semibold">Evaluations</h1>
              <p class="mt-0.5 text-sm text-muted-foreground">
                Check whether a model can run this app's agents, and in what role.
              </p>
            </div>
          </div>

          <CheckModelCard initial={initial} />

          {evaluationsError.value && (
            <p role="alert" class="text-sm text-destructive">
              {evaluationsError.value}
            </p>
          )}

          <section class="space-y-2">
            <h2 class="text-base font-semibold">Leaderboard</h2>
            {evaluationsLoaded.value && (
              <Leaderboard rows={leaderboard.value} onChanged={() => void refreshEvaluations()} />
            )}
          </section>

          <RecentReports reports={reports.value} />
        </div>
      </div>
    </Layout>
  );
}
