import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { parse } from 'yaml';
import { SuiteSchema } from '../../src/schemas.js';
import {
  allowedExportTypes,
  buildExportScenario,
  buildExportSource,
  ExportScenarioError,
  formatSuiteYaml,
  type ExportSource,
} from '../../src/thread-export.js';
import type { ScenarioSourceMessage } from '../../src/trace-scenario-source.js';

const user = (seq: number, content: string): ScenarioSourceMessage => ({
  kind: 'user',
  seq,
  payload: { content },
});
const assistant = (seq: number, content: string): ScenarioSourceMessage => ({
  kind: 'assistant',
  seq,
  payload: { content },
});
const toolCall = (
  seq: number,
  toolName: string,
  inputs: unknown,
  outputs?: unknown,
): ScenarioSourceMessage => ({
  kind: 'tool_call',
  seq,
  payload: outputs === undefined ? { toolName, inputs } : { toolName, inputs, outputs },
});

const meta = {
  id: 'thread-abc12345-4',
  name: 'Wrong tool',
  purpose: 'Agent picked the wrong tool',
};

function roundTrip(source: ExportSource, input: Parameters<typeof buildExportScenario>[1]) {
  const scenario = buildExportScenario(source, input);
  const yaml = formatSuiteYaml(
    { id: input.id, name: input.name, purpose: input.purpose },
    scenario,
  );
  return { scenario, suite: SuiteSchema.parse(parse(yaml)) };
}

describe('buildExportSource', () => {
  it('seeds user and tool turns that precede the chosen response, in seq order [unit]', () => {
    const source = buildExportSource(
      [
        assistant(4, 'final'),
        toolCall(3, 'search', { q: 'x' }, { hits: 1 }),
        user(1, 'find x'),
        assistant(2, 'looking'),
      ],
      4,
    );
    assert.deepEqual(source.turns, [
      { user: 'find x' },
      { tool: 'search', args: { q: 'x' }, result: { hits: 1 } },
    ]);
    assert.equal(source.finalAssistantText, 'final');
    assert.equal(source.incomplete, false);
  });

  it('excludes everything at or after the chosen response [unit]', () => {
    const source = buildExportSource(
      [user(1, 'a'), assistant(2, 'r1'), user(3, 'b'), assistant(4, 'r2')],
      2,
    );
    assert.deepEqual(source.turns, [{ user: 'a' }]);
  });

  it('suggests the tool calls the response went on to make, up to the next user message [unit]', () => {
    const source = buildExportSource(
      [
        user(1, 'go'),
        assistant(2, 'ok'),
        toolCall(3, 'fetch_url', { url: 'u' }, 'body'),
        user(4, 'next'),
        toolCall(5, 'other', {}, 'x'),
      ],
      2,
    );
    assert.deepEqual(source.suggestedToolCalls, [{ name: 'fetch_url', args: { url: 'u' } }]);
  });

  it('marks the source incomplete when a prior tool call has no recorded result [unit]', () => {
    const source = buildExportSource(
      [user(1, 'go'), toolCall(2, 'fetch_url', { url: 'u' }), assistant(3, 'done')],
      3,
    );
    assert.equal(source.incomplete, true);
    assert.match(source.incompleteReason ?? '', /fetch_url/);
  });

  it('wraps non-object tool args so they satisfy the turn schema [unit]', () => {
    const source = buildExportSource(
      [user(1, 'go'), toolCall(2, 't', 'raw-string', 'r'), assistant(3, 'ok')],
      3,
    );
    assert.deepEqual(source.turns[1], { tool: 't', args: { value: 'raw-string' }, result: 'r' });
  });

  it('throws when the chosen seq is not an assistant message [unit]', () => {
    assert.throws(
      () => buildExportSource([user(1, 'a'), assistant(2, 'b')], 1),
      ExportScenarioError,
    );
    assert.throws(() => buildExportSource([user(1, 'a')], 9), ExportScenarioError);
  });

  it('throws when there is no user message to seed from [unit]', () => {
    assert.throws(() => buildExportSource([assistant(1, 'hi')], 1), ExportScenarioError);
  });
});

describe('allowedExportTypes', () => {
  it('offers tool-call and no tool-sequence when history is one user message [unit]', () => {
    const source = buildExportSource([user(1, 'a'), assistant(2, 'b')], 2);
    assert.deepEqual(allowedExportTypes(source), ['tool-call', 'llm-judge', 'deterministic']);
  });

  it('offers tool-sequence and hides tool-call when history has tool turns [unit]', () => {
    const source = buildExportSource(
      [user(1, 'a'), toolCall(2, 't', {}, 'r'), assistant(3, 'b')],
      3,
    );
    assert.deepEqual(allowedExportTypes(source), ['tool-sequence', 'llm-judge', 'deterministic']);
  });
});

