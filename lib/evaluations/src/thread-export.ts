import { stringify } from 'yaml';
import {
  ScenarioSchema,
  SuiteSchema,
  validateScenarioTurns,
  type Scenario,
  type Suite,
} from './schemas.js';
import type {
  ScenarioSourceMessage,
  ScenarioToolTurnSeed,
  ScenarioTurnSeed,
} from './trace-scenario-source.js';

// Eval Export (GLOSSARY.md, ADR-0080): builds a scenario from a thread's own
// messages — never from a trace, since threads store no trace link and one
// trace spans a whole turn.

/** A bad export request (blank field, type not allowed for this history). Maps to HTTP 400/422. */
export class ExportScenarioError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExportScenarioError';
  }
}

export type ExportScenarioType = 'tool-call' | 'tool-sequence' | 'llm-judge' | 'deterministic';

export interface ExportSource {
  /** Seeded history strictly before the chosen response. */
  turns: ScenarioTurnSeed[];
  /** The chosen response's own text, for the reviewer — not seeded data. */
  finalAssistantText: string;
  /** Tool calls the response went on to make (until the next user message), as a suggestion only. */
  suggestedToolCalls: { name: string; args: unknown }[];
  incomplete: boolean;
  incompleteReason?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return { value };
}

function contentOf(message: ScenarioSourceMessage): string {
  const content = (message.payload as { content?: unknown } | null)?.content;
  return typeof content === 'string' ? content : '';
}

export function buildExportSource(messages: ScenarioSourceMessage[], seq: number): ExportSource {
  const ordered = [...messages].sort((a, b) => a.seq - b.seq);
  const target = ordered.find((m) => m.seq === seq);
  if (!target || target.kind !== 'assistant') {
    throw new ExportScenarioError(`Message ${seq} is not an assistant message in this thread`);
  }

  const turns: ScenarioTurnSeed[] = [];
  const reasons: string[] = [];
  for (const m of ordered) {
    if (m.seq >= seq) break;
    if (m.kind === 'user') {
      turns.push({ user: contentOf(m) });
    } else if (m.kind === 'tool_call') {
      const p = m.payload as { toolName: string; inputs: unknown; outputs?: unknown };
      const turn: ScenarioToolTurnSeed = {
        tool: p.toolName,
        args: asRecord(p.inputs),
        result: p.outputs ?? null,
      };
      if (p.outputs === undefined) {
        reasons.push(`tool call "${p.toolName}" has no recorded result`);
      }
      turns.push(turn);
    }
  }
  if (!turns.some((t) => 'user' in t)) {
    throw new ExportScenarioError('No user message precedes this response to seed a scenario');
  }

  const suggestedToolCalls: ExportSource['suggestedToolCalls'] = [];
  for (const m of ordered) {
    if (m.seq <= seq) continue;
    if (m.kind === 'user') break;
    if (m.kind === 'tool_call') {
      const p = m.payload as { toolName: string; inputs: unknown };
      suggestedToolCalls.push({ name: p.toolName, args: p.inputs });
    }
  }

  return {
    turns,
    finalAssistantText: contentOf(target),
    suggestedToolCalls,
    incomplete: reasons.length > 0,
    incompleteReason: reasons.length > 0 ? reasons.join('; ') : undefined,
  };
}

/**
 * Types the history can honestly express. `tool-call` takes a single `input`,
 * so it needs exactly one seeded user turn; `tool-sequence` needs something
 * to seed beyond that.
 */
export function allowedExportTypes(source: ExportSource): ExportScenarioType[] {
  const seeded = source.turns.length > 1;
  return [seeded ? 'tool-sequence' : 'tool-call', 'llm-judge', 'deterministic'];
}

export interface ArgCheck {
  path: string;
  match: 'equals' | 'notEquals' | 'contains' | 'exists' | 'oneOf' | 'gte' | 'between';
  value?: unknown;
}

interface ExportMeta {
  id: string;
  name: string;
  purpose: string;
}

export type ExportScenarioInput = ExportMeta &
  (
    | {
        type: 'tool-call' | 'tool-sequence';
        tool: string;
        argChecks?: ArgCheck[];
        minScore?: number;
      }
    | { type: 'llm-judge'; rubric: string; minScore?: number }
    | { type: 'deterministic'; match: 'contains' | 'exact' | 'regex'; expected: string }
  );

function required(label: string, value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) throw new ExportScenarioError(`${label} is required`);
  return trimmed;
}

export function buildExportScenario(source: ExportSource, input: ExportScenarioInput): Scenario {
  if (!allowedExportTypes(source).includes(input.type)) {
    throw new ExportScenarioError(
      `Scenario type "${input.type}" cannot represent this history (allowed: ${allowedExportTypes(source).join(', ')})`,
    );
  }

  const base = {
    id: required('id', input.id),
    name: required('name', input.name),
    purpose: required('purpose', input.purpose),
  };
  if (source.incomplete) {
    base.purpose = `${base.purpose} NOTE: incomplete — ${source.incompleteReason}.`;
  }

  const first = source.turns[0];
  const openingUser = first && 'user' in first ? first.user : '';
  // One seeded turn → a flat `input`; otherwise the ordered `turns` list.
  const history = source.turns.length === 1 ? { input: openingUser } : { turns: source.turns };

  let candidate: unknown;
  switch (input.type) {
    case 'tool-call':
      candidate = {
        ...base,
        type: 'tool-call',
        input: openingUser,
        tool: required('expected tool', input.tool),
        ...(input.argChecks?.length ? { argChecks: input.argChecks } : {}),
        ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
      };
      break;
    case 'tool-sequence':
      candidate = {
        ...base,
        type: 'tool-sequence',
        turns: source.turns,
        tool: required('expected tool', input.tool),
        ...(input.argChecks?.length ? { argChecks: input.argChecks } : {}),
        ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
      };
      break;
    case 'llm-judge':
      candidate = {
        ...base,
        type: 'llm-judge',
        ...history,
        rubric: required('rubric', input.rubric),
        ...(input.minScore !== undefined ? { minScore: input.minScore } : {}),
      };
      break;
    case 'deterministic':
      candidate = {
        ...base,
        type: 'deterministic',
        ...history,
        match: input.match,
        expected: required('expected text', input.expected),
      };
      break;
  }

  const parsed = ScenarioSchema.safeParse(candidate);
  if (!parsed.success) {
    throw new ExportScenarioError(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const violation = validateScenarioTurns(parsed.data);
  if (violation) throw new ExportScenarioError(violation);
  return parsed.data;
}

/** A complete one-scenario Suite file — loadable as-is from `suites/` (ADR-0080). */
export function formatSuiteYaml(
  header: { id: string; name: string; purpose: string },
  scenario: Scenario,
): string {
  const suite: Suite = SuiteSchema.parse({ suite: header, scenarios: [scenario] });
  return stringify(suite, { indent: 2 });
}
