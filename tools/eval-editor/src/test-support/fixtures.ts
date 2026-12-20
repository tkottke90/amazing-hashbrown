import type { Capability, Eval } from '../domain/schemas.js';

// Small builders so each test states only the fields it cares about.
export function makeEval(overrides: Partial<Eval> = {}): Eval {
  return {
    id: 'nested-args-wiki-create',
    name: 'Model passes a nested corpus object to wiki_create_page',
    purpose:
      'Nested JSON arguments are where weaker providers fall back to emitting text instead of a structured call, so this proves structured calls survive nesting.',
    capability: 'tool-args-nested',
    origin: { kind: 'hand-written', ref: '' },
    input: [{ kind: 'user', text: 'Save a note called groceries to the user wiki.' }],
    expect: { type: 'tool-call', tool: 'wiki_create_page', shouldCall: true, argChecks: [] },
    ...overrides,
  };
}

export function makeCapability(overrides: Partial<Capability> = {}): Capability {
  return {
    id: 'tool-args-nested',
    name: 'Nested tool arguments',
    required: true,
    description: 'Nested JSON arguments survive serialization.',
    meaning: 'Saving or updating content does not silently fail.',
    trials: 3,
    threshold: 100,
    minScenarios: 3,
    minShouldNotCall: 1,
    dependsOn: [],
    ...overrides,
  };
}

// An eval with no capability key at all (as opposed to capability: undefined).
export function makeUnassignedEval(overrides: Partial<Eval> = {}): Eval {
  const ev = makeEval(overrides);
  delete ev.capability;
  return ev;
}
