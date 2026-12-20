import {
  ARG_MATCHES,
  parseCapabilities,
  parseEval,
  type Capability,
  type Eval,
  type ParseResult,
} from './schemas.js';

// Forms (server) and live editors (browser) both work on *drafts*: every field is a string, exactly
// as typed. This module is the single place that turns a draft into a validated value, so the
// server and the client can never disagree about what a form means. No node imports: it is bundled
// into the browser.

export interface TurnDraft {
  kind: 'user' | 'tool';
  text: string;
  tool: string;
  args: string;
  result: string;
}
export interface ArgCheckDraft {
  path: string;
  match: string;
  value: string;
}
export interface EvalDraft {
  id: string;
  name: string;
  purpose: string;
  capability: string;
  originKind: string;
  originRef: string;
  tool: string;
  shouldNotCall: boolean;
  turns: TurnDraft[];
  argChecks: ArgCheckDraft[];
}

export const emptyEvalDraft = (): EvalDraft => ({
  id: '',
  name: '',
  purpose: '',
  capability: '',
  originKind: 'hand-written',
  originRef: '',
  tool: '',
  shouldNotCall: false,
  turns: [{ kind: 'user', text: '', tool: '', args: '{}', result: 'null' }],
  argChecks: [],
});

const json = (value: unknown) => JSON.stringify(value ?? null);

export function evalToDraft(ev: Eval): EvalDraft {
  return {
    id: ev.id,
    name: ev.name,
    purpose: ev.purpose,
    capability: ev.capability ?? '',
    originKind: ev.origin.kind,
    originRef: ev.origin.ref,
    tool: ev.expect.tool,
    shouldNotCall: !ev.expect.shouldCall,
    turns: ev.input.map((turn) =>
      turn.kind === 'user'
        ? { kind: 'user', text: turn.text, tool: '', args: '{}', result: 'null' }
        : {
            kind: 'tool',
            text: '',
            tool: turn.tool,
            args: json(turn.args),
            result: json(turn.result),
          },
    ),
    argChecks: ev.expect.argChecks.map((c) => ({
      path: c.path,
      match: c.match,
      value: c.value ?? '',
    })),
  };
}

function indices(flat: Map<string, string>, prefix: string): number[] {
  const found = new Set<number>();
  const pattern = new RegExp(`^${prefix}\\.(\\d+)\\.`);
  for (const key of flat.keys()) {
    const match = pattern.exec(key);
    if (match?.[1]) found.add(Number(match[1]));
  }
  // Numeric sort, then the caller reads by position: removing turn 1 of 3 leaves 0 and 2, which
  // compact to a clean 0 and 1.
  return [...found].sort((a, b) => a - b);
}

export function evalDraftFromEntries(entries: Iterable<[string, string]>): EvalDraft {
  const flat = new Map<string, string>();
  for (const [key, value] of entries) flat.set(key, value);
  const get = (key: string) => flat.get(key) ?? '';
  return {
    id: get('id'),
    name: get('name'),
    purpose: get('purpose'),
    capability: get('capability'),
    originKind: get('originKind') || 'hand-written',
    originRef: get('originRef'),
    tool: get('tool'),
    shouldNotCall: flat.has('shouldNotCall'),
    turns: indices(flat, 'turn').map((i) => ({
      kind: get(`turn.${i}.kind`) === 'tool' ? 'tool' : 'user',
      text: get(`turn.${i}.text`),
      tool: get(`turn.${i}.tool`),
      args: get(`turn.${i}.args`) || '{}',
      result: get(`turn.${i}.result`) || 'null',
    })),
    argChecks: indices(flat, 'check').map((i) => ({
      path: get(`check.${i}.path`),
      match: get(`check.${i}.match`) || 'exists',
      value: get(`check.${i}.value`),
    })),
  };
}

// Schema paths -> the names the form fields use, so errors land next to the right input.
function fieldFor(path: string): string {
  return path
    .replace(/^input$/, 'turns')
    .replace(/^input\.(\d+)\.(.*)$/, 'turn.$1.$2')
    .replace(/^expect\.argChecks\.(\d+)\.(.*)$/, 'check.$1.$2')
    .replace(/^expect\.tool$/, 'tool')
    .replace(/^expect\.type$/, 'expect.type')
    .replace(/^origin\.kind$/, 'originKind')
    .replace(/^origin\.ref$/, 'originRef');
}

