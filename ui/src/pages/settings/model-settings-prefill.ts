import type { ModelSettingsRow } from './model-entry-modal';

// "Use these settings in Providers" (spec 8): the Report links to Model Settings
// with the sampling values it ran with. They are only offered as a suggestion;
// nothing is written until the user applies them and presses Save.
const SAMPLING_KEYS = ['temperature', 'topP', 'topK', 'repeatPenalty', 'numCtx'] as const;
export type SamplingKey = (typeof SAMPLING_KEYS)[number];

export interface SamplingSuggestion {
  provider: string;
  model: string;
  values: Partial<Record<SamplingKey, number>>;
}

export function suggestionLink(
  provider: string,
  model: string,
  sampling: Partial<Record<SamplingKey, number | null>>,
): string {
  const params = new URLSearchParams({ section: 'model-settings', provider, model });
  for (const key of SAMPLING_KEYS) {
    const v = sampling[key];
    if (v !== null && v !== undefined) params.set(key, String(v));
  }
  return `/settings?${params.toString()}`;
}

export function readSuggestion(
  query: Record<string, string | undefined>,
): SamplingSuggestion | null {
  const { provider, model } = query;
  if (!provider || !model) return null;
  const values: SamplingSuggestion['values'] = {};
  for (const key of SAMPLING_KEYS) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    const n = Number(raw);
    if (Number.isFinite(n)) values[key] = n;
  }
  return Object.keys(values).length > 0 ? { provider, model, values } : null;
}

/**
 * The rows with the suggestion applied: the model's own row if it has one, else a
 * new row. Null when the provider is unknown, since a row needs its provider type.
 */
export function applySuggestion(
  rows: ModelSettingsRow[],
  providerTypes: Record<string, string>,
  s: SamplingSuggestion,
): ModelSettingsRow[] | null {
  const index = rows.findIndex((r) => r.provider === s.provider && r.modelId === s.model);
  if (index >= 0) return rows.map((r, i) => (i === index ? { ...r, ...s.values } : r));
  const providerType = providerTypes[s.provider];
  if (!providerType) return null;
  return [...rows, { provider: s.provider, providerType, modelId: s.model, ...s.values }];
}

/** Does the Candidate carry any sampling value worth suggesting? */
export const hasSampling = (sampling: Partial<Record<SamplingKey, number | null>>): boolean =>
  SAMPLING_KEYS.some((k) => sampling[k] !== null && sampling[k] !== undefined);
