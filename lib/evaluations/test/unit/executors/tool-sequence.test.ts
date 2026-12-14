import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { runToolSequence } from '../../../src/executors/tool-sequence.js';
import type { ToolSequenceScenario } from '../../../src/schemas.js';

function makeScenario(
  tool: string,
  argChecks?: ToolSequenceScenario['argChecks'],
  minScore = 1,
): ToolSequenceScenario {
  return {
    id: 'x',
    name: 'x',
    purpose: 'x',
    type: 'tool-sequence',
    // runToolSequence only reads `tool`/`argChecks` (see its narrowed Pick
    // signature) — `turns` plays no role in scoring, so these fixtures
    // don't need a realistic one.
    turns: [
      { user: 'x' },
      { tool: 'generate_image', args: { prompt: 'x' }, result: { imageBase64: 'abc' } },
    ],
    tool,
    argChecks,
    minScore,
  };
}

describe('runToolSequence', () => {
  describe('tool matching', () => {
    it('reports toolCalled: null and score 0 when the expected tool was not called', () => {
      const result = runToolSequence(makeScenario('upload_image'), [
        { name: 'ask_user', args: {} },
      ]);
      assert.equal(result.toolCalled, null);
      assert.equal(result.score, 0);
    });

    it('reports toolCalled: null and score 0 when no tools were called at all', () => {
      const result = runToolSequence(makeScenario('upload_image'), []);
      assert.equal(result.toolCalled, null);
      assert.equal(result.score, 0);
    });

    it('matches the tool by name among multiple calls', () => {
      const result = runToolSequence(makeScenario('upload_image'), [
        { name: 'ask_user', args: {} },
        { name: 'upload_image', args: { imageBase64: 'abc' } },
      ]);
      assert.equal(result.toolCalled, 'upload_image');
    });

    it('reports calledTools with the actual tool name when a different tool was called', () => {
      const result = runToolSequence(makeScenario('upload_image'), [
        { name: 'ask_user', args: {} },
      ]);
      assert.deepEqual(result.calledTools, ['ask_user']);
    });

    it('reports an empty calledTools when no tools were called at all', () => {
      const result = runToolSequence(makeScenario('upload_image'), []);
      assert.deepEqual(result.calledTools, []);
    });
  });

  describe('scoring without argChecks', () => {
    it('scores 1 when the tool matched and no argChecks were given', () => {
      const result = runToolSequence(makeScenario('upload_image'), [
        { name: 'upload_image', args: {} },
      ]);
      assert.equal(result.score, 1);
      assert.deepEqual(result.fieldResults, []);
    });
  });

  describe('scoring with argChecks', () => {
    it('scores the fraction of argChecks that passed', () => {
      const result = runToolSequence(
        makeScenario('upload_image', [
          { path: 'imageBase64', match: 'equals', value: 'abc' },
          { path: 'mimeType', match: 'exists' },
        ]),
        [{ name: 'upload_image', args: { imageBase64: 'abc' } }],
      );
      assert.equal(result.score, 0.5);
    });

    it('scores 1 when all argChecks pass', () => {
      const result = runToolSequence(
        makeScenario('upload_image', [{ path: 'imageBase64', match: 'equals', value: 'abc' }]),
        [{ name: 'upload_image', args: { imageBase64: 'abc' } }],
      );
      assert.equal(result.score, 1);
    });

    it('does not run argChecks against a call that never matched', () => {
      const result = runToolSequence(
        makeScenario('upload_image', [{ path: 'imageBase64', match: 'exists' }]),
        [{ name: 'ask_user', args: {} }],
      );
      assert.deepEqual(result.fieldResults, []);
    });
  });

  describe('negated tool ("!name")', () => {
    it('scores 1 with toolCalled null when the forbidden tool was not called', () => {
      const result = runToolSequence(makeScenario('!rlm_query'), [
        { name: 'wiki_read_page', args: { wikiId: 'engineering' } },
      ]);
      assert.equal(result.toolCalled, null);
      assert.equal(result.score, 1);
    });

    it('scores 1 when no tools were called at all', () => {
      const result = runToolSequence(makeScenario('!rlm_query'), []);
      assert.equal(result.toolCalled, null);
      assert.equal(result.score, 1);
    });

    it('scores 0 and reports the offending call when the forbidden tool was called', () => {
      const result = runToolSequence(makeScenario('!rlm_query'), [
        { name: 'rlm_query', args: { question: 'q', corpus: 'c' } },
      ]);
      assert.equal(result.toolCalled, 'rlm_query');
      assert.equal(result.score, 0);
      assert.deepEqual(result.matchedArgs, { question: 'q', corpus: 'c' });
    });

    it('ignores argChecks on a negated scenario', () => {
      const result = runToolSequence(
        makeScenario('!rlm_query', [{ path: 'question', match: 'exists' }]),
        [{ name: 'rlm_query', args: {} }],
      );
      assert.deepEqual(result.fieldResults, []);
    });
  });

  describe('matcher parity with tool-call/structured', () => {
    it('equals: passes when the arg equals the seeded value relayed exactly', () => {
      const result = runToolSequence(
        makeScenario('upload_image', [
          { path: 'imageBase64', match: 'equals', value: 'ZmFrZS1kcmFnb24tYnl0ZXM=' },
        ]),
        [{ name: 'upload_image', args: { imageBase64: 'ZmFrZS1kcmFnb24tYnl0ZXM=' } }],
      );
      assert.equal(result.fieldResults[0].passed, true);
    });

    it('notEquals: fails on the forbidden value, passes on a different or absent one', () => {
      const scenario = makeScenario('t', [{ path: 'kind', match: 'notEquals', value: 'a' }]);
      assert.equal(
        runToolSequence(scenario, [{ name: 't', args: { kind: 'a' } }]).fieldResults[0].passed,
        false,
      );
      assert.equal(
        runToolSequence(scenario, [{ name: 't', args: { kind: 'b' } }]).fieldResults[0].passed,
        true,
      );
      assert.equal(
        runToolSequence(scenario, [{ name: 't', args: {} }]).fieldResults[0].passed,
        true,
      );
    });

    it('oneOf: passes when the arg value is a member of the allowed set', () => {
      const result = runToolSequence(
        makeScenario('t', [{ path: 'kind', match: 'oneOf', value: ['a', 'b'] }]),
        [{ name: 't', args: { kind: 'b' } }],
      );
      assert.equal(result.fieldResults[0].passed, true);
    });

    it('resolves a dot-path into a nested arg object', () => {
      const result = runToolSequence(
        makeScenario('t', [{ path: 'options.nsfw', match: 'equals', value: true }]),
        [{ name: 't', args: { options: { nsfw: true } } }],
      );
      assert.equal(result.fieldResults[0].passed, true);
    });

    it('gte: passes when the arg is greater than or equal to the threshold', () => {
      const result = runToolSequence(
        makeScenario('t', [{ path: 'count', match: 'gte', value: 8 }]),
        [{ name: 't', args: { count: 9 } }],
      );
      assert.equal(result.fieldResults[0].passed, true);
    });

    it('between: passes when the arg is inside the range', () => {
      const result = runToolSequence(
        makeScenario('t', [{ path: 'count', match: 'between', value: [5, 7] }]),
        [{ name: 't', args: { count: 6 } }],
      );
      assert.equal(result.fieldResults[0].passed, true);
    });
  });
});
