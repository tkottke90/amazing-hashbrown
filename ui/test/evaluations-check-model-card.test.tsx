import { fireEvent, render, screen, waitFor } from '@testing-library/preact';

const mockRoute = jest.fn();
jest.mock('preact-iso', () => ({
  useLocation: () => ({ url: '/', path: '/', query: {}, route: mockRoute }),
}));
jest.mock('@/services/evaluations-api');

import { CheckModelCard } from '@/pages/evaluations/check-model-card';
import { favoriteModels, providers } from '@/hooks/use-providers';
import * as api from '@/services/evaluations-api';
import type { EstimateResponse } from '@/services/evaluations-types';
import { RequestError } from '@/utils/fetch.utils';

const mocked = api as jest.Mocked<typeof api>;

const estimate = (o: Partial<EstimateResponse> = {}): EstimateResponse => ({
  estimate: {
    candidate: { calls: 63, cost: { kind: 'free' } },
    judge: null,
    total: { kind: 'free' },
    totalCalls: 63,
    duration: { lowMs: 600_000, highMs: 900_000 },
    needsConfirmation: false,
  },
  scenarioCount: 21,
  judgeScoredCount: 0,
  evaluations: [{ evaluationId: 'a', name: 'A', capability: 'calls_tools', scenarios: 21 }],
  selfJudging: false,
  judge: null,
  judgeCheck: null,
  judgeCheckWarning: false,
  ...o,
});

beforeEach(() => {
  jest.clearAllMocks();
  favoriteModels.value = [{ provider: 'local', model: 'qwen3' }];
  global.fetch = jest.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
  providers.value = [
    {
      name: 'local',
      type: 'ollama',
      maxConcurrency: 1,
      models: [
        {
          id: 'qwen3',
          sampling: { temperature: 0.6, topP: null, topK: null, repeatPenalty: null, numCtx: 8192 },
        },
      ],
    },
  ];
  mocked.estimateBatch.mockResolvedValue(estimate());
});

// jsdom has no onpointerdown, so Radix's pointerdown-driven menu is opened with a raw event.
function firePointerDown(element: Element) {
  fireEvent(element, new MouseEvent('PointerDown', { bubbles: true, cancelable: true, button: 0 }));
}

// Picks through the same menu a user sees: the Favorites section is flat, so it
// needs no hover-driven submenu.
async function pickModel() {
  firePointerDown(screen.getByLabelText(/Model under test/));
  fireEvent.click(await screen.findByRole('menuitemcheckbox', { name: /local \/ qwen3/ }));
  await screen.findByTestId('estimate-line');
}

describe('CheckModelCard', () => {
  it('cannot start until a model is chosen', () => {
    render(<CheckModelCard />);
    expect(screen.getByRole('button', { name: 'Start check' })).toBeDisabled();
  });

  it('shows what the run will do and cost once a model is chosen', async () => {
    render(<CheckModelCard />);
    await pickModel();
    expect(screen.getByTestId('estimate-line')).toHaveTextContent(
      'Runs 1 evaluations and 21 scenarios (63 model calls), about 10 min to 15 min, $0.00 on a local model.',
    );
    expect(screen.getByRole('button', { name: 'Start check' })).toBeEnabled();
  });

  it("estimates with the model's own sampling and the server's default judge", async () => {
    render(<CheckModelCard />);
    await pickModel();
    const req = mocked.estimateBatch.mock.calls.at(-1)![0];
    expect(req.candidate).toMatchObject({
      provider: 'local',
      model: 'qwen3',
      temperature: 0.6,
      numCtx: 8192,
    });
    expect('judge' in req).toBe(false);
  });

  it('pre-selects the model it was linked with', async () => {
    render(<CheckModelCard initial={{ provider: 'local', model: 'qwen3' }} />);
    expect(await screen.findByTestId('estimate-line')).toBeInTheDocument();
  });

  it('starts a run and opens its page', async () => {
    mocked.startBatch.mockResolvedValue({ batchId: 'b9', runIds: ['r'] });
    render(<CheckModelCard />);
    await pickModel();
    fireEvent.click(screen.getByRole('button', { name: 'Start check' }));
    await waitFor(() => expect(mockRoute).toHaveBeenCalledWith('/evaluations/batches/b9'));
    expect(mocked.startBatch.mock.calls[0]![0].confirmed).toBeUndefined();
  });

  it('asks for confirmation when the server requires it, then starts with confirmed', async () => {
    mocked.estimateBatch.mockResolvedValue(
      estimate({
        estimate: {
          ...estimate().estimate,
          total: { kind: 'priced', lowUsd: 1, highUsd: 4.5 },
          needsConfirmation: true,
        },
      }),
    );
    mocked.startBatch
      .mockRejectedValueOnce(
        new RequestError('needs confirmation', 409, undefined, 'confirmation_required'),
      )
      .mockResolvedValueOnce({ batchId: 'b2', runIds: [] });
    render(<CheckModelCard />);
    await pickModel();
    fireEvent.click(screen.getByRole('button', { name: 'Start check' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('up to $4.50');
    expect(mockRoute).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Start anyway' }));
    await waitFor(() => expect(mockRoute).toHaveBeenCalledWith('/evaluations/batches/b2'));
    expect(mocked.startBatch.mock.calls[1]![0].confirmed).toBe(true);
  });

  it('can back out of the confirmation without starting', async () => {
    mocked.startBatch.mockRejectedValue(
      new RequestError('x', 409, undefined, 'confirmation_required'),
    );
    render(<CheckModelCard />);
    await pickModel();
    fireEvent.click(screen.getByRole('button', { name: 'Start check' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(mockRoute).not.toHaveBeenCalled();
  });

  it('says plainly when the catalog is empty', async () => {
    mocked.startBatch.mockRejectedValue(new RequestError('empty', 409, undefined, 'catalog_empty'));
    render(<CheckModelCard />);
    await pickModel();
    fireEvent.click(screen.getByRole('button', { name: 'Start check' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no evaluations yet');
  });

  it('warns when the model would judge itself and when there is no judge', async () => {
    mocked.estimateBatch.mockResolvedValue(
      estimate({ selfJudging: true, judge: { provider: 'local', model: 'qwen3' } }),
    );
    const { unmount } = render(<CheckModelCard />);
    await pickModel();
    expect(await screen.findByText(/Self-judging/)).toBeInTheDocument();
    unmount();

    mocked.estimateBatch.mockResolvedValue(estimate({ judge: null }));
    render(<CheckModelCard />);
    await pickModel();
    expect(await screen.findByText(/No judge\. Checks that need one/)).toBeInTheDocument();
  });

  it('runs a judge check and shows how many known answers it agreed on', async () => {
    mocked.estimateBatch.mockResolvedValue(estimate({ judge: { provider: 'c', model: 'j' } }));
    mocked.runJudgeCheck.mockResolvedValue({
      provider: 'c',
      model: 'j',
      agreed: 4,
      total: 6,
      warn: true,
      disagreed: [],
      checkedAt: 'x',
    });
    render(<CheckModelCard />);
    await pickModel();
    fireEvent.click(await screen.findByRole('button', { name: 'Check this judge' }));
    expect(await screen.findByText(/Agreed on 4 of 6 known answers/)).toBeInTheDocument();
    expect(mocked.runJudgeCheck).toHaveBeenCalledWith({ provider: 'c', model: 'j' }, true);
  });
});
