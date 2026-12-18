import { describe, it } from 'mocha';
import { expect } from 'chai';
import { HumanMessage } from '@langchain/core/messages';
import { largeMessages, normalMessages, TINY_PROMPT } from './calibration-prompts.js';

const charsOf = (m: { content: unknown }): number => String(m.content).length;

describe('calibration prompts', () => {
  it('asks the tiny question with no other detail [unit]', () => {
    expect(TINY_PROMPT).to.equal('Reply with the single word: ready');
  });

  it('puts the system prompt first and a question last in the normal call [unit]', () => {
    const msgs = normalMessages('You are the harness.');
    expect(msgs[0]!.content).to.equal('You are the harness.');
    expect(msgs[msgs.length - 1]).to.be.instanceOf(HumanMessage);
  });

  it('builds a large conversation near the requested size [unit]', () => {
    const { messages, estimatedTokens } = largeMessages(40_000);
    const chars = messages.reduce((n, m) => n + charsOf(m), 0);
    expect(chars / 3.5, 'the prompt should carry about 40k tokens of text').to.be.within(
      38_000,
      42_000,
    );
    expect(estimatedTokens).to.be.within(38_000, 42_000);
  });

  it('is smaller when asked for less, so a small context window is respected [unit]', () => {
    const small = largeMessages(6553).messages.reduce((n, m) => n + charsOf(m), 0);
    expect(small / 3.5).to.be.within(6000, 7200);
  });

  it('ends on a user turn and is the same every time [unit]', () => {
    const a = largeMessages(2000).messages;
    const b = largeMessages(2000).messages;
    expect(a[a.length - 1]).to.be.instanceOf(HumanMessage);
    expect(a.map((m) => m.content)).to.deep.equal(b.map((m) => m.content));
  });
});
