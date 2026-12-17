import { signal } from '@preact/signals';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/preact';

jest.mock('@/services/settings-api', () => ({
  SettingsValidationError: class extends Error {},
  fetchSettingsSection: jest.fn(),
  patchSettingsSection: jest.fn(),
}));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/use-providers', () => {
  return {
    providers: signal([
      { name: 'cloud', type: 'anthropic', maxConcurrency: 1, models: [{ id: 'judge-1' }] },
    ]),
    fetchProviders: jest.fn(),
  };
});

import { EvaluationsPanel } from '@/pages/settings/evaluations-panel';
import * as api from '@/services/settings-api';

const fetchSection = api.fetchSettingsSection as jest.Mock;
const patchSection = api.patchSettingsSection as jest.Mock;

const settings = {
  confirmationThresholdUsd: 1,
  defaultTrials: 3,
  hostedTimeoutMs: 120_000,
  localTimeoutMs: 300_000,
  defaultJudge: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  fetchSection.mockResolvedValue(settings);
  patchSection.mockImplementation(async (_slug: string, body: unknown) => body);
});

function edit(el: HTMLElement, value: string, event = 'input') {
  (el as HTMLInputElement).value = value;
  act(() => {
    el.dispatchEvent(new Event(event, { bubbles: true }));
  });
}

describe('EvaluationsPanel', () => {
  it('shows timeouts in seconds and no judge by default', async () => {
    render(<EvaluationsPanel />);
    expect(await screen.findByLabelText('Local model timeout (seconds)')).toHaveValue(300);
    expect(screen.getByLabelText('Hosted model timeout (seconds)')).toHaveValue(120);
    expect(screen.getByLabelText('Default judge')).toHaveValue('');
  });

  it('saves seconds back as milliseconds, with the chosen default judge', async () => {
    render(<EvaluationsPanel />);
    edit(await screen.findByLabelText('Local model timeout (seconds)'), '600');
    edit(screen.getByLabelText('Default judge'), 'cloud/judge-1', 'change');
    fireEvent.click(await screen.findByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(patchSection).toHaveBeenCalled());
    expect(patchSection.mock.calls[0]![0]).toBe('evaluations');
    expect(patchSection.mock.calls[0]![1]).toMatchObject({
      localTimeoutMs: 600_000,
      hostedTimeoutMs: 120_000,
      defaultJudge: { provider: 'cloud', model: 'judge-1' },
    });
  });

  it('clears the default judge with null, not by omitting it', async () => {
    fetchSection.mockResolvedValue({
      ...settings,
      defaultJudge: { provider: 'cloud', model: 'judge-1' },
    });
    render(<EvaluationsPanel />);
    edit(await screen.findByLabelText('Default judge'), '', 'change');
    fireEvent.click(await screen.findByRole('button', { name: /Save changes/ }));
    await waitFor(() => expect(patchSection).toHaveBeenCalled());
    expect(patchSection.mock.calls[0]![1].defaultJudge).toBeNull();
  });
});
