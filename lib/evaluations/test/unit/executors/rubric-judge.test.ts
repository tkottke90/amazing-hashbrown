import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { runRubricJudge } from '../../../src/executors/rubric-judge.js';

type JudgeAnswer = { criteria: Array<{ index: number; passed: boolean; reason: string }> };

// Mirrors llm-judge.test.ts: supports the exact chain runRubricJudge drives,
// judgeModel.withStructuredOutput(schema).withRetry(opts).invoke(prompt), and
// records every prompt so tests can assert on prompt construction.
function makeJudgeModel(respond: () => Promise<JudgeAnswer>): {
  model: BaseChatModel;
  prompts: string[];
} {
  const prompts: string[] = [];
  const model = {
    withStructuredOutput: () => ({
      withRetry: () => ({
        invoke: async (prompt: string) => {
          prompts.push(prompt);
          return respond();
        },
      }),
    }),
  } as unknown as BaseChatModel;
  return { model, prompts };
}

const scenario = {
  input: 'Where did you save it?',
  rubric: 'A good answer names the page.',
  criteria: ['Names the page', 'Avoids jargon'],
};

describe('runRubricJudge', () => {
  it('lists every criterion, numbered from 1, in the prompt [unit]', async () => {
    const { model, prompts } = makeJudgeModel(async () => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: true, reason: 'ok' },
      ],
    }));
    await runRubricJudge(scenario, 'Saved as Lemon pasta.', 'm', model, 'judge-m');
    assert.match(prompts[0]!, /1\. Names the page/);
    assert.match(prompts[0]!, /2\. Avoids jargon/);
    assert.match(prompts[0]!, /Actual output: Saved as Lemon pasta\./);
  });

  it('keeps each criterion with its own verdict and reason [unit]', async () => {
    const { model } = makeJudgeModel(async () => ({
      criteria: [
        { index: 2, passed: false, reason: 'Used the word idempotent' },
        { index: 1, passed: true, reason: 'Names Lemon pasta' },
      ],
    }));
    const result = await runRubricJudge(scenario, 'out', 'm', model, 'judge-m');
    assert.deepEqual(result.criteria, [
      { text: 'Names the page', passed: true, reason: 'Names Lemon pasta' },
      { text: 'Avoids jargon', passed: false, reason: 'Used the word idempotent' },
    ]);
  });

  it('derives the score from the share of criteria that passed [unit]', async () => {
    const { model } = makeJudgeModel(async () => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: false, reason: 'no' },
      ],
    }));
    const result = await runRubricJudge(scenario, 'out', 'm', model, 'judge-m');
    assert.equal(result.score, 5);
  });

  it('names the failed criteria in the reasoning [unit]', async () => {
    const { model } = makeJudgeModel(async () => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: false, reason: 'jargon' },
      ],
    }));
    const result = await runRubricJudge(scenario, 'out', 'm', model, 'judge-m');
    assert.match(result.reasoning, /Avoids jargon/);
    assert.match(result.reasoning, /jargon/);
  });

  it('says every criterion passed when none failed [unit]', async () => {
    const { model } = makeJudgeModel(async () => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: true, reason: 'ok' },
      ],
    }));
    const result = await runRubricJudge(scenario, 'out', 'm', model, 'judge-m');
    assert.equal(result.score, 10);
    assert.match(result.reasoning, /All 2 criteria passed/);
  });

  it('throws when the Judge leaves a criterion unanswered, instead of guessing [unit]', async () => {
    const { model } = makeJudgeModel(async () => ({
      criteria: [{ index: 1, passed: true, reason: 'ok' }],
    }));
    await assert.rejects(
      () => runRubricJudge(scenario, 'out', 'm', model, 'judge-m'),
      /did not answer criterion 2 of 2/,
    );
  });

  it('wraps a judge failure with the judge model id [unit]', async () => {
    const { model } = makeJudgeModel(async () => {
      throw new Error('boom');
    });
    await assert.rejects(
      () => runRubricJudge(scenario, 'out', 'm', model, 'judge-m'),
      /Judge model "judge-m" does not support structured output or failed to respond/,
    );
  });

  it('flags bias risk only when the judge model is the model under test [unit]', async () => {
    const answer = async (): Promise<JudgeAnswer> => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: true, reason: 'ok' },
      ],
    });
    const same = await runRubricJudge(
      scenario,
      'out',
      'same',
      makeJudgeModel(answer).model,
      'same',
    );
    const other = await runRubricJudge(scenario, 'out', 'a', makeJudgeModel(answer).model, 'b');
    assert.equal(same.biasRisk, true);
    assert.equal(other.biasRisk, false);
  });

  it('includes the tool calls made this turn when given [unit]', async () => {
    const { model, prompts } = makeJudgeModel(async () => ({
      criteria: [
        { index: 1, passed: true, reason: 'ok' },
        { index: 2, passed: true, reason: 'ok' },
      ],
    }));
    await runRubricJudge(scenario, 'out', 'm', model, 'judge-m', [
      { name: 'wiki_create_page', args: { title: 'Lemon pasta' } },
    ]);
    assert.match(prompts[0]!, /wiki_create_page\(\{"title":"Lemon pasta"\}\)/);
  });
});
