/**
 * Integration test: does the Recursion Guard's check-in (counted in LLM calls)
 * actually fire before LangGraph's hard recursionLimit (counted in supersteps)?
 *
 * Background: recursion-guard.middleware.ts counts completed LLM calls
 * (AIMessages) against `recursionLimit * warnThreshold`, but the same
 * `recursionLimit` is handed to LangGraph, which counts every node execution
 * (superstep). In langchain's createAgent each middleware `beforeModel` hook
 * is its own node, so one model -> tool cycle costs several supersteps. If
 * that cost is >1.33, the hard limit trips before the 75%-check-in can ever
 * fire, and a task run dies with GraphRecursionError ("Ran out of steps")
 * instead of pausing with a recursion_limit_warning HITL.
 *
 * Uses the real beforeModel middleware that buildTaskAgent stacks, with a
 * looping fake model — no network, deterministic.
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
import { AIMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { z } from 'zod';
import { createRecursionGuardMiddleware } from './recursion-guard.middleware.js';
import { contentBlockSanitizerMiddleware } from './content-block-sanitizer.middleware.js';
import { binaryContentFetchMiddleware } from './binary-content-fetch.middleware.js';
import { createTaskFileStateMiddleware } from './task-file-state.middleware.js';

// One tool call per LLM call, forever. Counts how many times it was invoked.
class CountingLoopModel extends BaseChatModel {
  calls = 0;
  _llmType() {
    return 'counting-loop-fake';
  }
  bindTools() {
    return this;
  }
  async _generate(_messages: BaseMessage[]): Promise<ChatResult> {
    const id = `call_${++this.calls}`;
    const msg = new AIMessage({ content: '', tool_calls: [{ id, name: 'no_op', args: {} }] });
    return { generations: [{ message: msg, text: '' }] };
  }
}

const noOpTool = tool(async () => 'ok', {
  name: 'no_op',
  description: 'Does nothing',
  schema: z.object({}),
});

// Same defaults as env.agent (AgentSchema): recursionLimit 100, warn at 0.75.
const PROD_RECURSION_LIMIT = 100;
const PROD_WARN_THRESHOLD = 0.75;

// Drives the graph until it pauses or throws; returns what happened.
async function drive(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  agent: any,
  model: CountingLoopModel,
  threadId: string,
  recursionLimit: number,
) {
  const config = { configurable: { thread_id: threadId } };
  let error: Error | null = null;
  try {
    const stream = agent.streamEvents(
      { messages: [{ role: 'human', content: 'go' }] },
      { ...config, version: 'v2', recursionLimit },
    );
    for await (const _event of stream) {
      // drain
    }
  } catch (err) {
    error = err as Error;
  }
  const state = await agent.graph.getState(config);
  const interrupt = state.tasks?.[0]?.interrupts?.[0]?.value;
  return { error, llmCalls: model.calls, interrupt };
}

describe('agents/recursion-limit accounting (integration)', () => {
  let dir: string;
  let db: Database.Database;
  let checkpointer: SqliteSaver;

  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'recursion-accounting-'));
    db = new Database(join(dir, 'test.db'));
    checkpointer = new SqliteSaver(db);
  });

  after(() => {
    db.close();
    rmSync(dir, { recursive: true });
  });

  it(`guard-only stack: hard limit allows roughly limit/3 LLM calls (baseline cost per cycle) ${'[orchestration]'}`, async () => {
    // Guard effectively disabled (threshold 0.99 of a huge limit) so only
    // LangGraph's own limit can stop the run.
    const model = new CountingLoopModel({});
    const agent = createAgent({
      model,
      tools: [noOpTool],
      checkpointer,
      middleware: [createRecursionGuardMiddleware({ recursionLimit: 100000, warnThreshold: 0.99 })],
    });
    const { error, llmCalls } = await drive(agent, model, 'baseline', 60);
    expect(error?.name, 'should hit the hard limit').to.equal('GraphRecursionError');
    // Reported, not asserted tightly: lets a reader see the per-cycle cost.
    // eslint-disable-next-line no-console
    console.log(
      `      [baseline] limit=60 -> ${llmCalls} LLM calls (${(60 / llmCalls).toFixed(2)} supersteps/call)`,
    );
    expect(llmCalls).to.be.greaterThan(0);
  });

  it(`task-style stack costs more supersteps per LLM call than guard-only ${'[orchestration]'}`, async () => {
    const baseModel = new CountingLoopModel({});
    const baseAgent = createAgent({
      model: baseModel,
      tools: [noOpTool],
      checkpointer,
      middleware: [createRecursionGuardMiddleware({ recursionLimit: 100000, warnThreshold: 0.99 })],
    });
    const base = await drive(baseAgent, baseModel, 'cost-base', 60);

    const stackModel = new CountingLoopModel({});
    const stackAgent = createAgent({
      model: stackModel,
      tools: [noOpTool],
      checkpointer,
      middleware: [
        contentBlockSanitizerMiddleware,
        createRecursionGuardMiddleware({ recursionLimit: 100000, warnThreshold: 0.99 }),
        createTaskFileStateMiddleware(),
        binaryContentFetchMiddleware,
      ],
    });
    const stack = await drive(stackAgent, stackModel, 'cost-stack', 60);

    // eslint-disable-next-line no-console
    console.log(
      `      [cost] guard-only: ${base.llmCalls} LLM calls; +3 beforeModel middleware: ${stack.llmCalls} LLM calls (limit=60)`,
    );
    expect(
      stack.llmCalls,
      'each extra beforeModel middleware should shrink how many LLM calls fit under the same limit',
    ).to.be.lessThan(base.llmCalls);
  });

  // SKIPPED: documents a known bug (guard counts LLM calls, LangGraph counts
  // supersteps, so the check-in is unreachable at production defaults). Remove
  // `.skip` together with the fix.
  it.skip(`guard check-in fires before GraphRecursionError at production defaults with a task-style stack ${'[orchestration]'}`, async () => {
    // THE regression assertion. The guard is configured exactly as in
    // buildTaskAgent (limit 100, warn 0.75 -> check-in at 75 LLM calls) and
    // LangGraph gets the same 100. If superstep cost per LLM call > 1.33 this
    // fails: the run dies with GraphRecursionError before the guard's
    // recursion_limit_warning interrupt can ever be raised.
    const model = new CountingLoopModel({});
    const agent = createAgent({
      model,
      tools: [noOpTool],
      checkpointer,
      middleware: [
        contentBlockSanitizerMiddleware,
        createRecursionGuardMiddleware({
          recursionLimit: PROD_RECURSION_LIMIT,
          warnThreshold: PROD_WARN_THRESHOLD,
          escalationMode: 'interrupt',
        }),
        createTaskFileStateMiddleware(),
        binaryContentFetchMiddleware,
      ],
    });
    const { error, llmCalls, interrupt } = await drive(
      agent,
      model,
      'prod-defaults',
      PROD_RECURSION_LIMIT,
    );
    // eslint-disable-next-line no-console
    console.log(
      `      [prod] limit=${PROD_RECURSION_LIMIT}: died after ${llmCalls} LLM calls; error=${error?.name ?? 'none'}; interrupt=${interrupt?.kind ?? 'none'} (guard threshold = ${Math.floor(PROD_RECURSION_LIMIT * PROD_WARN_THRESHOLD)})`,
    );
    expect(
      error?.name ?? null,
      `run hit GraphRecursionError after only ${llmCalls} LLM calls — the guard's check-in at ${Math.floor(PROD_RECURSION_LIMIT * PROD_WARN_THRESHOLD)} LLM calls never had a chance to fire`,
    ).to.not.equal('GraphRecursionError');
    expect(interrupt?.kind).to.equal('recursion_limit_warning');
  });
});