export function draftToEval(draft: EvalDraft): ParseResult<Eval> {
  const errors: Record<string, string> = {};
  const input = draft.turns.map((turn, i) => {
    if (turn.kind === 'user') return { kind: 'user' as const, text: turn.text };
    let args: Record<string, unknown> = {};
    let result: unknown = null;
    try {
      const parsed: unknown = JSON.parse(turn.args || '{}');
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors[`turn.${i}.args`] = 'Args must be a JSON object';
      } else {
        args = parsed as Record<string, unknown>;
      }
    } catch {
      errors[`turn.${i}.args`] = 'Args are not valid JSON';
    }
    try {
      result = JSON.parse(turn.result || 'null');
    } catch {
      errors[`turn.${i}.result`] = 'Result is not valid JSON';
    }
    return { kind: 'tool' as const, tool: turn.tool, args, result };
  });

  const candidate = {
    id: draft.id,
    name: draft.name,
    purpose: draft.purpose,
    ...(draft.capability ? { capability: draft.capability } : {}),
    origin: { kind: draft.originKind, ref: draft.originRef },
    input,
    expect: {
      type: 'tool-call',
      tool: draft.tool,
      shouldCall: !draft.shouldNotCall,
      argChecks: draft.argChecks.map((c) => ({
        path: c.path,
        match: c.match,
        ...(c.match !== 'exists' ? { value: c.value } : {}),
      })),
    },
  };

  const parsed = parseEval(candidate);
  if (!parsed.ok) {
    for (const [path, message] of Object.entries(parsed.errors)) {
      const field = fieldFor(path);
      if (!(field in errors)) errors[field] = message;
    }
  }
  if (Object.keys(errors).length > 0 || !parsed.ok) return { ok: false, errors };
  return parsed;
}

export interface CapabilityDraft {
  id: string;
  name: string;
  required: boolean;
  description: string;
  meaning: string;
  trials: string;
  threshold: string;
  minScenarios: string;
  minShouldNotCall: string;
  dependsOn: string[];
}

export function capabilityToDraft(c: Capability): CapabilityDraft {
  return {
    id: c.id,
    name: c.name,
    required: c.required,
    description: c.description,
    meaning: c.meaning,
    trials: String(c.trials),
    threshold: String(c.threshold),
    minScenarios: String(c.minScenarios),
    minShouldNotCall: String(c.minShouldNotCall),
    dependsOn: [...c.dependsOn],
  };
}

export function capabilityDraftFromEntries(entries: Iterable<[string, string]>): CapabilityDraft {
  const flat = new Map<string, string>();
  const dependsOn: string[] = [];
  for (const [key, value] of entries) {
    if (key === 'dependsOn') dependsOn.push(value);
    else flat.set(key, value);
  }
  const get = (key: string, fallback = '') => flat.get(key) ?? fallback;
  return {
    id: get('id'),
    name: get('name'),
    required: get('required', 'true') === 'true',
    description: get('description'),
    meaning: get('meaning'),
    trials: get('trials'),
    threshold: get('threshold'),
    minScenarios: get('minScenarios'),
    minShouldNotCall: get('minShouldNotCall'),
    dependsOn,
  };
}

const NUMBER_FIELDS = ['trials', 'threshold', 'minScenarios', 'minShouldNotCall'] as const;

export function draftToCapability(draft: CapabilityDraft): ParseResult<Capability> {
  const errors: Record<string, string> = {};
  const numbers: Record<string, number> = {};
  for (const field of NUMBER_FIELDS) {
    const text = draft[field].trim();
    const value = Number(text);
    if (text === '' || !Number.isInteger(value)) {
      errors[field] = 'Enter a whole number';
      numbers[field] = 0;
    } else {
      numbers[field] = value;
    }
  }
  const parsed = parseCapabilities({
    capabilities: [
      {
        id: draft.id,
        name: draft.name,
        required: draft.required,
        description: draft.description,
        meaning: draft.meaning,
        ...numbers,
        dependsOn: draft.dependsOn,
      },
    ],
  });
  if (!parsed.ok) {
    for (const [path, message] of Object.entries(parsed.errors)) {
      const field = path.replace(/^capabilities\.0\./, '');
      if (!(field in errors)) errors[field] = message;
    }
  }
  if (Object.keys(errors).length > 0 || !parsed.ok) return { ok: false, errors };
  const [capability] = parsed.value.capabilities;
  return { ok: true, value: capability as Capability };
}

export { ARG_MATCHES };

/**
 * Row buttons in the editor (add/remove a turn or check) are plain form submits, so they work
 * without JavaScript: the server applies the action to the posted draft and re-renders. The
 * browser script calls this same function.
 */
export function applyDraftAction(draft: EvalDraft, action: string): EvalDraft {
  const next: EvalDraft = {
    ...draft,
    turns: draft.turns.map((t) => ({ ...t })),
    argChecks: draft.argChecks.map((c) => ({ ...c })),
  };
  const blank = { text: '', tool: '', args: '{}', result: 'null' };
  if (action === 'add-user') next.turns.push({ kind: 'user', ...blank });
  else if (action === 'add-tool') next.turns.push({ kind: 'tool', ...blank });
  else if (action === 'add-check') next.argChecks.push({ path: '', match: 'exists', value: '' });
  else {
    const turn = /^remove-turn:(\d+)$/.exec(action);
    const check = /^remove-check:(\d+)$/.exec(action);
    if (turn?.[1] && Number(turn[1]) < next.turns.length) next.turns.splice(Number(turn[1]), 1);
    else if (check?.[1] && Number(check[1]) < next.argChecks.length)
      next.argChecks.splice(Number(check[1]), 1);
  }
  return next;
}
