import { z } from 'zod';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { InvokedToolCall } from './tool-call.js';

// No .min()/.max() anywhere in this schema: those compile to JSON Schema
// minimum/maximum, which Anthropic's structured-output validation rejects
// (see the same note in llm-judge.ts). The 1-based range of `index` is
// stated in the prompt and re-checked in code below instead.
const RubricResponseSchema = z.object({
  criteria: z.array(
    z.object({
      index: z.number(),
      passed: z.boolean(),
      reason: z.string(),
    }),
  ),
});

export interface RubricCriterionResult {
  text: string;
  passed: boolean;
  reason: string;
}

// Same `type`, `judgeModel` and `biasRisk` as the 0-10 judge's details so every
// consumer of a judge result (serializer, comparator, reports) keeps working;
// `criteria` is the per-criterion answer a Rubric adds (GLOSSARY.md: Rubric),
// and `score` is derived from it so score-based displays stay meaningful.
export interface RubricJudgeDetails {
  type: 'llm-judge';
  score: number;
  reasoning: string;
  judgeModel: string;
  biasRisk: boolean;
  criteria: RubricCriterionResult[];
}

export interface RubricJudgeInput {
  input?: string;
  rubric: string;
  criteria: string[];
}

// Asks the Judge one yes/no question per criterion and requires an answer for
// every one. A Scenario passes only when every criterion passes — that rule is
// applied by the caller from `criteria`, not from `score`.
export async function runRubricJudge(
  scenario: RubricJudgeInput,
  actualOutput: string,
  modelId: string,
  judgeModel: BaseChatModel,
  judgeModelId: string,
  toolCalls?: InvokedToolCall[],
): Promise<RubricJudgeDetails> {
  const prompt = [
    'You are checking an AI response against a list of criteria. For each criterion answer pass or fail, with a one-line reason.',
    'Return a JSON object with "criteria": an array with exactly one entry per criterion, each entry having "index" (the criterion number as listed, starting at 1), "passed" (boolean) and "reason" (string).',
    '',
    ...(scenario.input ? [`User input: ${scenario.input}`, ''] : []),
    `Actual output: ${actualOutput}`,
    ...(toolCalls && toolCalls.length > 0
      ? [
          '',
          'Tool call(s) made this turn:',
          ...toolCalls.map((c, i) => `${i + 1}. ${c.name}(${JSON.stringify(c.args)})`),
        ]
      : []),
    '',
    `Context: ${scenario.rubric}`,
    '',
    'Criteria:',
    ...scenario.criteria.map((text, i) => `${i + 1}. ${text}`),
    '',
    'Respond only with valid JSON.',
  ].join('\n');

  let structured: z.infer<typeof RubricResponseSchema>;
  try {
    const chain = judgeModel
      .withStructuredOutput(RubricResponseSchema)
      .withRetry({ stopAfterAttempt: 3 });
    structured = await chain.invoke(prompt);
  } catch (err) {
    throw new Error(
      `Judge model "${judgeModelId}" does not support structured output or failed to respond after retries: ${String(err)}`,
    );
  }

  const byIndex = new Map<number, { passed: boolean; reason: string }>();
  for (const entry of structured.criteria) {
    byIndex.set(entry.index, { passed: entry.passed, reason: entry.reason });
  }
  const criteria: RubricCriterionResult[] = scenario.criteria.map((text, i) => {
    const answer = byIndex.get(i + 1);
    if (!answer) {
      throw new Error(
        `Judge model "${judgeModelId}" did not answer criterion ${i + 1} of ${scenario.criteria.length}`,
      );
    }
    return { text, passed: answer.passed, reason: answer.reason };
  });

  const passedCount = criteria.filter((c) => c.passed).length;
  const failed = criteria.filter((c) => !c.passed);
  return {
    type: 'llm-judge',
    score: (passedCount / criteria.length) * 10,
    reasoning:
      failed.length === 0
        ? `All ${criteria.length} criteria passed.`
        : `${passedCount} of ${criteria.length} criteria passed. Failed: ${failed
            .map((c) => `"${c.text}" (${c.reason})`)
            .join('; ')}`,
    judgeModel: judgeModelId,
    biasRisk: judgeModelId === modelId,
    criteria,
  };
}
