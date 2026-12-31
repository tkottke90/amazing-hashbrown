import { describe, it } from 'mocha';
import { expect } from 'chai';
import { renderPromptMessages } from './mcp-prompt-render.js';

describe('agents/mcp-prompt-render', () => {
  it('labels speakers when there are several messages [unit]', () => {
    const text = renderPromptMessages([
      { role: 'user', content: { type: 'text', text: 'Hi' } },
      { role: 'assistant', content: { type: 'text', text: 'Hello' } },
    ]);
    expect(text).to.equal('user:\nHi\n\nassistant:\nHello');
  });

  it('includes embedded text and notes what it cannot include [unit]', () => {
    const embedded = { type: 'resource', resource: { uri: 'a', text: 'body' } };
    expect(renderPromptMessages([{ role: 'user', content: embedded }])).to.equal('body');
    expect(renderPromptMessages([{ role: 'user', content: { type: 'image' } }])).to.equal(
      '[image omitted]',
    );
  });
});
