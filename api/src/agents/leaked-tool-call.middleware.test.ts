import { describe, it } from 'mocha';
import { expect } from 'chai';
import { AIMessage, HumanMessage } from '@langchain/core/messages';
import {
  createLeakedToolCallMiddleware,
  MalformedToolCallError,
} from './leaked-tool-call.middleware.js';

const GLM_LEAK =
  'checking state in parallel:use_mcp_tools<arg_key>toolIds</arg_key><arg_value>["n8n:get_workflow_details"]</arg_value></tool_call>';

const CLEAN = new AIMessage({ content: 'All done.' });
const LEAKED = new AIMessage({ content: GLM_LEAK });

function makeRequest(toolNames: string[] = ['use_mcp_tools', 'shell_exec']) {
  return {
    messages: [new HumanMessage('start')],
    tools: toolNames.map((name) => ({ name })),
    runtime: { configurable: { thread_id: 't-1' } },
  };
}

// A scripted model: returns each response in order and records the request it saw.
function scriptedHandler(responses: AIMessage[]) {
  const seen: Array<ReturnType<typeof makeRequest>> = [];
  const handler = async (req: ReturnType<typeof makeRequest>) => {
    seen.push(req);
    return responses[seen.length - 1] ?? CLEAN;
  };
  return { handler, seen };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function run(request: unknown, handler: unknown): Promise<any> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (createLeakedToolCallMiddleware() as any).wrapModelCall(request, handler);
}

describe('agents/leaked-tool-call.middleware', () => {
  it(`passes a clean response through untouched, with a single model call ${'[orchestration]'}`, async () => {
    const { handler, seen } = scriptedHandler([CLEAN]);
    const request = makeRequest();

    const result = await run(request, handler);

    expect(result).to.equal(CLEAN);
    expect(seen).to.have.length(1);
    expect(seen[0]).to.equal(request);
  });

  it(`retries a leaked response once and returns the retried response ${'[orchestration]'}`, async () => {
    const repaired = new AIMessage({
      content: '',
      tool_calls: [
        { id: 'c1', name: 'use_mcp_tools', args: { toolIds: ['n8n:get_workflow_details'] } },
      ],
    });
    const { handler, seen } = scriptedHandler([LEAKED, repaired]);

    const result = await run(makeRequest(), handler);

    expect(result).to.equal(repaired);
    expect(seen, 'the model is called exactly twice').to.have.length(2);
  });

  it(`shows the model its own leaked message and a repair nudge on the retry only ${'[orchestration]'}`, async () => {
    const { handler, seen } = scriptedHandler([LEAKED, CLEAN]);
    const request = makeRequest();

    await run(request, handler);

    const retryMessages = seen[1]!.messages;
    expect(retryMessages).to.have.length(request.messages.length + 2);
    expect(retryMessages[retryMessages.length - 2]).to.equal(LEAKED);
    const nudge = retryMessages[retryMessages.length - 1] as HumanMessage;
    expect(nudge).to.be.instanceOf(HumanMessage);
    expect(String(nudge.content)).to.include('use_mcp_tools');
    expect(String(nudge.content)).to.match(/real tool call/i);
  });

  it(`tags the nudge so it never counts as a genuine human message ${'[orchestration]'}`, async () => {
    const { handler, seen } = scriptedHandler([LEAKED, CLEAN]);

    await run(makeRequest(), handler);

    const nudge = seen[1]!.messages.at(-1) as HumanMessage;
    expect(nudge.additional_kwargs?.loopGuardKind).to.equal('tool-call-repair');
  });

  it(`never mutates the caller's request or its message list ${'[orchestration]'}`, async () => {
    const { handler } = scriptedHandler([LEAKED, CLEAN]);
    const request = makeRequest();
    const before = [...request.messages];

    await run(request, handler);

    expect(request.messages).to.deep.equal(before);
  });

  it(`throws MalformedToolCallError, naming the tool, when the retry also leaks ${'[orchestration]'}`, async () => {
    const { handler, seen } = scriptedHandler([LEAKED, LEAKED, CLEAN]);

    let caught: unknown;
    try {
      await run(makeRequest(), handler);
    } catch (err) {
      caught = err;
    }

    expect(caught).to.be.instanceOf(MalformedToolCallError);
    expect((caught as MalformedToolCallError).name).to.equal('MalformedToolCallError');
    expect((caught as MalformedToolCallError).toolName).to.equal('use_mcp_tools');
    expect(seen, 'one repair only, no second retry').to.have.length(2);
  });

  it(`leaves a leaked-looking message alone when the named tool is not bound ${'[orchestration]'}`, async () => {
    const { handler, seen } = scriptedHandler([LEAKED]);

    const result = await run(makeRequest(['shell_exec']), handler);

    expect(result).to.equal(LEAKED);
    expect(seen).to.have.length(1);
  });

  it(`does not retry a turn that has real tool calls beside leaked markup (mixed) ${'[orchestration]'}`, async () => {
    const mixed = new AIMessage({
      content: GLM_LEAK,
      tool_calls: [{ id: 'c1', name: 'shell_exec', args: { command: 'ls' } }],
    });
    const { handler, seen } = scriptedHandler([mixed]);

    const result = await run(makeRequest(), handler);

    expect(result).to.equal(mixed);
    expect(seen).to.have.length(1);
  });
});
