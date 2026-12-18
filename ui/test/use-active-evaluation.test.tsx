import { act, render, screen } from '@testing-library/preact';

jest.mock('@/services/evaluations-api');

import * as api from '@/services/evaluations-api';
import { activeBatch, useActiveEvaluation } from '@/hooks/use-active-evaluation';
import { batch } from './fixtures/evaluations';

const mocked = api as jest.Mocked<typeof api>;

function Probe() {
  const active = useActiveEvaluation();
  return <p>{active.value ? `running ${active.value.batchId}` : 'idle'}</p>;
}

describe('useActiveEvaluation', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    activeBatch.value = null;
    mocked.getActiveBatch.mockReset();
  });
  afterEach(() => jest.useRealTimers());

  it('shows the running Batch and clears it when the server reports none', async () => {
    mocked.getActiveBatch.mockResolvedValue({ batch: batch() });
    render(<Probe />);
    expect(await screen.findByText('running b1')).toBeInTheDocument();

    mocked.getActiveBatch.mockResolvedValue({ batch: null });
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(await screen.findByText('idle')).toBeInTheDocument();
  });

  it('keeps the last known state when a poll fails [no flicker]', async () => {
    mocked.getActiveBatch.mockResolvedValueOnce({ batch: batch() });
    render(<Probe />);
    expect(await screen.findByText('running b1')).toBeInTheDocument();

    mocked.getActiveBatch.mockRejectedValue(new Error('offline'));
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(screen.getByText('running b1')).toBeInTheDocument();
  });

  it('stops polling when the last component using it goes away', async () => {
    mocked.getActiveBatch.mockResolvedValue({ batch: null });
    const { unmount } = render(<Probe />);
    await act(async () => undefined);
    unmount();
    mocked.getActiveBatch.mockClear();
    jest.advanceTimersByTime(20000);
    expect(mocked.getActiveBatch).not.toHaveBeenCalled();
  });
});
