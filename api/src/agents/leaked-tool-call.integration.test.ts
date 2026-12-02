/**
 * Integration test: a Leaked Tool Call is repaired inside the model call of a real
 * agent graph (#479). A scripted model leaks a tool call as text, then issues it
 * properly when re-prompted. The graph must run the real tool, and neither the
 * leaked message nor the repair nudge may end up in graph state.
 */
import { describe, it } from 'mocha';
import { expect } from 'chai';
import { MemorySaver } from '@langchain/langgraph';
import { createAgent } from 'langchain';
import { tool } from '@langchain/core/tools';
import { AIMessage, isAIMessage, isHumanMessage, type BaseMessage } from '@langchain/core/messages';
import { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ChatResult } from '@langchain/core/outputs';
import { z } from 'zod';
import { createLeakedToolCallMiddleware } from './leaked-tool-call.middleware.js';

const LEAK = 'Doing it now:no_op<arg_key>note</arg_key><arg_value>hello</arg_value></tool_call>';

class ScriptedModel extends BaseChatModel {
  calls = 0;
  seenMessages: BaseMessage[][] = [];
  constructor(private readonly script: AIMessage[]) {
    super({});
  }
  _llmType() {
    return 'scripted-leak-fake';
  }
  bindTools() {
    return this;
  }
  async _generate(messages: BaseMessage[]): Promise<ChatResult> {
    this.seenMessages.push(messages);
    const msg = this.script[this.calls++] ?? new AIMessage({ content: 'done' });
    return { generations: [{ message: msg, text: '' }] };
  }
}

let toolRuns = 0;
const noOp = tool(
  async () => {
    toolRuns += 1;
    return 'ok';
  },
  { name: 'no_op', description: 'Does nothing', schema: z.object({ note: z.string().optional() }) },
);

const realCall = () =>
  new AIMessage({
    content: '',
    tool_calls: [{ id: 'c1', name: 'no_op', args: { note: 'hello' } }],
  });

function buildAgent(model: ScriptedModel) {
  return createAgent({
    model,
    tools: [noOp],
    checkpointer: new MemorySaver(),
    middleware: [createLeakedToolCallMiddleware()],
  });
}

describe('agents/leaked-tool-call (integration)', () => {
  it(`repairs a leaked call, runs the real tool, and keeps the leak and nudge out of state ${'[orchestration]'}`, async () => {
    toolRuns = 0;
    const model = new ScriptedModel([
      new AIMessage({ content: LEAK }),
      realCall(),
      new AIMessage({ content: 'finished' }),
    ]);
    const agent = buildAgent(model);

    const result = await agent.invoke(
      { messages: [{ role: 'human', content: 'go' }] },
      { configurable: { thread_id: 'leak-repair' }, recursionLimit: 100 },
    );

    expect(toolRuns, 'the real tool call ran').to.equal(1);
    const texts = result.messages.map((m: BaseMessage) => String(m.content));
    expect(
      texts.some((t: string) => t.includes('<arg_key>')),
      'leaked message not in state',
    ).to.equal(false);
    expect(
      result.messages.filter(isHumanMessage),
      'only the user message, no repair nudge in state',
    ).to.have.length(1);
    expect(result.messages.filter(isAIMessage)).to.have.length(2);
    expect(model.calls, 'one extra model call for the repair').to.equal(3);
  });

  it(`shows the model its leak and the nudge on the retry call only ${'[orchestration]'}`, async () => {
    const model = new ScriptedModel([
      new AIMessage({ content: LEAK }),
      realCall(),
      new AIMessage({ content: 'finished' }),
    ]);
    const agent = buildAgent(model);

    await agent.invoke(
      { messages: [{ role: 'human', content: 'go' }] },
      { configurable: { thread_id: 'leak-retry-view' }, recursionLimit: 100 },
    );

    const firstCall = model.seenMessages[0]!;
    const retryCall = model.seenMessages[1]!;
    expect(retryCall.length).to.equal(firstCall.length + 2);
    expect(String(retryCall.at(-1)!.content)).to.include('no_op');
  });

  it(`fails the run with MalformedToolCallError when the retry leaks again ${'[orchestration]'}`, async () => {
    const model = new ScriptedModel([
      new AIMessage({ content: LEAK }),
      new AIMessage({ content: LEAK }),
    ]);
    const agent = buildAgent(model);

    let caught: Error | undefined;
    try {
      await agent.invoke(
        { messages: [{ role: 'human', content: 'go' }] },
        { configurable: { thread_id: 'leak-twice' }, recursionLimit: 100 },
      );
    } catch (err) {
      caught = err as Error;
    }

    expect(caught?.name).to.equal('MalformedToolCallError');
    expect(model.calls, 'one repair only').to.equal(2);
  });
});
