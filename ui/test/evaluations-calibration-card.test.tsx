import { fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('@/services/evaluations-api');

import { CalibrationCard } from '@/pages/evaluations/calibration-card';
import * as api from '@/services/evaluations-api';
import type { CalibrationStatus } from '@/services/evaluations-types';

const mocked = api as jest.Mocked<typeof api>;

const idle: CalibrationStatus = {
  calibration: null,
  running: null,
  busyWithOther: false,
  failed: null,
};
const stored: CalibrationStatus = {
  ...idle,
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
};

const view = () => render(<CalibrationCard provider="lemonade" model="qwen" />);

beforeEach(() => jest.resetAllMocks());

describe('CalibrationCard', () => {
  it('offers to calibrate a model that has no calibration, and starts it', async () => {
    mocked.getCalibration.mockResolvedValue(idle);
    mocked.startCalibration.mockResolvedValue({ started: true });
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Calibrate timeout' }));
    await waitFor(() => expect(mocked.startCalibration).toHaveBeenCalledWith('lemonade', 'qwen'));
  });

  it('shows the stored limit with the three timings, and can clear it', async () => {
    mocked.getCalibration.mockResolvedValue(stored);
    mocked.deleteCalibration.mockResolvedValue({ deleted: true });
    view();
    expect(await screen.findByText(/3:30 min/)).toBeInTheDocument();
    expect(
      screen.getByText(/tiny 2 s, normal 41 s, large \(31k tokens\) 2:10 min/),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(mocked.deleteCalibration).toHaveBeenCalledWith('lemonade', 'qwen'));
  });

  it('shows which step is running with a way to stop it', async () => {
    mocked.getCalibration.mockResolvedValue({
      ...idle,
      running: { step: 'normal', stepStartedAt: new Date().toISOString() },
    });
    mocked.stopCalibration.mockResolvedValue({ stopped: true });
    view();
    expect(await screen.findByRole('status')).toHaveTextContent('Step 2 of 3: normal response');
    expect(screen.queryByRole('button', { name: 'Calibrate timeout' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(mocked.stopCalibration).toHaveBeenCalled());
  });

  it('names the step a failed calibration stopped at', async () => {
    mocked.getCalibration.mockResolvedValue({
      ...idle,
      failed: { step: 'large', error: 'context length exceeded' },
    });
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent('Step 3 of 3');
    expect(screen.getByRole('alert')).toHaveTextContent('context length exceeded');
  });

  it('disables Calibrate while another model is being calibrated', async () => {
    mocked.getCalibration.mockResolvedValue({ ...idle, busyWithOther: true });
    view();
    expect(await screen.findByRole('button', { name: 'Calibrate timeout' })).toBeDisabled();
  });

  it('shows an error when starting fails', async () => {
    mocked.getCalibration.mockResolvedValue(idle);
    mocked.startCalibration.mockRejectedValue(new Error('A calibration is already running'));
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Calibrate timeout' }));
    expect(await screen.findByText('A calibration is already running')).toBeInTheDocument();
  });
});
