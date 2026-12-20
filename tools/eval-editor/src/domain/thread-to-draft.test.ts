import { expect } from 'chai';
import { redactThreadDraft, ThreadDraftError, threadToDraft } from './thread-to-draft.js';
import type { ThreadDetail } from './thread-types.js';
import { TestTypes } from '../test-support/tags.js';

const thread = (messages: ThreadDetail['messages']): ThreadDetail => ({
  id: 'abcdef12-3456',
  title: 'T',
  messages,
});

const base: ThreadDetail['messages'] = [
  { id: 'u1', kind: 'user', seq: 1, content: 'Save these notes to my work wiki.' },
  { id: 'a1', kind: 'assistant', seq: 2, status: 'done', content: 'Saving.' },
  {
    id: 'c1',
    kind: 'tool_call',
    seq: 3,
    toolName: 'wiki_create_page',
    inputs: { wiki: 'work', title: 'notes' },
    outputs: { ok: true },
  },
];

describe('threadToDraft', () => {
  it(`turns the user message before the reply into a user turn ${TestTypes.UNIT}`, () => {
    const draft = threadToDraft(thread(base), 2, 'prod.test:3000');
    expect(draft.turns).to.deep.equal([
      {
        kind: 'user',
        text: 'Save these notes to my work wiki.',
        tool: '',
        args: '{}',
        result: 'null',
      },
    ]);
  });

  it(`seeds earlier tool calls as tool turns with their args and result ${TestTypes.UNIT}`, () => {
    const messages: ThreadDetail['messages'] = [
      { id: 'u1', kind: 'user', seq: 1, content: 'List my wikis.' },
      { id: 'c0', kind: 'tool_call', seq: 2, toolName: 'wiki_list', inputs: {}, outputs: ['work'] },
      { id: 'a1', kind: 'assistant', seq: 3, status: 'done', content: 'You have work.' },
    ];
    const draft = threadToDraft(thread(messages), 3, 'x');
    expect(draft.turns[1]).to.deep.equal({
      kind: 'tool',
      text: '',
      tool: 'wiki_list',
      args: '{}',
      result: '["work"]',
    });
  });

  it(`expects the first tool call the chosen reply went on to make ${TestTypes.UNIT}`, () => {
    expect(threadToDraft(thread(base), 2, 'x').tool).to.equal('wiki_create_page');
  });

  it(`leaves the expected tool empty when the reply made no tool call ${TestTypes.UNIT}`, () => {
    expect(threadToDraft(thread(base.slice(0, 2)), 2, 'x').tool).to.equal('');
  });

  it(`ignores tool calls after the next user message ${TestTypes.UNIT}`, () => {
    const messages: ThreadDetail['messages'] = [
      ...base.slice(0, 2),
      { id: 'u2', kind: 'user', seq: 3, content: 'Thanks' },
      { id: 'c9', kind: 'tool_call', seq: 4, toolName: 'later_tool', inputs: {} },
    ];
    expect(threadToDraft(thread(messages), 2, 'x').tool).to.equal('');
  });

  it(`allows an errored, superseded reply so retried failures can become evals ${TestTypes.UNIT}`, () => {
    const messages: ThreadDetail['messages'] = [
      { id: 'u1', kind: 'user', seq: 1, content: 'Do it' },
      { id: 'a1', kind: 'assistant', seq: 2, status: 'error', superseded: true, content: '' },
      { id: 'a2', kind: 'assistant', seq: 3, status: 'done', retryOf: 'a1', content: 'ok' },
    ];
    expect(() => threadToDraft(thread(messages), 2, 'x')).to.not.throw();
  });

  it(`skips earlier assistant text and unrelated kinds such as hitl prompts ${TestTypes.UNIT}`, () => {
    const messages: ThreadDetail['messages'] = [
      { id: 'u1', kind: 'user', seq: 1, content: 'Go' },
      { id: 'a0', kind: 'assistant', seq: 2, status: 'done', content: 'working' },
      { id: 'h1', kind: 'hitl_prompt', seq: 3 },
      { id: 'a1', kind: 'assistant', seq: 4, status: 'done', content: 'done' },
    ];
    expect(threadToDraft(thread(messages), 4, 'x').turns).to.have.length(1);
  });

  it(`records the thread as the origin with source, id and seq ${TestTypes.UNIT}`, () => {
    const draft = threadToDraft(thread(base), 2, 'prod.test:3000');
    expect(draft.originKind).to.equal('thread-export');
    expect(draft.originRef).to.equal('prod.test:3000/abcdef12-3456#2');
  });

  it(`defaults the id from the first 8 characters of the thread id and the seq ${TestTypes.UNIT}`, () => {
    expect(threadToDraft(thread(base), 2, 'x').id).to.equal('thread-abcdef12-2');
  });

  it(`names the draft from the first user message, shortened ${TestTypes.UNIT}`, () => {
    const long = 'word '.repeat(40);
    const draft = threadToDraft(
      thread([{ id: 'u1', kind: 'user', seq: 1, content: long }, base[1]!]),
      2,
      'x',
    );
    expect(draft.name.length).to.be.at.most(60);
  });

  it(`refuses a seq that is not an assistant message ${TestTypes.UNIT}`, () => {
    expect(() => threadToDraft(thread(base), 1, 'x')).to.throw(ThreadDraftError);
  });

  it(`refuses a reply with no user message before it ${TestTypes.UNIT}`, () => {
    expect(() => threadToDraft(thread([base[1]!]), 2, 'x')).to.throw(ThreadDraftError);
  });

  it(`wraps a non-object tool input so it stays valid JSON ${TestTypes.UNIT}`, () => {
    const messages: ThreadDetail['messages'] = [
      { id: 'u1', kind: 'user', seq: 1, content: 'q' },
      { id: 'c0', kind: 'tool_call', seq: 2, toolName: 't', outputs: 'x' },
      { id: 'a1', kind: 'assistant', seq: 3, status: 'done' },
    ];
    expect(threadToDraft(thread(messages), 3, 'x').turns[1]?.args).to.equal('{}');
  });
});

describe('redactThreadDraft', () => {
  it(`removes a credential from a user turn and reports where, without echoing it ${TestTypes.UNIT}`, () => {
    const secret = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
    const messages: ThreadDetail['messages'] = [
      { id: 'u1', kind: 'user', seq: 1, content: `my key is ${secret}` },
      base[1]!,
    ];
    const { draft, redactions } = redactThreadDraft(threadToDraft(thread(messages), 2, 'x'));
    expect(JSON.stringify(draft)).to.not.include(secret);
    expect(redactions.length).to.be.greaterThan(0);
    expect(JSON.stringify(redactions)).to.not.include(secret);
  });

  it(`redacts a credential inside a tool result ${TestTypes.UNIT}`, () => {
    const secret = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
    const messages: ThreadDetail['messages'] = [
      base[0]!,
      {
        id: 'c0',
        kind: 'tool_call',
        seq: 2,
        toolName: 't',
        inputs: {},
        outputs: { token: secret },
      },
      { id: 'a1', kind: 'assistant', seq: 3, status: 'done' },
    ];
    const { draft } = redactThreadDraft(threadToDraft(thread(messages), 3, 'x'));
    expect(JSON.stringify(draft)).to.not.include(secret);
  });

  it(`leaves a clean draft unchanged with no redactions ${TestTypes.UNIT}`, () => {
    const original = threadToDraft(thread(base), 2, 'x');
    const { draft, redactions } = redactThreadDraft(original);
    expect(draft).to.deep.equal(original);
    expect(redactions).to.deep.equal([]);
  });
});
