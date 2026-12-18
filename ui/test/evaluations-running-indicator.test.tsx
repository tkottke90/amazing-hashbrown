import { render, screen } from '@testing-library/preact';

jest.mock('@/services/evaluations-api');
jest.mock('@/components/layout', () => ({
  Layout: ({ children }: { children: unknown }) => <>{children}</>,
}));

import * as api from '@/services/evaluations-api';
import { ThreadSidebar } from '@/components/thread-sidebar';
import { EvaluationsView } from '@/pages/evaluations';
import { activeBatch } from '@/hooks/use-active-evaluation';
import { batch } from './fixtures/evaluations';

const mocked = api as jest.Mocked<typeof api>;

beforeEach(() => {
  jest.clearAllMocks();
  activeBatch.value = null;
  mocked.getLeaderboard.mockResolvedValue([]);
  mocked.listReports.mockResolvedValue([]);
});

describe('running indicator', () => {
  it('pulses a dot on the sidebar Evaluations link while a run is going [unit]', async () => {
    mocked.getActiveBatch.mockResolvedValue({ batch: batch() });
    render(<ThreadSidebar />);
    expect(await screen.findByLabelText('An evaluation is running')).toBeInTheDocument();
  });

  it('shows no dot when nothing is running [unit]', async () => {
    mocked.getActiveBatch.mockResolvedValue({ batch: null });
    render(<ThreadSidebar />);
    await screen.findByRole('link', { name: 'Evaluations' });
    expect(screen.queryByLabelText('An evaluation is running')).not.toBeInTheDocument();
  });

  it('shows how long the running check has been going in the banner [unit]', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-17T10:05:00Z') });
    try {
      mocked.getActiveBatch.mockResolvedValue({
        batch: batch({ runningAt: '2026-12-17T10:01:00Z' }),
      });
      render(<EvaluationsView />);
      expect(await screen.findByTestId('banner-time')).toHaveTextContent('running 4 min 0 s');
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows a Run in progress banner on the Evaluations page that links to the run [unit]', async () => {
    mocked.getActiveBatch.mockResolvedValue({
      batch: batch({
        current: {
          runId: 'r1',
          evaluationName: 'Calls tools (core)',
          scenarioId: 'tc-003',
          trialNumber: 1,
          startedAt: '2026-12-17T10:00:00Z',
          timeoutMs: 300000,
        },
      }),
    });
    render(<EvaluationsView />);
    const banner = await screen.findByRole('link', { name: /Run in progress/ });
    expect(banner).toHaveAttribute('href', '/evaluations/batches/b1');
    expect(banner).toHaveTextContent('Calls tools (core), tc-003');
  });
});
