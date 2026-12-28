import { describe, it } from 'mocha';
import { expect } from 'chai';
import {
  makeListMcpResourcesTool,
  makeReadMcpResourceTool,
  makeListMcpPromptsTool,
  makeGetMcpPromptTool,
  type McpCatalog,
} from './mcp-context.tool.js';

function catalog(overrides: Partial<McpCatalog> = {}): McpCatalog {
  return {
    listResources: async () => [
      { server: 'docs', uri: 'file:///deploy.md', name: 'Deploy' },
      { server: 'other', uri: 'file:///x.md', name: 'X' },
    ],
    readResource: async () => [{ uri: 'file:///deploy.md', text: 'roll back with care' }],
    listPrompts: async () => [{ server: 'code', name: 'review', arguments: [] }],
    getPrompt: async () => [{ role: 'user', content: { type: 'text', text: 'Review it' } }],
    ...overrides,
  };
}

const fail = async () => {
  throw new Error('MCP server "docs" is unreachable');
};

describe('agents/tools/mcp-context', () => {
  it('filters resources by server [unit]', async () => {
    const result = await makeListMcpResourcesTool(catalog()).invoke({ server: 'docs' });
    expect(result).to.include('deploy.md').and.not.include('x.md');
  });

  it('says so when nothing matches [unit]', async () => {
    const result = await makeListMcpPromptsTool(catalog()).invoke({ keyword: 'zzz' });
    expect(result).to.equal('No MCP prompts found.');
  });

  it('returns resource text [unit]', async () => {
    const result = await makeReadMcpResourceTool(catalog()).invoke({
      server: 'docs',
      uri: 'file:///deploy.md',
    });
    expect(result).to.equal('roll back with care');
  });

  it('describes binary content instead of returning it [unit]', async () => {
    const binary = catalog({
      readResource: async () => [{ uri: 'a', mimeType: 'image/png', blob: 'aGVsbG8=' }],
    });
    const result = await makeReadMcpResourceTool(binary).invoke({ server: 'docs', uri: 'a' });
    expect(result).to.equal('[binary content: image/png, 5 bytes]');
  });

  it('offloads a large resource when there is a thread [unit]', async () => {
    const big = catalog({ readResource: async () => [{ uri: 'a', text: 'x'.repeat(20_000) }] });
    const result = await makeReadMcpResourceTool(big).invoke(
      { server: 'docs', uri: 'a' },
      { configurable: { thread_id: 't1' } },
    );
    expect(result).to.include('CONTENT OFFLOADED');
  });

  it('returns errors as readable results [unit]', async () => {
    const broken = catalog({ readResource: fail, getPrompt: fail });
    const read = await makeReadMcpResourceTool(broken).invoke({ server: 'docs', uri: 'a' });
    const got = await makeGetMcpPromptTool(broken).invoke({ server: 'docs', name: 'p' });
    expect(read).to.include('unreachable');
    expect(got).to.include('unreachable');
  });

  it('renders a prompt as text [unit]', async () => {
    const result = await makeGetMcpPromptTool(catalog()).invoke({ server: 'code', name: 'review' });
    expect(result).to.equal('Review it');
  });
});
