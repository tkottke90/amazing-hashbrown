import { fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('@/services/evaluations-api');

import { CalibrationModal } from '@/pages/evaluations/calibration-modal';
import * as api from '@/services/evaluations-api';

const mocked = api as jest.Mocked<typeof api>;

const stored = {
  calibration: {
    provider: 'lemonade',
    model: 'qwen',
    tinyMs: 2000,
    normalMs: 41_000,
    largeMs: 130_000,
    largeTokens: 31_000,
    largeTokensEstimated: false,
    coldLoadMs: 120_000,
    timeoutMs: 210_000,
    measuredAt: new Date().toISOString(),
  },
  running: null,
  busyWithOther: false,
  failed: null,
};

describe('CalibrationModal', () => {
  beforeEach(() => jest.resetAllMocks());

  it('loads nothing until it is opened, then shows the stored calibration [unit]', async () => {
    mocked.getCalibration.mockResolvedValue(stored);
    render(
      <CalibrationModal
        provider="lemonade"
        model="qwen"
        trigger={<button type="button">Timeout</button>}
      />,
    );
    expect(mocked.getCalibration).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Timeout' }));
    expect(await screen.findByText(/3:30 min/)).toBeInTheDocument();
    expect(screen.getByText(/tiny 2 s, normal 41 s/)).toBeInTheDocument();
  });

  it('lets the user calibrate again from the dialog [unit]', async () => {
    mocked.getCalibration.mockResolvedValue(stored);
    mocked.startCalibration.mockResolvedValue({ started: true });
    render(
      <CalibrationModal
        provider="lemonade"
        model="qwen"
        trigger={<button type="button">Timeout</button>}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Timeout' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Calibrate again' }));
    await waitFor(() => expect(mocked.startCalibration).toHaveBeenCalledWith('lemonade', 'qwen'));
  });
});
