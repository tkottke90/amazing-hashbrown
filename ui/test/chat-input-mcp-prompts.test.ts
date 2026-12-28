import { fetchMcpPrompts } from '@/services/skills-api';

describe('fetchMcpPrompts', () => {
  const originalFetch = global.fetch;
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('marks prompts as coming from MCP', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ prompts: [{ name: 'a:b', slashCommand: '/a:b', description: '' }] }),
    }) as unknown as typeof fetch;
    expect(await fetchMcpPrompts('')).toEqual([expect.objectContaining({ source: 'mcp' })]);
  });

  it('returns nothing on failure, so the menu still shows skills', async () => {
    global.fetch = jest.fn().mockRejectedValue(new Error('down')) as unknown as typeof fetch;
    expect(await fetchMcpPrompts('')).toEqual([]);
  });
});
