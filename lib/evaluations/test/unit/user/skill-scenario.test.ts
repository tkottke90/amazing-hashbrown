import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { AIMessage, HumanMessage, SystemMessage } from '@langchain/core/messages';
import type { BaseMessage } from '@langchain/core/messages';
import type { BaseChatModel, BindToolsInput } from '@langchain/core/language_models/chat_models';
import {
  runSkillScenario,
  type SkillScenarioCase,
  type SkillScenarioConfig,
} from '../../../src/user/skill-scenario.js';

// A target model whose bindTools(...).invoke(...) returns a fixed AIMessage and
// records what it was bound to and what it was sent.
function makeTargetModel(reply: AIMessage): {
  model: BaseChatModel;
  boundTools: () => BindToolsInput[] | undefined;
  lastInput: () => unknown;
} {
  let bound: BindToolsInput[] | undefined;
  let last: unknown;
  const model = {
    bindTools: (tools: BindToolsInput[]) => {
      bound = tools;
      return {
        invoke: async (input: unknown) => {
          last = input;
          return reply;
        },
      };
    },
  } as unknown as BaseChatModel;
  return { model, boundTools: () => bound, lastInput: () => last };
}

// Judge fake for the chain runRubricJudge drives.
function makeJudge(
  answers: Array<{ index: number; passed: boolean; reason: string }>,
): BaseChatModel {
  return {
    withStructuredOutput: () => ({
      withRetry: () => ({ invoke: async () => ({ criteria: answers }) }),
    }),
  } as unknown as BaseChatModel;
}

// Expansion fake: swaps the slash command for a skill body, like the real middleware.
const expansion = {
  beforeAgent: async (state: { messages: BaseMessage[] }) => ({
    messages: [new HumanMessage(`SKILL BODY\n${String(state.messages[0]!.content)}`)],
    activeSkill: 'research-notes',
  }),
};

// Gated-tools fake: hands the handler a narrowed tool list when a skill is active.
const gatedTools = {
  wrapModelCall: async (
    request: { tools: BindToolsInput[]; state: { activeSkill: string | null } },
    handler: (r: { tools: BindToolsInput[] }) => Promise<unknown>,
  ) => handler({ tools: request.state.activeSkill ? request.tools.slice(0, 1) : [] }),
};

const baseCase: SkillScenarioCase = {
  prompt: 'Save this recipe',
  expectedOutput: 'A page is created',
  statements: [],
  checks: [],
};

function makeConfig(model: BaseChatModel, over: Partial<SkillScenarioConfig> = {}) {
  const config: SkillScenarioConfig = {
    skillName: 'research-notes',
    model,
    modelId: 'target',
    tools: [{ name: 'wiki_create_page' }, { name: 'shell' }] as unknown as BindToolsInput[],
    skillExpansionMiddleware: expansion,
    skillGatedToolsMiddleware: gatedTools,
    ...over,
  };
  return config;
}

const reply = (content: string, toolCalls: Array<{ name: string; args: object }> = []) =>
  new AIMessage({
    content,
    tool_calls: toolCalls.map((c, i) => ({ ...c, id: `call-${i}`, type: 'tool_call' as const })),
  });

