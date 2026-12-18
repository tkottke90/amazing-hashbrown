import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';

const mockRoute = jest.fn();
let mockQuery: Record<string, string> = {};
jest.mock('preact-iso', () => ({
  useLocation: () => ({ url: '/', path: '/', query: mockQuery, route: mockRoute }),
}));
jest.mock('@/components/layout', () => ({
  Layout: ({ children }: { children: unknown }) => <>{children}</>,
}));
jest.mock('@/services/evaluations-api');

import { Leaderboard } from '@/pages/evaluations/leaderboard';
import { RecentReports } from '@/pages/evaluations/recent-reports';
import { EvaluationReportView } from '@/pages/evaluations/report';
import { EvaluationCompareView } from '@/pages/evaluations/compare';
import { EvaluationBatchView } from '@/pages/evaluations/batch';
import * as api from '@/services/evaluations-api';
import type { Comparison, ReportDetail } from '@/services/evaluations-types';
import { assessments, batch, report } from './fixtures/evaluations';

const mocked = api as jest.Mocked<typeof api>;

beforeEach(() => {
  jest.clearAllMocks();
  mockQuery = {};
});

describe('Leaderboard', () => {
  it('says nothing has been checked when empty', () => {
    render(<Leaderboard rows={[]} onChanged={() => {}} />);
    expect(screen.getByText(/Nothing has been checked yet/)).toBeInTheDocument();
  });

  it('shows a row per Candidate with its Recommendation and capability verdicts', () => {
    render(
      <Leaderboard
        rows={[
          {
            candidateKey: 'ck',
            candidate: report().candidate,
            state: 'complete',
            report: report(),
            olderCatalog: false,
          },
        ]}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText('qwen3')).toBeInTheDocument();
    expect(screen.getByText('Sub-agent')).toBeInTheDocument();
    expect(screen.getAllByText('Works well')).toHaveLength(2);
    expect(screen.getByText('72 / 100')).toBeInTheDocument();
  });

  it('tags incomplete and older-catalog rows', () => {
    render(
      <Leaderboard
        rows={[
          {
            candidateKey: 'ck',
            candidate: report().candidate,
            state: 'incomplete',
            report: report({ recommendation: null, fitScore: null, complete: false }),
            olderCatalog: true,
          },
        ]}
        onChanged={() => {}}
      />,
    );
    expect(screen.getByText('Incomplete')).toBeInTheDocument();
    expect(screen.getByText('older catalog')).toBeInTheDocument();
    expect(screen.getByText('No recommendation yet')).toBeInTheDocument();
  });

  it('asks before deleting a Candidate, then deletes and refreshes', async () => {
    mocked.deleteCandidate.mockResolvedValue({ deleted: 4 });
    const onChanged = jest.fn();
    render(
      <Leaderboard
        rows={[
          {
            candidateKey: 'ck',
            candidate: report().candidate,
            state: 'complete',
            report: report(),
            olderCatalog: false,
          },
        ]}
        onChanged={onChanged}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete qwen3' }));
    expect(mocked.deleteCandidate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(mocked.deleteCandidate).toHaveBeenCalledWith('ck');
  });

  it('shows the reason when a delete is refused', async () => {
    mocked.deleteCandidate.mockRejectedValue(new Error('has a Run in progress; stop it first'));
    render(
      <Leaderboard
        rows={[
          {
            candidateKey: 'ck',
            candidate: report().candidate,
            state: 'complete',
            report: report(),
            olderCatalog: false,
          },
        ]}
        onChanged={() => {}}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Delete qwen3' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Run in progress');
  });
});

describe('RecentReports', () => {
  const two = [report({ setupKey: 'a' }), report({ setupKey: 'b', partialReasons: ['stopped'] })];

  it('tags partial reports', () => {
    render(<RecentReports reports={two} />);
    expect(screen.getByText('Partial · Stopped')).toBeInTheDocument();
  });

  it('shows how long a report took, as a minimum when some time is unknown', () => {
    render(
      <RecentReports
        reports={[
          report({ setupKey: 'a', durationMs: 42 * 60_000 }),
          report({ setupKey: 'b', durationMs: 90_000, durationIncomplete: true }),
          report({ setupKey: 'c' }),
        ]}
      />,
    );
    const times = screen.getAllByTestId('report-time').map((e) => e.textContent);
    expect(times).toEqual(['42 min of run time', 'At least 1 min 30 s of run time']);
  });

  it('compares only once exactly two are selected', () => {
    render(<RecentReports reports={two} />);
    const compare = screen.getByRole('button', { name: 'Compare selected' });
    expect(compare).toBeDisabled();
    const boxes = screen.getAllByRole('checkbox');
    fireEvent.click(boxes[0]!);
    expect(compare).toBeDisabled();
    fireEvent.click(boxes[1]!);
    expect(compare).toBeEnabled();
    fireEvent.click(compare);
    expect(mockRoute).toHaveBeenCalledWith('/evaluations/compare?a=a&b=b');
  });
});

const detail = (o: Partial<ReportDetail> = {}): ReportDetail => ({
  report: report({
    evaluations: [
      {
        evaluationId: 'ev-tools',
        capability: 'calls_tools',
        passRate: 0.5,
        passed: 1,
        failed: 1,
        errored: 0,
        unscored: 0,
        complete: true,
      },
    ],
  }),
  headline: 'Recommended as a sub-agent for focused tasks.',
  levers: [
    {
      capability: 'writes_well',
      failure: 'other',
      sentence: 'Writes and summarizes well fails every time.',
    },
  ],
  scenarios: [
    {
      evaluationId: 'ev-tools',
      scenarioId: 'pc-001',
      trials: [
        { trialNumber: 1, result: 'passed' },
        { trialNumber: 2, result: 'failed' },
      ],
    },
  ],
  regression: null,
  judgeCheck: null,
  skillChanged: null,
  ...o,
});

describe('EvaluationReportView', () => {
  it('shows the headline, the recommendation and each capability', async () => {
    mocked.getReport.mockResolvedValue(detail());
    render(<EvaluationReportView setupKey="sk-1" />);
    expect(await screen.findByTestId('headline')).toHaveTextContent('sub-agent for focused tasks');
    expect(screen.getAllByText('Sub-agent').length).toBeGreaterThan(0);
    expect(screen.getByTestId('capability-writes_well')).toHaveTextContent("Doesn't work");
    expect(screen.getByTestId('capability-writes_well')).toHaveTextContent('fails every time');
  });

  it('explains why a capability is not assessed', async () => {
    mocked.getReport.mockResolvedValue(
      detail({
        report: report({
          capabilities: assessments({
            writes_well: {
              verdict: 'not_assessed',
              passRate: null,
              errored: 0,
              trials: 0,
              notAssessedReason: 'unscored',
            },
          }),
          recommendation: null,
        }),
      }),
    );
    render(<EvaluationReportView setupKey="sk-1" />);
    expect(await screen.findByTestId('capability-writes_well')).toHaveTextContent(
      'Some checks needed a Judge',
    );
  });

  it('opens a try to show what the model said and how it was judged', async () => {
    mocked.getReport.mockResolvedValue(detail());
    mocked.getTrialDetails.mockResolvedValue([
      {
        evaluationId: 'ev-tools',
        scenarioId: 'pc-001',
        trialNumber: 2,
        result: 'failed',
        details: {
          response: 'I would search for it',
          checks: [{ label: 'Calls wiki_search', passed: false, reason: 'no call' }],
        },
      },
    ]);
    render(<EvaluationReportView setupKey="sk-1" />);
    await screen.findByTestId('headline');
    fireEvent.click(screen.getByLabelText('Try 2: failed'));
    const panel = await screen.findByTestId('trial-panel');
    expect(panel).toHaveTextContent('I would search for it');
    expect(panel).toHaveTextContent('Calls wiki_search');
    expect(panel).toHaveTextContent('no call');
    expect(mocked.getTrialDetails).toHaveBeenCalledWith('sk-1', 'pc-001');
  });

  it('shows the regression callout and the skill-changed notice', async () => {
    mocked.getReport.mockResolvedValue(
      detail({
        skillChanged: true,
        regression: {
          previous: report({ setupKey: 'old' }),
          findings: [
            {
              capability: 'calls_tools',
              from: { verdict: 'works_well', passRate: 0.95, errored: 0, trials: 1 },
              to: { verdict: 'unreliable', passRate: 0.6, errored: 0, trials: 1 },
              reasons: ['verdict_dropped'],
            },
          ],
          setupChanges: [{ field: 'model', a: 'x', b: 'y' }],
        },
      }),
    );
    render(<EvaluationReportView setupKey="sk-1" />);
    expect(await screen.findByTestId('regression')).toHaveTextContent('95% → 60%');
    expect(screen.getByText('The skill changed since this run.')).toBeInTheDocument();
  });

  it('flags a self-judged report', async () => {
    mocked.getReport.mockResolvedValue(
      detail({ report: report({ judge: { provider: 'local', model: 'qwen3' } }) }),
    );
    render(<EvaluationReportView setupKey="sk-1" />);
    expect(await screen.findByText(/Self-judged/)).toBeInTheDocument();
  });

  it('asks before deleting, then returns to the landing page', async () => {
    mocked.getReport.mockResolvedValue(detail());
    mocked.deleteReport.mockResolvedValue({ deleted: 4 });
    render(<EvaluationReportView setupKey="sk-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete report' }));
    expect(mocked.deleteReport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mockRoute).toHaveBeenCalledWith('/evaluations'));
    expect(mocked.deleteReport).toHaveBeenCalledWith('sk-1');
  });

  it('downloads the report as YAML under the name the server gave, with a privacy note', async () => {
    mocked.getReport.mockResolvedValue(detail());
    mocked.exportReportYaml.mockResolvedValue({
      filename: 'evaluation-qwen3.yaml',
      yaml: 'a: 1\n',
    });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    URL.createObjectURL = jest.fn(() => 'blob:x');
    URL.revokeObjectURL = jest.fn();
    render(<EvaluationReportView setupKey="sk-1" />);
    expect(await screen.findByText(/Includes the model's responses/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Export YAML' }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(mocked.exportReportYaml).toHaveBeenCalledWith('sk-1');
    click.mockRestore();
  });

  it('shows why an export failed and downloads nothing', async () => {
    mocked.getReport.mockResolvedValue(detail());
    mocked.exportReportYaml.mockRejectedValue(new Error('Report "sk-1" was not found'));
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    render(<EvaluationReportView setupKey="sk-1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Export YAML' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('was not found');
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('shows the error when the report cannot be loaded', async () => {
    mocked.getReport.mockRejectedValue(new Error('Report "x" was not found'));
    render(<EvaluationReportView setupKey="x" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('was not found');
  });
});

describe('EvaluationCompareView', () => {
  const comparison = (o: Partial<Comparison> = {}): Comparison => ({
    recommendation: { a: 'sub_agent', b: 'full_agent' },
    fitScore: { a: 60, b: 85, delta: 25 },
    capabilities: [
      {
        capability: 'calls_tools',
        a: { verdict: 'unreliable', passRate: 0.6, errored: 0, trials: 1 },
        b: { verdict: 'works_well', passRate: 0.95, errored: 0, trials: 1 },
        passRateDeltaPoints: 35,
        verdictChanged: true,
      },
    ],
    setupDifferences: [{ field: 'model', a: 'x', b: 'y' }],
    directlyComparable: true,
    ...o,
  });

  it('shows both recommendations, the deltas and the setup differences', async () => {
    mockQuery = { a: 'a', b: 'b' };
    mocked.compareReports.mockResolvedValue(comparison());
    render(<EvaluationCompareView />);
    expect(await screen.findByTestId('compare-table')).toHaveTextContent('+35 points');
    expect(screen.getByText('Full agent')).toBeInTheDocument();
    expect(screen.getByText('Model')).toBeInTheDocument();
    expect(screen.queryByText(/Not directly comparable/)).not.toBeInTheDocument();
    expect(mocked.compareReports).toHaveBeenCalledWith('a', 'b');
  });

  it('still opens when the reports are not directly comparable, with a warning', async () => {
    mockQuery = { a: 'a', b: 'b' };
    mocked.compareReports.mockResolvedValue(comparison({ directlyComparable: false }));
    render(<EvaluationCompareView />);
    expect(await screen.findByText(/Not directly comparable/)).toBeInTheDocument();
  });

  it('asks for two reports when one is missing', () => {
    mockQuery = { a: 'a' };
    render(<EvaluationCompareView />);
    expect(screen.getByRole('alert')).toHaveTextContent('Pick two reports');
    expect(mocked.compareReports).not.toHaveBeenCalled();
  });
});

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  static CLOSED = 2;
  readyState = 1;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

describe('EvaluationBatchView', () => {
  beforeEach(() => {
    FakeEventSource.instances = [];
    mocked.batchEventsUrl.mockImplementation(
      (id: string) => `/api/v1/evaluation-batches/${id}/events`,
    );
    (global as unknown as { EventSource: unknown }).EventSource = FakeEventSource;
  });

  it('follows the stream: snapshot, progress, then finished with a link to the report', async () => {
    render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    expect(es.url).toBe('/api/v1/evaluation-batches/b1/events');
    expect(screen.getByText('Loading…')).toBeInTheDocument();

    es.emit({ type: 'snapshot', ...batch() });
    expect(
      await screen.findByText(/You can leave this page; the run continues/),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeInTheDocument();

    es.emit({
      type: 'run_started',
      batchId: 'b1',
      runId: 'r1',
      evaluationId: 'ev-a',
      position: 0,
      total: 2,
    });
    es.emit({
      type: 'trial_finished',
      batchId: 'b1',
      runId: 'r1',
      scenarioId: 's',
      trialNumber: 1,
      result: 'passed',
    });
    expect(await screen.findByText(/1 passed · 0 failed/)).toBeInTheDocument();

    es.emit({ type: 'batch_finished', batchId: 'b1', stopReason: null });
    expect(await screen.findByText('The run finished.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the report' })).toHaveAttribute(
      'href',
      '/evaluations/reports/sk-1',
    );
    expect(es.closed).toBe(true);
  });

  it('names each Run by its Evaluation and shows the call in flight with its elapsed time', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-17T10:02:05Z') });
    try {
      render(<EvaluationBatchView id="b1" />);
      const es = FakeEventSource.instances[0]!;
      es.emit({ type: 'snapshot', ...batch() });
      act(() => {
        es.emit({
          type: 'trial_started',
          batchId: 'b1',
          runId: 'r1',
          scenarioId: 'tc-003',
          trialNumber: 2,
          startedAt: '2026-12-17T10:00:00Z',
          timeoutMs: 300000,
        });
      });
      expect(await screen.findByText('Now running')).toBeInTheDocument();
      expect(screen.getByText(/tc-003/)).toBeInTheDocument();
      expect(screen.getByText(/Try 2 · waiting 2:05 · gives up after 5 min/)).toBeInTheDocument();
      expect(screen.getByText('Writes well')).toBeInTheDocument();
      act(() => {
        jest.advanceTimersByTime(3000);
      });
      expect(screen.getByText(/waiting 2:08/)).toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  it('says the check is waiting while queued, then counts up from when it began [unit]', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-17T10:05:00Z') });
    try {
      render(<EvaluationBatchView id="b1" />);
      const es = FakeEventSource.instances[0]!;
      es.emit({ type: 'snapshot', ...batch() });
      expect(await screen.findByTestId('batch-time')).toHaveTextContent(
        'Waiting for another run to finish',
      );
      act(() => {
        es.emit({ type: 'batch_started', batchId: 'b1', startedAt: '2026-12-17T10:01:00Z' });
      });
      expect(screen.getByTestId('batch-time')).toHaveTextContent('Running for 4 min 0 s');
      act(() => {
        jest.advanceTimersByTime(5000);
      });
      expect(screen.getByTestId('batch-time')).toHaveTextContent('Running for 4 min 5 s');
    } finally {
      jest.useRealTimers();
    }
  });

  it('shows how long the finished check and each evaluation took [unit]', async () => {
    render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    es.emit({ type: 'snapshot', ...batch() });
    act(() => {
      es.emit({ type: 'batch_started', batchId: 'b1', startedAt: '2026-12-17T10:00:00Z' });
      es.emit({
        type: 'run_started',
        batchId: 'b1',
        runId: 'r1',
        evaluationId: 'ev-a',
        position: 0,
        total: 2,
        startedAt: '2026-12-17T10:00:00Z',
      });
      es.emit({
        type: 'run_finished',
        batchId: 'b1',
        runId: 'r1',
        status: 'complete',
        endedAt: '2026-12-17T10:03:10Z',
      });
      es.emit({
        type: 'batch_finished',
        batchId: 'b1',
        stopReason: null,
        endedAt: '2026-12-17T10:42:00Z',
      });
    });
    expect(await screen.findByTestId('batch-time')).toHaveTextContent('Took 42 min');
    expect(screen.getByTestId('run-time')).toHaveTextContent('Took 3 min 10 s');
  });

  it('says a stopped check ran for a while, and an interrupted one has no time [unit]', async () => {
    const view = render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    es.emit({
      type: 'snapshot',
      ...batch({
        finished: true,
        stopReason: 'user',
        runningAt: '2026-12-17T10:00:00Z',
        durationMs: 95_000,
      }),
    });
    expect(await screen.findByTestId('batch-time')).toHaveTextContent('Ran for 1 min 35 s');
    view.unmount();
    FakeEventSource.instances = [];
    render(<EvaluationBatchView id="b2" />);
    FakeEventSource.instances[0]!.emit({
      type: 'snapshot',
      ...batch({ finished: true, stopReason: 'interrupted', runningAt: '2026-12-17T10:00:00Z' }),
    });
    expect(await screen.findByTestId('batch-time')).toHaveTextContent('Duration unknown');
  });

  it('says a model is warming up before the first try starts', async () => {
    render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    es.emit({ type: 'snapshot', ...batch() });
    act(() => {
      es.emit({ type: 'warming_up', batchId: 'b1', model: 'qwen' });
    });
    expect(await screen.findByText('Warming up qwen')).toBeInTheDocument();
  });

  it('closes the stream when it opens on an already-finished batch', async () => {
    render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    es.emit({ type: 'snapshot', ...batch({ finished: true, stopReason: 'interrupted' }) });
    expect(await screen.findByRole('status')).toHaveTextContent('restarted');
    expect(es.closed).toBe(true);
  });

  it('stops the run when asked', async () => {
    mocked.stopBatch.mockResolvedValue({ stopped: true });
    render(<EvaluationBatchView id="b1" />);
    FakeEventSource.instances[0]!.emit({ type: 'snapshot', ...batch() });
    fireEvent.click(await screen.findByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(mocked.stopBatch).toHaveBeenCalledWith('b1'));
  });

  it('closes the stream when the page goes away', () => {
    const { unmount } = render(<EvaluationBatchView id="b1" />);
    const es = FakeEventSource.instances[0]!;
    unmount();
    expect(es.closed).toBe(true);
  });
});
