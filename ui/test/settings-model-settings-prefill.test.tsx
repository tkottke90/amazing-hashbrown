import { signal } from '@preact/signals';
import { fireEvent, render, screen, waitFor } from '@testing-library/preact';
import {
  applySuggestion,
  hasSampling,
  readSuggestion,
  suggestionLink,
} from '@/pages/settings/model-settings-prefill';

describe('model settings prefill', () => {
  it('links only the sampling values that were actually sent', () => {
    const url = new URL(
      suggestionLink('local', 'qwen3', { temperature: 0, topP: null, numCtx: 8192 }),
      'http://x',
    );
    expect(url.pathname).toBe('/settings');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      section: 'model-settings',
      provider: 'local',
      model: 'qwen3',
      temperature: '0',
      numCtx: '8192',
    });
  });

  it('keeps a temperature of 0 as a real value, not as unset', () => {
    expect(hasSampling({ temperature: 0 })).toBe(true);
    expect(hasSampling({ temperature: null, topP: null })).toBe(false);
  });

  it('reads nothing when there is no model or no usable value', () => {
    expect(readSuggestion({})).toBeNull();
    expect(readSuggestion({ provider: 'p', model: 'm' })).toBeNull();
    expect(readSuggestion({ provider: 'p', model: 'm', temperature: 'abc' })).toBeNull();
    expect(readSuggestion({ provider: 'p', model: 'm', temperature: '0.5' })).toEqual({
      provider: 'p',
      model: 'm',
      values: { temperature: 0.5 },
    });
  });

  it("updates the model's own row and keeps its other fields", () => {
    const rows = [
      { provider: 'p', providerType: 'ollama', modelId: 'm', inputPricePerM: 2, temperature: 1 },
    ];
    const next = applySuggestion(
      rows,
      { p: 'ollama' },
      { provider: 'p', model: 'm', values: { temperature: 0 } },
    );
    expect(next).toEqual([{ ...rows[0], temperature: 0 }]);
  });

  it('adds a row for a model with none, and refuses an unknown provider', () => {
    const s = { provider: 'p', model: 'new', values: { topP: 0.9 } };
    expect(applySuggestion([], { p: 'ollama' }, s)).toEqual([
      { provider: 'p', providerType: 'ollama', modelId: 'new', topP: 0.9 },
    ]);
    expect(applySuggestion([], {}, s)).toBeNull();
  });
});

// The panel offers the suggestion but never saves it.
jest.mock('preact-iso', () => ({
  useLocation: () => ({
    query: { provider: 'local', model: 'llama3', temperature: '0' },
    route: jest.fn(),
  }),
}));
jest.mock('@/services/settings-api', () => ({
  SettingsValidationError: class extends Error {},
  fetchSettingsSection: jest.fn(),
  patchSettingsSection: jest.fn(),
}));
jest.mock('@/lib/toast', () => ({ showToast: jest.fn() }));
jest.mock('@/hooks/use-providers', () => {
  return {
    providers: signal([{ name: 'local', type: 'ollama', models: [{ id: 'llama3' }] }]),
    fetchProviders: jest.fn().mockResolvedValue(undefined),
  };
});

import { ModelSettingsPanel } from '@/pages/settings/model-settings-panel';
import * as api from '@/services/settings-api';

describe('ModelSettingsPanel with an evaluation suggestion', () => {
  it("applies the suggestion to the form only, so Save is still the user's call", async () => {
    (api.fetchSettingsSection as jest.Mock).mockResolvedValue({ models: [], legacyCosts: [] });
    render(<ModelSettingsPanel />);
    expect(await screen.findByTestId('sampling-suggestion')).toHaveTextContent('temperature 0');
    expect(screen.queryByText('Unsaved changes')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Apply to the form' }));
    await waitFor(() => expect(screen.getByText('Unsaved changes')).toBeInTheDocument());
    expect(api.patchSettingsSection).not.toHaveBeenCalled();
    expect(screen.queryByTestId('sampling-suggestion')).not.toBeInTheDocument();
  });
});