describe('buildExportScenario', () => {
  const single = () => buildExportSource([user(1, 'what is 2+2'), assistant(2, '4')], 2);
  const withTools = () =>
    buildExportSource(
      [user(1, 'find x'), toolCall(2, 'search', { q: 'x' }, { hits: 1 }), assistant(3, 'found')],
      3,
    );

  it('builds a tool-call scenario with a flat input [unit]', () => {
    const { scenario, suite } = roundTrip(single(), { ...meta, type: 'tool-call', tool: 'calc' });
    assert.equal(scenario.type, 'tool-call');
    assert.equal((scenario as { input: string }).input, 'what is 2+2');
    assert.equal(suite.scenarios.length, 1);
  });

  it('rejects tool-call when the history has tool turns, rather than dropping them [unit]', () => {
    assert.throws(
      () => buildExportScenario(withTools(), { ...meta, type: 'tool-call', tool: 'x' }),
      ExportScenarioError,
    );
  });

  it('builds a tool-sequence scenario carrying the seeded turns and a negated tool [unit]', () => {
    const { scenario } = roundTrip(withTools(), {
      ...meta,
      type: 'tool-sequence',
      tool: '!search',
    });
    assert.equal(scenario.type, 'tool-sequence');
    assert.equal((scenario as { turns: unknown[] }).turns.length, 2);
    assert.equal((scenario as { tool: string }).tool, '!search');
  });

  it('rejects tool-sequence when there is nothing to seed beyond one user message [unit]', () => {
    assert.throws(
      () => buildExportScenario(single(), { ...meta, type: 'tool-sequence', tool: 'x' }),
      ExportScenarioError,
    );
  });

  it('builds an llm-judge scenario using input for a single user turn and turns otherwise [unit]', () => {
    const flat = roundTrip(single(), { ...meta, type: 'llm-judge', rubric: 'answers 4' });
    assert.equal((flat.scenario as { input?: string }).input, 'what is 2+2');
    assert.equal((flat.scenario as { turns?: unknown }).turns, undefined);
    const seeded = roundTrip(withTools(), { ...meta, type: 'llm-judge', rubric: 'summarises' });
    assert.equal((seeded.scenario as { turns: unknown[] }).turns.length, 2);
    assert.equal((seeded.scenario as { input?: string }).input, undefined);
  });

  it('builds a deterministic scenario [unit]', () => {
    const { scenario } = roundTrip(single(), {
      ...meta,
      type: 'deterministic',
      match: 'contains',
      expected: '4',
    });
    assert.equal(scenario.type, 'deterministic');
  });

  it('passes argChecks through to a tool-call scenario [unit]', () => {
    const { scenario } = roundTrip(single(), {
      ...meta,
      type: 'tool-call',
      tool: 'calc',
      argChecks: [{ path: 'expr', match: 'contains', value: '2+2' }],
    });
    assert.equal((scenario as { argChecks: unknown[] }).argChecks.length, 1);
  });

  it('appends the incomplete note to the purpose so a reviewer sees it [unit]', () => {
    const source = buildExportSource(
      [user(1, 'go'), toolCall(2, 'fetch_url', {}), assistant(3, 'x')],
      3,
    );
    const scenario = buildExportScenario(source, {
      ...meta,
      type: 'llm-judge',
      rubric: 'r',
    });
    assert.match(scenario.purpose, /incomplete/i);
  });

  for (const field of ['purpose', 'name', 'id'] as const) {
    it(`rejects a blank ${field} so no placeholder reaches a file [unit]`, () => {
      assert.throws(
        () =>
          buildExportScenario(single(), {
            ...meta,
            [field]: '   ',
            type: 'llm-judge',
            rubric: 'r',
          }),
        ExportScenarioError,
      );
    });
  }

  it('rejects a blank rubric, tool and expected text [unit]', () => {
    assert.throws(
      () => buildExportScenario(single(), { ...meta, type: 'llm-judge', rubric: ' ' }),
      ExportScenarioError,
    );
    assert.throws(
      () => buildExportScenario(single(), { ...meta, type: 'tool-call', tool: '' }),
      ExportScenarioError,
    );
    assert.throws(
      () =>
        buildExportScenario(single(), {
          ...meta,
          type: 'deterministic',
          match: 'contains',
          expected: '',
        }),
      ExportScenarioError,
    );
  });
});

describe('formatSuiteYaml', () => {
  it('wraps a scenario in a suite header that SuiteSchema accepts [unit]', () => {
    const source = buildExportSource([user(1, 'q'), assistant(2, 'a')], 2);
    const scenario = buildExportScenario(source, { ...meta, type: 'llm-judge', rubric: 'r' });
    const parsed = SuiteSchema.parse(
      parse(formatSuiteYaml({ id: meta.id, name: meta.name, purpose: meta.purpose }, scenario)),
    );
    assert.equal(parsed.suite.id, meta.id);
    assert.equal(parsed.scenarios[0]?.id, meta.id);
  });
});
