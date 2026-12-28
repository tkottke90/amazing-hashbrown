import { describe, it } from 'mocha';
import { expect } from 'chai';
import { searchMcpPromptsHandler } from './mcp-prompts.handlers.js';

const manager = {
  listPrompts: async () => [
    { server: 'Code Host', name: 'review', arguments: [{ name: 'pr', required: true }] },
    { server: 'docs', name: 'summarise', description: 'Sum up', arguments: [] },
  ],
};

describe('routes/v1/mcp-prompts.handlers', () => {
  it('names each prompt by server slug [unit]', async () => {
    const { prompts } = await searchMcpPromptsHandler(manager);
    expect(prompts.map((p) => p.slashCommand)).to.deep.equal([
      '/code-host:review',
      '/docs:summarise',
    ]);
  });

  it('filters on the command [unit]', async () => {
    const { prompts } = await searchMcpPromptsHandler(manager, 'REV');
    expect(prompts.map((p) => p.name)).to.deep.equal(['code-host:review']);
  });
});
