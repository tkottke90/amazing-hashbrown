import { describe, it, before, after, beforeEach } from 'mocha';
import { expect } from 'chai';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { z } from 'zod';
import { ToolsManager } from '../src/tools-manager.js';
import type { RegisteredTool, McpStdioConfig } from '../src/types.js';

function makeBuiltin(name: string): RegisteredTool {
  return {
    name,
    boundName: name,
    description: `${name} description`,
    parameters: z.object({ input: z.string() }),
    source: 'builtin',
    execute: async (args) => ({ result: args['input'] }),
  };
}

// Bypass real MCP connections — set this seam before calling getTools/execute
function bypassMcp(manager: ToolsManager): void {
  (manager as unknown as Record<string, unknown>)['_ensureMcpInitialized'] = async () => {};
  // Prevent _resetMcpClient from trying to close real clients
  (manager as unknown as Record<string, unknown>)['mcpClients'] = new Map();
}

// Installs a fake per-server fetch seam (bypassing real network/stdio I/O)
// so getMcpServerStatuses()/list() can be exercised end-to-end through
// ToolsManager without a real MultiServerMCPClient.
function stubMcpFetch(
  manager: ToolsManager,
  clients: Map<string, { initializeConnections(): Promise<unknown> }>,
): void {
  (manager as unknown as Record<string, unknown>)['mcpClients'] = clients;
}

function fakeClients(fetchers: Record<string, () => Promise<unknown>>) {
  return new Map(
    Object.entries(fetchers).map(([name, initializeConnections]) => [
      name,
      { initializeConnections, close: async () => {} },
    ]),
  ) as unknown as Map<string, import('@langchain/mcp-adapters').MultiServerMCPClient>;
}

