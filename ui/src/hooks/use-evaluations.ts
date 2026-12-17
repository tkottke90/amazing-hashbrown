import { signal } from '@preact/signals';
import { getLeaderboard, listReports } from '@/services/evaluations-api';
import type { LeaderboardRow, Report } from '@/services/evaluations-types';

// The Leaderboard and the list of Reports, shared by the landing page and
// anything that needs to refresh them after a delete.
export const leaderboard = signal<LeaderboardRow[]>([]);
export const reports = signal<Report[]>([]);
export const evaluationsLoaded = signal(false);
export const evaluationsError = signal<string | null>(null);

export async function refreshEvaluations(): Promise<void> {
  try {
    const [rows, all] = await Promise.all([getLeaderboard(), listReports()]);
    leaderboard.value = rows;
    reports.value = all;
    evaluationsError.value = null;
  } catch (err) {
    evaluationsError.value = err instanceof Error ? err.message : 'Could not load evaluations';
  } finally {
    evaluationsLoaded.value = true;
  }
}