describe('runSkillScenario', () => {
  describe('how the skill reaches the model', () => {
    it('sends the skill as a slash-command expansion in front of the prompt [orchestration]', async () => {
      const { model, lastInput } = makeTargetModel(reply('done'));
      await runSkillScenario(baseCase, makeConfig(model));
      const sent = lastInput() as BaseMessage[];
      assert.equal(String(sent[0]!.content), 'SKILL BODY\n/research-notes Save this recipe');
    });

    it('puts the harness system prompt ahead of the skill message [orchestration]', async () => {
      const { model, lastInput } = makeTargetModel(reply('done'));
      await runSkillScenario(baseCase, makeConfig(model, { systemPrompt: 'You are the harness.' }));
      const sent = lastInput() as BaseMessage[];
      assert.ok(sent[0] instanceof SystemMessage);
      assert.equal(sent[0].content, 'You are the harness.');
    });

    it('binds only the tools the active skill gates in [orchestration]', async () => {
      const { model, boundTools } = makeTargetModel(reply('done'));
      await runSkillScenario(baseCase, makeConfig(model));
      assert.equal(boundTools()!.length, 1);
    });
  });

  describe('typed Checks', () => {
    it('passes contains and fails not_contains on the same text [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved to Recipes'));
      const result = await runSkillScenario(
        {
          ...baseCase,
          checks: [
            { kind: 'contains', text: 'Saved' },
            { kind: 'not_contains', text: 'Saved' },
          ],
        },
        makeConfig(model),
      );
      assert.deepEqual(
        result.checks.map((c) => c.passed),
        [true, false],
      );
      assert.equal(result.passed, false);
    });

    it('scores a pattern check against the response [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved to Recipes'));
      const result = await runSkillScenario(
        {
          ...baseCase,
          checks: [
            { kind: 'matches', pattern: '^Saved to .+$' },
            { kind: 'matches', pattern: '^Nope' },
          ],
        },
        makeConfig(model),
      );
      assert.deepEqual(
        result.checks.map((c) => c.passed),
        [true, false],
      );
    });

    it('passes calls_tool when the tool was called and fails when it was not [unit]', async () => {
      const { model } = makeTargetModel(
        reply('ok', [{ name: 'wiki_create_page', args: { title: 'Lemon pasta recipe' } }]),
      );
      const result = await runSkillScenario(
        {
          ...baseCase,
          checks: [
            { kind: 'calls_tool', tool: 'wiki_create_page' },
            { kind: 'calls_tool', tool: 'wiki_delete_page' },
          ],
        },
        makeConfig(model),
      );
      assert.deepEqual(
        result.checks.map((c) => c.passed),
        [true, false],
      );
      assert.match(result.checks[1]!.reason!, /wiki_delete_page was not called/);
    });

    it('checks a tool argument only when the call carries it [unit]', async () => {
      const { model } = makeTargetModel(
        reply('ok', [{ name: 'wiki_create_page', args: { title: 'Lemon pasta recipe' } }]),
      );
      const result = await runSkillScenario(
        {
          ...baseCase,
          checks: [
            {
              kind: 'calls_tool',
              tool: 'wiki_create_page',
              arg: { name: 'title', contains: 'recipe' },
            },
            {
              kind: 'calls_tool',
              tool: 'wiki_create_page',
              arg: { name: 'title', contains: 'dessert' },
            },
          ],
        },
        makeConfig(model),
      );
      assert.deepEqual(
        result.checks.map((c) => c.passed),
        [true, false],
      );
    });

    it('fails not_calls_tool when the forbidden tool was called [unit]', async () => {
      const { model } = makeTargetModel(reply('ok', [{ name: 'shell', args: {} }]));
      const result = await runSkillScenario(
        { ...baseCase, checks: [{ kind: 'not_calls_tool', tool: 'shell' }] },
        makeConfig(model),
      );
      assert.equal(result.checks[0]!.passed, false);
      assert.match(result.checks[0]!.reason!, /shell was called/);
    });

    it('passes a case with only typed Checks and no Judge, and reports it as scored [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved'));
      const result = await runSkillScenario(
        { ...baseCase, checks: [{ kind: 'contains', text: 'Saved' }] },
        makeConfig(model),
      );
      assert.equal(result.passed, true);
      assert.equal(result.scored, true);
    });
  });

  describe('Statements', () => {
    const statementCase: SkillScenarioCase = {
      ...baseCase,
      statements: ['Names the page', 'Avoids jargon'],
    };

    it('scores each Statement through the Judge with its reason [orchestration]', async () => {
      const { model } = makeTargetModel(reply('Saved as Lemon pasta'));
      const result = await runSkillScenario(
        statementCase,
        makeConfig(model, {
          judgeModel: makeJudge([
            { index: 1, passed: true, reason: 'Names Lemon pasta' },
            { index: 2, passed: false, reason: 'Used jargon' },
          ]),
          judgeModelId: 'judge',
        }),
      );
      assert.deepEqual(
        result.checks.map((c) => [c.kind, c.label, c.passed, c.reason]),
        [
          ['statement', 'Names the page', true, 'Names Lemon pasta'],
          ['statement', 'Avoids jargon', false, 'Used jargon'],
        ],
      );
      assert.equal(result.passed, false);
      assert.equal(result.scored, true);
    });

    it('reports Statements as not scored, not failed, when there is no Judge [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved'));
      const result = await runSkillScenario(statementCase, makeConfig(model));
      assert.deepEqual(
        result.checks.map((c) => c.passed),
        [null, null],
      );
      assert.equal(result.scored, false);
      assert.equal(result.passed, false);
    });

    it('still scores typed Checks when there is no Judge [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved'));
      const result = await runSkillScenario(
        { ...statementCase, checks: [{ kind: 'contains', text: 'Saved' }] },
        makeConfig(model),
      );
      assert.equal(result.checks.find((c) => c.kind === 'contains')!.passed, true);
    });

    it('flags bias risk when the Judge is the model under test [unit]', async () => {
      const { model } = makeTargetModel(reply('Saved'));
      const result = await runSkillScenario(
        statementCase,
        makeConfig(model, {
          modelId: 'same',
          judgeModel: makeJudge([
            { index: 1, passed: true, reason: 'ok' },
            { index: 2, passed: true, reason: 'ok' },
          ]),
          judgeModelId: 'same',
        }),
      );
      assert.equal(result.biasRisk, true);
    });
  });

  it('reports the response, tool calls and token usage the model returned [orchestration]', async () => {
    const message = new AIMessage({
      content: 'Saved',
      tool_calls: [{ id: 'c', name: 'wiki_create_page', args: { title: 't' }, type: 'tool_call' }],
      usage_metadata: { input_tokens: 30, output_tokens: 4, total_tokens: 34 },
    });
    const { model } = makeTargetModel(message);
    const result = await runSkillScenario(baseCase, makeConfig(model));
    assert.equal(result.response, 'Saved');
    assert.deepEqual(result.toolCalls, [{ name: 'wiki_create_page', args: { title: 't' } }]);
    assert.deepEqual(result.usage, { inputTokens: 30, outputTokens: 4 });
  });
});