describe('ToolsManager', () => {
  let dir: string;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'tools-manager-test-'));
  });

  after(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  // ── boot() ───────────────────────────────────────────────────────────────

  describe('boot()', () => {
    it('creates configDir if it does not exist', async () => {
      const configDir = join(dir, 'new-config-dir');
      const manager = new ToolsManager({ configDir });
      await manager.boot();
      // If mkdir failed this would throw
      const stat = await import('node:fs/promises').then((m) => m.stat(configDir));
      expect(stat.isDirectory()).to.equal(true);
      await manager.close();
    });

    it('creates mcp.json if it does not exist', async () => {
      const configDir = join(dir, 'boot-creates-mcp');
      const manager = new ToolsManager({ configDir });
      await manager.boot();
      const raw = await readFile(join(configDir, 'mcp.json'), 'utf8');
      const parsed = JSON.parse(raw);
      expect(parsed).to.deep.equal({ mcpServers: {} });
      await manager.close();
    });

    it('loads existing mcp.json on second boot', async () => {
      const configDir = join(dir, 'boot-loads-existing');
      const serverConfig: McpStdioConfig = { command: 'node', args: ['srv.js'] };

      const manager1 = new ToolsManager({ configDir });
      await manager1.boot();
      bypassMcp(manager1);
      await manager1.addMcpServer('existing', serverConfig);
      await manager1.close();

      const manager2 = new ToolsManager({ configDir });
      await manager2.boot();
      const servers = manager2.listMcpServers();
      expect(servers).to.have.key('existing');
      await manager2.close();
    });
  });

  // ── register() + list() ───────────────────────────────────────────────────

  describe('register() and list()', () => {
    let manager: ToolsManager;

    beforeEach(async () => {
      manager = new ToolsManager({ configDir: join(dir, `reg-${Math.random()}`) });
      await manager.boot();
      bypassMcp(manager);
    });

    afterEach(async () => {
      await manager.close();
    });

    it('registers a builtin and list() returns it', () => {
      const tool = makeBuiltin('my-tool');
      manager.register(tool);
      const all = manager.list();
      expect(all).to.have.length(1);
      expect(all[0]!.name).to.equal('my-tool');
    });

    it('list() returns all registered builtins', () => {
      manager.register(makeBuiltin('a'));
      manager.register(makeBuiltin('b'));
      const names = manager.list().map((t) => t.name);
      expect(names).to.include('a').and.include('b');
    });
  });

  // ── getTools() ────────────────────────────────────────────────────────────

  describe('getTools()', () => {
    let manager: ToolsManager;

    beforeEach(async () => {
      manager = new ToolsManager({ configDir: join(dir, `gt-${Math.random()}`) });
      await manager.boot();
      bypassMcp(manager);
    });

    afterEach(async () => {
      await manager.close();
    });

    it('returns ToolDefinition[] (no execute property)', async () => {
      manager.register(makeBuiltin('t1'));
      const tools = await manager.getTools();
      expect(tools).to.have.length(1);
      const t = tools[0]!;
      expect(t).to.have.keys(['name', 'description', 'parameters']);
      expect(t).to.not.have.property('execute');
    });

    it('returns all tools when no filter is given', async () => {
      manager.register(makeBuiltin('a'));
      manager.register(makeBuiltin('b'));
      const tools = await manager.getTools();
      expect(tools.map((t) => t.name)).to.include.members(['a', 'b']);
    });

    it('filters to only matching tools', async () => {
      manager.register(makeBuiltin('alpha'));
      manager.register(makeBuiltin('beta'));
      manager.register(makeBuiltin('gamma'));
      const tools = await manager.getTools(['alpha', 'gamma']);
      expect(tools.map((t) => t.name)).to.deep.equal(['alpha', 'gamma']);
    });

    it('returns empty array when filter matches nothing', async () => {
      manager.register(makeBuiltin('alpha'));
      const tools = await manager.getTools(['nonexistent']);
      expect(tools).to.have.length(0);
    });

    it('returns all tools when filter is empty array', async () => {
      manager.register(makeBuiltin('a'));
      const tools = await manager.getTools([]);
      expect(tools).to.have.length(1);
    });
  });

  // ── execute() ────────────────────────────────────────────────────────────

  describe('execute()', () => {
    let manager: ToolsManager;

    beforeEach(async () => {
      manager = new ToolsManager({ configDir: join(dir, `ex-${Math.random()}`) });
      await manager.boot();
      bypassMcp(manager);
    });

    afterEach(async () => {
      await manager.close();
    });

    it('dispatches to the matching builtin execute handler', async () => {
      manager.register(makeBuiltin('echo'));
      const result = await manager.execute({ name: 'echo', arguments: { input: 'hello' } });
      expect(result).to.deep.equal({ result: 'hello' });
    });

    it('throws for an unknown tool name', async () => {
      let threw = false;
      try {
        await manager.execute({ name: 'missing', arguments: {} });
      } catch (err) {
        threw = true;
        expect((err as Error).message).to.include('missing');
      }
      expect(threw).to.equal(true);
    });
  });

  // ── MCP per-server isolation/status ─────────────────────────────────────

  describe('MCP per-server status', () => {
    let manager: ToolsManager;

    beforeEach(async () => {
      manager = new ToolsManager({ configDir: join(dir, `status-${Math.random()}`) });
      await manager.boot();
    });

    afterEach(async () => {
      // mcpClients holds fakes at this point, not real clients — close() is
      // still safe to call since the fakes have no close() but ToolsManager
      // only calls close() on entries actually present in the map, and the
      // fakes below never register a close() the manager would invoke here
      // (close() iterates mcpClients, which stubMcpFetch replaced with
      // fakes lacking .close — guard by clearing first).
      (manager as unknown as Record<string, unknown>)['mcpClients'] = new Map();
      await manager.close();
    });

    it('getMcpServerStatuses() is empty before any fetch has run', () => {
      expect(manager.getMcpServerStatuses().size).to.equal(0);
    });

    it('a healthy server contributes tools and is marked connected', async () => {
      stubMcpFetch(
        manager,
        new Map([
          [
            'healthy',
            {
              initializeConnections: async () => ({
                healthy: [
                  { name: 'h-tool', description: 'd', schema: {}, invoke: async () => 'ok' },
                ],
              }),
            },
          ],
        ]),
      );
      const tools = await manager.getTools();
      expect(tools.map((t) => t.name)).to.include('h-tool');
      expect(manager.getMcpServerStatuses().get('healthy')).to.equal('connected');
    });

    it('one unreachable server does not remove another healthy server’s tools', async () => {
      stubMcpFetch(
        manager,
        new Map([
          [
            'broken',
            {
              initializeConnections: async () => {
                throw new Error('down');
              },
            },
          ],
          [
            'healthy',
            {
              initializeConnections: async () => ({
                healthy: [
                  { name: 'h-tool', description: 'd', schema: {}, invoke: async () => 'ok' },
                ],
              }),
            },
          ],
        ]),
      );
      const tools = await manager.getTools();
      expect(tools.map((t) => t.name)).to.include('h-tool');
      const statuses = manager.getMcpServerStatuses();
      expect(statuses.get('broken')).to.equal('unreachable');
      expect(statuses.get('healthy')).to.equal('connected');
    });

    it('two servers exposing an identically-named tool both survive list(), keyed by their distinct boundName (regression test — this used to silently overwrite the first)', async () => {
      stubMcpFetch(
        manager,
        new Map([
          [
            'server-one',
            {
              initializeConnections: async () => ({
                'server-one': [
                  { name: 'browser_click', description: 'd1', schema: {}, invoke: async () => 'a' },
                ],
              }),
            },
          ],
          [
            'server-two',
            {
              initializeConnections: async () => ({
                'server-two': [
                  { name: 'browser_click', description: 'd2', schema: {}, invoke: async () => 'b' },
                ],
              }),
            },
          ],
        ]),
      );
      // getTools() itself is only ever called to trigger initialization in
      // this app (its return value is discarded) and still reports the bare,
      // possibly-colliding name — list() is what actually matters, and is
      // what loadMcpTools() (api/src/agents/chat-agent.ts) really binds from.
      await manager.getTools();
      const all = manager.list();
      // Both entries survive under distinct boundNames — neither overwrote
      // the other in the internal Map, which used to be keyed by bare name.
      expect(all).to.have.length(2);
      expect(all.map((t) => t.boundName).sort()).to.deep.equal([
        'server-one__browser_click',
        'server-two__browser_click',
      ]);
      expect(all.map((t) => t.name)).to.deep.equal(['browser_click', 'browser_click']);
      expect(all.map((t) => t.mcpServer).sort()).to.deep.equal(['server-one', 'server-two']);
    });

    it('refreshMcpTools() re-fetches through new clients even after a successful init', async () => {
      let call = 0;
      const refreshDir = join(dir, 'refresh');
      const fresh = new ToolsManager({
        configDir: refreshDir,
        // A new client per build, like the real adapter, which caches tools.
        buildClients: () =>
          fakeClients({
            flaky: async () => {
              call += 1;
              if (call === 1) return { flaky: [] };
              throw new Error('now down');
            },
          }),
      });
      await fresh.boot();
      await fresh.getTools();
      await fresh.getTools();
      expect(call, 'a second getTools() must not re-fetch').to.equal(1);

      await fresh.refreshMcpTools();
      expect(call).to.equal(2);
      expect(fresh.getMcpServerStatuses().get('flaky')).to.equal('unreachable');
    });
  });

  // ── Concurrency ──────────────────────────────────────────────────────────

  describe('MCP fetch concurrency', () => {
    function deferred() {
      let resolve!: (v: unknown) => void;
      const promise = new Promise((r) => (resolve = r));
      return { promise, resolve };
    }

    const toolNamed = (name: string) => ({
      server: [{ name, description: name, schema: {}, invoke: async () => 'ok' }],
    });

    it('shares one fetch between concurrent callers [unit]', async () => {
      let calls = 0;
      const gate = deferred();
      const manager = new ToolsManager({
        configDir: join(dir, 'shared-fetch'),
        buildClients: () =>
          fakeClients({
            server: () => {
              calls++;
              return gate.promise;
            },
          }),
      });
      await manager.boot();
      const both = Promise.all([manager.getTools(), manager.getTools()]);
      gate.resolve(toolNamed('a'));
      await both;
      expect(calls).to.equal(1);
    });

    it('discards a fetch that started before a refresh [unit]', async () => {
      const gates = [deferred(), deferred()];
      let build = 0;
      const manager = new ToolsManager({
        configDir: join(dir, 'stale-fetch'),
        buildClients: () => {
          const gate = gates[build++]!;
          return fakeClients({ server: () => gate.promise });
        },
      });
      await manager.boot();
      const early = manager.getTools();
      const refresh = manager.refreshMcpTools();
      gates[1]!.resolve(toolNamed('new'));
      await refresh;
      gates[0]!.resolve(toolNamed('old'));
      await early;
      expect(manager.list().map((t) => t.name)).to.deep.equal(['new']);
    });

    it('marks a hung server unreachable after the timeout [unit]', async () => {
      const manager = new ToolsManager({
        configDir: join(dir, 'hung'),
        fetchTimeoutMs: 20,
        buildClients: () =>
          fakeClients({
            hung: () => new Promise(() => {}),
            server: async () => toolNamed('a'),
          }),
      });
      await manager.boot();
      await manager.getTools();
      expect(manager.getMcpServerStatuses().get('hung')).to.equal('unreachable');
      expect(manager.getMcpServerStatuses().get('server')).to.equal('connected');
    });
  });

  // ── Resources and prompts ────────────────────────────────────────────────

  describe('resources and prompts', () => {
    // A client as the adapter exposes it, with an optional prompt capability.
    function catalogClient(server: string, capable: boolean) {
      const unsupported = async () => {
        throw new Error('Method not found');
      };
      return {
        initializeConnections: async () => ({ [server]: [] }),
        close: async () => {},
        listResources: capable
          ? async () => ({ [server]: [{ uri: 'file:///a.md', name: 'a' }] })
          : unsupported,
        listResourceTemplates: capable ? async () => ({ [server]: [] }) : unsupported,
        readResource: async (_s: string, uri: string) => [{ uri, text: 'body' }],
        getClient: async () => ({
          getServerCapabilities: () => (capable ? { prompts: {} } : {}),
          listPrompts: async () => ({ prompts: [{ name: 'review' }] }),
          getPrompt: async () => ({
            messages: [{ role: 'user', content: { type: 'text', text: 'hi' } }],
          }),
        }),
      };
    }

    async function managerWith(name: string, capable: boolean) {
      const manager = new ToolsManager({
        configDir: join(dir, `catalog-${name}`),
        buildClients: () => new Map([[name, catalogClient(name, capable) as never]]),
      });
      await manager.boot();
      return manager;
    }

    it('lists resources and prompts tagged with their server [unit]', async () => {
      const manager = await managerWith('docs', true);
      expect(await manager.listResources()).to.deep.equal([
        { server: 'docs', uri: 'file:///a.md', name: 'a' },
      ]);
      expect((await manager.listPrompts()).map((p) => [p.server, p.name])).to.deep.equal([
        ['docs', 'review'],
      ]);
    });

    it('keeps a server without those capabilities connected, with empty lists [unit]', async () => {
      const manager = await managerWith('plain', false);
      expect(await manager.listResources()).to.deep.equal([]);
      expect(await manager.listPrompts()).to.deep.equal([]);
      expect(manager.getMcpServerStatuses().get('plain')).to.equal('connected');
    });

    it('reads a resource and gets a prompt from a named server [unit]', async () => {
      const manager = await managerWith('docs', true);
      expect((await manager.readResource('docs', 'file:///a.md'))[0]!.text).to.equal('body');
      expect(await manager.getPrompt('docs', 'review')).to.have.length(1);
    });

    it('rejects an unknown or disabled server [unit]', async () => {
      const manager = await managerWith('docs', true);
      let message = '';
      await manager.readResource('nope', 'x').catch((e: Error) => (message = e.message));
      expect(message).to.include('Unknown or disabled');
    });
  });

  // ── MCP server CRUD ───────────────────────────────────────────────────────

  describe('MCP server CRUD', () => {
    let manager: ToolsManager;
    let configDir: string;

    beforeEach(async () => {
      configDir = join(dir, `mcp-${Math.random()}`);
      manager = new ToolsManager({ configDir });
      await manager.boot();
      bypassMcp(manager);
    });

    afterEach(async () => {
      await manager.close();
    });

    describe('importMcpConfig()', () => {
      it('replaces mcpServers from a Buffer', async () => {
        const config = { mcpServers: { imported: { command: 'node', args: [] } } };
        await manager.importMcpConfig(Buffer.from(JSON.stringify(config)));
        const servers = manager.listMcpServers();
        expect(servers).to.have.key('imported');
      });

      it('persists to mcp.json', async () => {
        const config = { mcpServers: { fromBuf: { command: 'node', args: [] } } };
        await manager.importMcpConfig(Buffer.from(JSON.stringify(config)));
        const raw = await readFile(join(configDir, 'mcp.json'), 'utf8');
        expect(JSON.parse(raw).mcpServers).to.have.key('fromBuf');
      });

      it('replaces (not merges) existing servers', async () => {
        await manager.addMcpServer('old', { command: 'old', args: [] });
        const newConfig = { mcpServers: { fresh: { command: 'fresh', args: [] } } };
        await manager.importMcpConfig(Buffer.from(JSON.stringify(newConfig)));
        const servers = manager.listMcpServers();
        expect(servers).to.not.have.key('old');
        expect(servers).to.have.key('fresh');
      });
    });

    describe('addMcpServer()', () => {
      it('adds a server to the in-memory config', async () => {
        await manager.addMcpServer('srv1', { command: 'node', args: ['a.js'] });
        expect(manager.listMcpServers()).to.have.key('srv1');
      });

      it('persists to mcp.json', async () => {
        await manager.addMcpServer('persisted', { command: 'node', args: [] });
        const raw = await readFile(join(configDir, 'mcp.json'), 'utf8');
        expect(JSON.parse(raw).mcpServers).to.have.key('persisted');
      });

      it('throws if the server name already exists', async () => {
        await manager.addMcpServer('dup', { command: 'node', args: [] });
        let threw = false;
        try {
          await manager.addMcpServer('dup', { command: 'other', args: [] });
        } catch (err) {
          threw = true;
          expect((err as Error).message).to.include('dup');
        }
        expect(threw).to.equal(true);
      });
    });

    describe('editMcpServer()', () => {
      it('updates fields on an existing server', async () => {
        await manager.addMcpServer('editable', { command: 'old-cmd', args: [] });
        await manager.editMcpServer('editable', { command: 'new-cmd' });
        const servers = manager.listMcpServers();
        expect((servers['editable'] as McpStdioConfig).command).to.equal('new-cmd');
      });

      it('throws when the server does not exist', async () => {
        let threw = false;
        try {
          await manager.editMcpServer('ghost', { command: 'x' });
        } catch (err) {
          threw = true;
          expect((err as Error).message).to.include('ghost');
        }
        expect(threw).to.equal(true);
      });
    });

    describe('removeMcpServer()', () => {
      it('removes an existing server', async () => {
        await manager.addMcpServer('toRemove', { command: 'node', args: [] });
        await manager.removeMcpServer('toRemove');
        expect(manager.listMcpServers()).to.not.have.key('toRemove');
      });

      it('persists the removal to mcp.json', async () => {
        await manager.addMcpServer('gone', { command: 'node', args: [] });
        await manager.removeMcpServer('gone');
        const raw = await readFile(join(configDir, 'mcp.json'), 'utf8');
        expect(JSON.parse(raw).mcpServers).to.not.have.key('gone');
      });

      it('throws when the server does not exist', async () => {
        let threw = false;
        try {
          await manager.removeMcpServer('nope');
        } catch (err) {
          threw = true;
          expect((err as Error).message).to.include('nope');
        }
        expect(threw).to.equal(true);
      });
    });

    describe('listMcpServers()', () => {
      it('returns a shallow copy (not the internal reference)', async () => {
        await manager.addMcpServer('snap', { command: 'node', args: [] });
        const snapshot = manager.listMcpServers();
        delete (snapshot as Record<string, unknown>)['snap'];
        expect(manager.listMcpServers()).to.have.key('snap');
      });
    });

    describe('enabled flag', () => {
      it('persists enabled: false through add and list untouched', async () => {
        await manager.addMcpServer('disabled-srv', {
          command: 'node',
          args: [],
          enabled: false,
        });
        const servers = manager.listMcpServers();
        expect((servers['disabled-srv'] as McpStdioConfig).enabled).to.equal(false);
      });

      it('persists an enabled: false toggle through edit', async () => {
        await manager.addMcpServer('toggle-srv', { command: 'node', args: [] });
        await manager.editMcpServer('toggle-srv', { enabled: false });
        const servers = manager.listMcpServers();
        expect((servers['toggle-srv'] as McpStdioConfig).enabled).to.equal(false);
      });
    });
  });
});
