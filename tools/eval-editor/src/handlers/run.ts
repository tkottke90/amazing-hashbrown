import { isValidId, type Capability, type Eval } from '../domain/schemas.js';
import type { Store } from '../domain/store.js';
import type { RunManager, RunRecord, SpawnSpec } from '../integrations/run-process.js';
import { describeNothingToRun, toScenarios, trialsFor } from '../runner/adapter.js';
import { loadWorkspace } from './shared.js';

// The Run page's logic. Providers come from the runner script itself, so the page only ever offers
// names the harness can really resolve (names and default model; never keys or URLs).

export interface ProviderInfo {
  name: string;
  defaultModel: string;
  /** Every model the form may offer for this provider: configured first, then live. */
  models: string[];
}
export type ListProviders = () => Promise<ProviderInfo[]>;

export interface RunTarget {
  id: string;
  name: string;
  required: boolean;
  evals: number;
  scenarios: number;
}

export interface RunFormView {
  providers: ProviderInfo[];
  /** Set when the runner could not list providers; the form is disabled and says why. */
  providersError: string | null;
  targets: RunTarget[];
  unassigned: { evals: number; scenarios: number };
  total: { evals: number; scenarios: number };
  active: RunRecord | null;
  recent: RunRecord[];
}

function scenarioCount(evals: Eval[], capabilities: Capability[]): number {
  return evals.reduce((sum, ev) => sum + trialsFor(ev, capabilities), 0);
}

export async function runForm(
  store: Store,
  manager: RunManager,
  listProviders: ListProviders,
): Promise<RunFormView> {
  const ws = await loadWorkspace(store);
  let providers: ProviderInfo[] = [];
  let providersError: string | null = null;
  try {
    providers = await listProviders();
  } catch (error) {
    providersError = error instanceof Error ? error.message : String(error);
  }
  const known = new Set(ws.capabilities.map((c) => c.id));
  const unassigned = ws.evals.filter((e) => !e.capability || !known.has(e.capability));
  return {
    providers,
    providersError,
    targets: ws.capabilities.map((c) => {
      const own = ws.evals.filter((e) => e.capability === c.id);
      return {
        id: c.id,
        name: c.name,
        required: c.required,
        evals: own.length,
        scenarios: scenarioCount(own, ws.capabilities),
      };
    }),
    unassigned: { evals: unassigned.length, scenarios: scenarioCount(unassigned, ws.capabilities) },
    total: { evals: ws.evals.length, scenarios: scenarioCount(ws.evals, ws.capabilities) },
    active: manager.active(),
    recent: manager.recent(),
  };
}

export interface StartRunDeps {
  store: Store;
  manager: RunManager;
  listProviders: ListProviders;
  /** The runner command without run-specific flags, e.g. { command: 'npx', args: ['tsx', 'bin/eval-run.ts'] }. */
  runner: SpawnSpec;
  dataDir: string;
}

export type StartRunResult = { ok: true; runId: string } | { ok: false; error: string };

export async function startRun(
  deps: StartRunDeps,
  form: { provider: string; model?: string; capability: string },
): Promise<StartRunResult> {
  const active = deps.manager.active();
  if (active) return { ok: false, error: `Run ${active.runId} is still in progress.` };

  let providers: ProviderInfo[];
  try {
    providers = await deps.listProviders();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  // Only a listed name is passed on, so the form cannot smuggle arbitrary text into the command.
  const provider = providers.find((p) => p.name === form.provider);
  if (!provider) return { ok: false, error: `"${form.provider}" is not a configured provider.` };
  // An empty model means the provider's own default. Anything else must be one the provider offers.
  const model = form.model ?? '';
  if (model && !provider.models.includes(model))
    return { ok: false, error: `"${model}" is not a model of provider "${provider.name}".` };

  const ws = await loadWorkspace(deps.store);
  let evals = ws.evals;
  if (form.capability) {
    if (!isValidId(form.capability) || !ws.capabilities.some((c) => c.id === form.capability))
      return { ok: false, error: 'That capability does not exist.' };
    evals = evals.filter((e) => e.capability === form.capability);
  }
  if (evals.length === 0)
    return {
      ok: false,
      error: describeNothingToRun({
        dataDir: deps.dataDir,
        loadable: ws.evals.length,
        invalid: ws.invalid.map((i) => i.id),
        ...(form.capability ? { capability: form.capability } : {}),
      }),
    };
  for (const ev of evals) {
    const adapted = toScenarios(ev, trialsFor(ev, ws.capabilities));
    if (!adapted.ok) return { ok: false, error: adapted.message };
  }

  const runId = deps.manager.newRunId();
  const args = [
    ...deps.runner.args,
    '--provider',
    form.provider,
    ...(model ? ['--model', model] : []),
    '--data-dir',
    deps.dataDir,
    '--run-id',
    runId,
    ...(form.capability ? ['--capability', form.capability] : []),
  ];
  const started = deps.manager.start({
    runId,
    provider: form.provider,
    model: model || provider.defaultModel,
    spec: { command: deps.runner.command, args },
  });
  return started.ok
    ? { ok: true, runId }
    : { ok: false, error: `Run ${started.active.runId} is still in progress.` };
}
