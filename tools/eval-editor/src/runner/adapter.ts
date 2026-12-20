import type { ArgCheck, Capability, Eval } from '../domain/schemas.js';

// Turns an eval from the tool's format into the scenario objects lib/evaluations' executeScenario
// runs. Structural types only: the tool never imports lib/evaluations (its main entry pulls in a
// native SQLite module). bin/eval-run.ts casts these to the library's Scenario type.
//
// The objects are built directly and never parsed by the library's zod schemas. That matters for
// one case: a should-not-call eval with a single user turn. Negation ('!tool') exists only on
// tool-sequence scenarios, whose schema asks for two turns, but the executors accept one.

export const UNASSIGNED_TRIALS = 3;

export type ScenarioTurn =
  { user: string } | { tool: string; args: Record<string, unknown>; result: unknown };

export interface ScenarioCheck {
  path: string;
  match: ArgCheck['match'];
  value?: unknown;
}

interface ScenarioBase {
  id: string;
  name: string;
  purpose: string;
  tool: string;
  minScore: number;
}

export interface ToolCallScenario extends ScenarioBase {
  type: 'tool-call';
  input: string;
  argChecks?: ScenarioCheck[];
}

export interface ToolSequenceScenario extends ScenarioBase {
  type: 'tool-sequence';
  turns: ScenarioTurn[];
  argChecks?: ScenarioCheck[];
}

export type AdaptedScenario = ToolCallScenario | ToolSequenceScenario;

export interface AdaptedSuite {
  suite: { id: string; name: string; purpose: string; appliesHarnessSystemPrompt: boolean };
  scenarios: AdaptedScenario[];
}

const scalar = (text: string): unknown => {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed === null || ['number', 'boolean', 'string'].includes(typeof parsed)
      ? parsed
      : text;
  } catch {
    return text;
  }
};

/**
 * The editor stores a check's value as text. How it becomes the runner's value:
 * `exists` has none; `contains` stays text; `equals` becomes a number, boolean or null when the text
 * is that JSON (quote it to force text); `oneOf` is a JSON array or comma-separated items, each read like `equals`.
 */
export function parseCheckValue(match: ArgCheck['match'], text: string | undefined): unknown {
  const raw = text ?? '';
  if (match === 'exists') return undefined;
  if (match === 'contains') return raw;
  if (match === 'equals') return scalar(raw.trim());
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Not JSON: fall through to the comma-separated form.
  }
  return raw.split(',').map((item) => scalar(item.trim()));
}

export function trialsFor(ev: Eval, capabilities: Capability[]): number {
  const capability = ev.capability ? capabilities.find((c) => c.id === ev.capability) : undefined;
  return capability?.trials ?? UNASSIGNED_TRIALS;
}

export type AdaptResult =
  { ok: true; scenarios: AdaptedScenario[] } | { ok: false; message: string };

export function toScenarios(ev: Eval, trials: number): AdaptResult {
  if (!Number.isInteger(trials) || trials < 1)
    return { ok: false, message: `${ev.id}: trials must be a whole number of at least 1.` };
  if (ev.input[0]?.kind !== 'user')
    return { ok: false, message: `${ev.id}: the conversation must start with a user turn.` };

  const turns: ScenarioTurn[] = ev.input.map((t) =>
    t.kind === 'user' ? { user: t.text } : { tool: t.tool, args: t.args, result: t.result ?? null },
  );
  const negative = !ev.expect.shouldCall;
  const checks: ScenarioCheck[] = ev.expect.argChecks.map((c) => {
    const value = parseCheckValue(c.match, c.value);
    return { path: c.path, match: c.match, ...(value !== undefined ? { value } : {}) };
  });
  const base = { name: ev.name, purpose: ev.purpose, minScore: 1 };
  const single = ev.input.length === 1 && !negative;

  const scenarios: AdaptedScenario[] = Array.from({ length: trials }, (_, i) => {
    const id = `${ev.id}#${i + 1}`;
    if (single) {
      return {
        ...base,
        id,
        type: 'tool-call' as const,
        input: (turns[0] as { user: string }).user,
        tool: ev.expect.tool,
        ...(checks.length ? { argChecks: checks } : {}),
      };
    }
    return {
      ...base,
      id,
      type: 'tool-sequence' as const,
      turns,
      tool: negative ? `!${ev.expect.tool}` : ev.expect.tool,
      ...(!negative && checks.length ? { argChecks: checks } : {}),
    };
  });
  return { ok: true, scenarios };
}

export function buildSuite(scenarios: AdaptedScenario[]): AdaptedSuite {
  return {
    suite: {
      id: 'eval-editor',
      name: 'Eval editor run',
      purpose: 'Evals authored in the eval editor tool',
      appliesHarnessSystemPrompt: true,
    },
    scenarios,
  };
}

/** Why a run has nothing to run, in words that say what to do next. */
export function describeNothingToRun(input: {
  dataDir: string;
  /** How many evals loaded. */
  loadable: number;
  /** Ids of eval files that failed to load. */
  invalid: string[];
  capability?: string;
}): string {
  const folder = `${input.dataDir}/evals`;
  if (input.loadable > 0 && input.capability)
    return `Capability "${input.capability}" has no evals.`;
  if (input.invalid.length > 0)
    return `${input.invalid.length} eval file(s) in ${folder} failed to load (${input.invalid.join(', ')}). Open /evals in the eval editor to see why.`;
  return `No evals found in ${folder}. Create some in the eval editor (npm run tool:eval), or check --data-dir.`;
}
