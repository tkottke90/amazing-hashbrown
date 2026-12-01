/**
 * Integration test: the Run Budget is counted per turn, not per conversation.
 *
 * Spec: docs/superpowers/specs/2026-12-01-run-budget-design.md § 8 (O1).
 *
 * The Recursion Guard counts every AIMessage in graph state. In a long-lived
 * thread that is cumulative across turns, so a Check-In can fire mid-turn
 * because of an old conversation. The decided behavior: count LLM calls since
 * the last genuine human message (a guard-injected message does not count as
 * one).
 *
 * Uses a scripted model — no network, deterministic. Budget here is tiny
 * (limit 8, warn 0.5 -> Check-In every 4 LLM calls) so the test is fast.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, before, after } from 'mocha';
import { expect } from 'chai';
import Database from 'better-sqlite3';
import { SqliteSaver } from '@langchain/langgraph-checkpoint-sqlite';
import { createAgent } from 'langchain';
import { tool } from '@langchain/core/tools';
import { AIMessage, isAIMessage, isHumanMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { z } from 'zod';
import { createRecursionGuardMiddleware } from './recursion-guard.middleware.js';

const BUDGET = 8;
const WARN = 0.5; // Check-In every 4 LLM calls
const CHECK_IN_EVERY = Math.floor(BUDGET * WARN);

// Each genuine human message gets `toolCallsPerTurn` tool-calling LLM calls,
// then one plain-text reply. A turn therefore costs toolCallsPerTurn + 1 calls.
class ScriptedTurnModel extends BaseChatModel {
  constructor(private readonly toolCallsPerTurn: number) {
    super({});
  }
  private seq = 0;

  _llmType() {
    return 'scripted-turn-fake';
  }
  bindTools() {
    return this;
  }

  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    // Last *genuine* human message: guard-injected ones carry loopGuardKind.
    let start = -1;
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      if (isHumanMessage(m) && !m.additional_kwargs?.loopGuardKind) {
        start = i;
        break;
      }
    }
    const toolCallsThisTurn = messages
      .slice(start + 1)
      .filter((m) => isAIMessage(m) && (m.tool_calls?.length ?? 0) > 0).length;

    const msg =
      toolCallsThisTurn < this.toolCallsPerTurn
        ? new AIMessage({
            content: '',
            tool_calls: [{ id: `call_${++this.seq}`, name: 'no_op', args: {} }],
          })
        : new AIMessage({ content: 'done with this turn' });
    return { generations: [{ message: msg, text: '' }] };
  }
}

const noOpTool = tool(async () => 'ok', {
  name: 'no_op',
  description: 'Does nothing',
  schema: z.object({}),
});

describe('agents/recursion-guard Run Budget window (integration)', () => {
  let dir: string;
  let db: Database.Database;
  let checkpointer: SqliteSaver;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'recursion-guard-window-'));
    db = new Database(join(dir, 'test.db'));
    checkpointer = new SqliteSaver(db);
  });

  after(() => {
    db.close();
    rmSync(dir, { recursive: true });
  });

  function buildAgent(toolCallsPerTurn: number) {
    return createAgent({
      model: new ScriptedTurnModel(toolCallsPerTurn),
      tools: [noOpTool],
      checkpointer,
      middleware: [
        createRecursionGuardMiddleware({
          recursionLimit: BUDGET,
          warnThreshold: WARN,
          escalationMode: 'interrupt',
        }),
      ],
    });
  }

  // Sends one human message on the thread and reports whether the graph is
  // now paused on a Loop-Guard interrupt.
  async function sendTurn(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    agent: any,
    threadId: string,
    text: string,
  ) {
    const config = { configurable: { thread_id: threadId } };
    const stream = agent.streamEvents(
      { messages: [{ role: 'human', content: text }] },
      // Generous framework limit: this test is about the guard, not the Backstop.
      { ...config, version: 'v2', recursionLimit: 1000 },
    );
    for await (const _event of stream) {
      // drain
    }
    const state = await agent.graph.getState(config);
    const interrupt = state.tasks?.[0]?.interrupts?.[0]?.value;
    return { interrupt, aiMessages: state.values.messages.filter(isAIMessage).length };
  }

  it(`short turns never trigger a Check-In, however long the conversation gets ${'[orchestration]'}`, async () => {
    // 2 tool calls + 1 text reply = 3 LLM calls per turn, below the Check-In
    // interval of 4. Four turns = 12 AI messages in the thread's state.
    const agent = buildAgent(2);
    const threadId = 'window-short-turns';

    for (let turn = 1; turn <= 4; turn++) {
      const { interrupt, aiMessages } = await sendTurn(agent, threadId, `turn ${turn}`);
      expect(
        interrupt,
        `turn ${turn} used only 3 LLM calls (Check-In interval is ${CHECK_IN_EVERY}) but the guard fired — it is counting the whole conversation (${aiMessages} AI messages in state), not this turn`,
      ).to.equal(undefined);
    }
  });

  it(`a single long turn still reaches a Check-In ${'[orchestration]'}`, async () => {
    // Guards against over-fixing: a window must not disable the guard. One turn
    // that needs 10 tool calls must still be interrupted at the Check-In.
    const agent = buildAgent(10);
    const threadId = 'window-long-turn';

    const { interrupt } = await sendTurn(agent, threadId, 'do a lot of work');

    expect(interrupt?.kind).to.equal('recursion_limit_warning');
    expect(interrupt?.stepsUsed).to.equal(CHECK_IN_EVERY);
  });

  it(`a board Task Run Auto-Continues twice, then escalates at the third Check-In ${'[orchestration]'}`, async () => {
    // Real graph, stubbed Reflection that always says Converging. The Run
    // needs far more than 12 calls, so it must be stopped by the cap, after
    // exactly two silent continues.
    let reflections = 0;
    const agent = createAgent({
      model: new ScriptedTurnModel(1000),
      tools: [noOpTool],
      checkpointer,
      middleware: [
        createRecursionGuardMiddleware({
          recursionLimit: BUDGET,
          warnThreshold: WARN,
          escalationMode: 'interrupt',
          autoContinue: true,
          evaluateLoopProgress: async () => {
            reflections += 1;
            return { converging: true, summary: 'still making progress' };
          },
        }),
      ],
    });

    const { interrupt } = await sendTurn(agent, 'window-auto-continue', 'run the whole task');

    expect(reflections, 'Reflection consulted at Check-Ins 1 and 2 only').to.equal(2);
    expect(interrupt?.kind).to.equal('recursion_limit_warning');
    expect(interrupt?.stepsUsed, 'third Check-In, 3 x the interval').to.equal(CHECK_IN_EVERY * 3);
  });
});
