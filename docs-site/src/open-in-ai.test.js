import { expect } from 'chai';
import { openInChatGptUrl, openInClaudeUrl } from './open-in-ai.js';

const MD = 'https://amazing-hashbrown.tdkottke.com/docs/concepts/llm-wiki.md';

describe('open-in-ai', () => {
  it(`Claude link carries the page's markdown URL in an encoded prompt [unit]`, () => {
    const url = new URL(openInClaudeUrl(MD));
    expect(url.origin + url.pathname).to.equal('https://claude.ai/new');
    expect(url.searchParams.get('q')).to.contain(MD);
  });

  it(`ChatGPT link carries the page's markdown URL in an encoded prompt [unit]`, () => {
    const url = new URL(openInChatGptUrl(MD));
    expect(url.origin).to.equal('https://chatgpt.com');
    expect(url.searchParams.get('q')).to.contain(MD);
  });
});
