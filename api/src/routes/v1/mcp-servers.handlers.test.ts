import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import yaml from 'yaml';
import { ToolsManager } from '@tkottke90/tools-manager';
import type { McpStdioConfig } from '@tkottke90/tools-manager';
import {
  listMcpServersHandler,
  createMcpServerHandler,
  patchMcpServerHandler,
  deleteMcpServerHandler,
  testNewMcpServerHandler,
  testExistingMcpServerHandler,
  setMcpToolDefaultsHandler,
} from './mcp-servers.handlers.js';

const MASK = '****';

describe('routes/v1/mcp-servers.handlers', () => {
  let manager: ToolsManager;
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'mcp-servers-handlers-test-'));
    manager = new ToolsManager({ configDir: dir });
    await manager.boot();
  });

  afterEach(async () => {
    await manager.close();
    rmSync(dir, { recursive: true, force: true });
  });

  describe('listMcpServersHandler()', () => {
    it('returns an empty list when no servers are configured', () => {
      const result = listMcpServersHandler(manager);
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data).to.deep.equal([]);
    });

    it('masks env values in the returned config', async () => {
      await manager.addMcpServer('srv', {
        command: 'node',
        args: [],
        env: { API_KEY: 'super-secret' },
      });
      const result = listMcpServersHandler(manager);
      expect(result.ok).to.equal(true);
      if (result.ok) {
        const config = result.data[0]!.config as McpStdioConfig;
        expect(config.env?.['API_KEY']).to.equal(MASK);
      }
    });

    it('reports toolDefault.enabled as true when no default is configured [unit]', async () => {
      await manager.addMcpServer('srv', { command: 'node', args: [] });
      const result = listMcpServersHandler(manager, {});
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data[0]!.toolDefault).to.deep.equal({ enabled: true });
    });

    it("reports a server's configured toolDefault, keyed by its slug [unit]", async () => {
      await manager.addMcpServer('Home Notes', { command: 'node', args: [] });
      await manager.addMcpServer('other', { command: 'node', args: [] });
      const result = listMcpServersHandler(manager, { 'home-notes': { enabled: false } });
      expect(result.ok).to.equal(true);
      if (result.ok) {
        const byName = Object.fromEntries(result.data.map((s) => [s.name, s.toolDefault.enabled]));
        expect(byName).to.deep.equal({ 'Home Notes': false, other: true });
      }
    });

    it('leaves an empty-string env value unmasked', async () => {
      await manager.addMcpServer('srv', { command: 'node', args: [], env: { DEBUG: '' } });
      const result = listMcpServersHandler(manager);
      expect(result.ok).to.equal(true);
      if (result.ok) {
        const config = result.data[0]!.config as McpStdioConfig;
        expect(config.env?.['DEBUG']).to.equal('');
      }
    });
  });

  describe('bearerHeaders', () => {
    it('names bearer headers without exposing their values [unit]', async () => {
      await manager.addMcpServer('srv', {
        transport: 'http',
        url: 'https://example.com/mcp',
        headers: { Authorization: 'Bearer s3cret', 'X-Basic': 'Basic abc' },
      });
      const result = listMcpServersHandler(manager, {});
      expect(result.ok).to.equal(true);
      if (result.ok) {
        expect(result.data[0]!.bearerHeaders).to.deep.equal(['Authorization']);
        expect(JSON.stringify(result.data)).to.not.include('s3cret');
      }
    });
  });

  describe('applying changes', () => {
    const stdio = { command: 'node', args: [] };

    it('notifies after create and patch [orchestration]', async () => {
      let calls = 0;
      const onChange = async () => void calls++;
      await createMcpServerHandler(manager, { name: 'srv', config: stdio }, onChange);
      await patchMcpServerHandler(manager, 'srv', { enabled: false }, onChange);
      expect(calls).to.equal(2);
    });

    it('notifies with the removed server name after delete [orchestration]', async () => {
      await manager.addMcpServer('srv', stdio);
      let removed: string | undefined;
      await deleteMcpServerHandler(manager, 'srv', async (name) => void (removed = name));
      expect(removed).to.equal('srv');
    });

    it('does not notify when the request is rejected [unit]', async () => {
      let calls = 0;
      await createMcpServerHandler(manager, { name: '' }, async () => void calls++);
      expect(calls).to.equal(0);
    });
  });

  describe('createMcpServerHandler()', () => {
    it('creates a server and returns it with secrets masked', async () => {
      const result = await createMcpServerHandler(manager, {
        name: 'srv',
        config: { command: 'node', args: [], env: { TOKEN: 'abc' } },
      });
      expect(result.ok).to.equal(true);
      if (result.ok) {
        expect(result.data.name).to.equal('srv');
        expect((result.data.config as McpStdioConfig).env?.['TOKEN']).to.equal(MASK);
      }
      expect(manager.listMcpServers()).to.have.key('srv');
    });

    it('returns 400 when command is missing for a stdio config', async () => {
      const result = await createMcpServerHandler(manager, {
        name: 'srv',
        config: { args: [] },
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });

    it('returns 400 when url is missing for an http config', async () => {
      const result = await createMcpServerHandler(manager, {
        name: 'srv',
        config: { transport: 'http' },
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });

    it('returns 409 when the name already exists', async () => {
      await manager.addMcpServer('dup', { command: 'node', args: [] });
      const result = await createMcpServerHandler(manager, {
        name: 'dup',
        config: { command: 'node', args: [] },
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(409);
    });
  });

  describe('patchMcpServerHandler()', () => {
    it('returns 404 when the server does not exist', async () => {
      const result = await patchMcpServerHandler(manager, 'ghost', { enabled: false });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('applies a plain field change', async () => {
      await manager.addMcpServer('srv', { command: 'node', args: [] });
      const result = await patchMcpServerHandler(manager, 'srv', { enabled: false });
      expect(result.ok).to.equal(true);
      const stored = manager.listMcpServers()['srv'] as McpStdioConfig;
      expect(stored.enabled).to.equal(false);
    });

    it('keeps the stored secret when the incoming value is still the mask', async () => {
      await manager.addMcpServer('srv', {
        command: 'node',
        args: [],
        env: { API_KEY: 'real-secret' },
      });
      const result = await patchMcpServerHandler(manager, 'srv', {
        env: { API_KEY: MASK },
        enabled: false,
      });
      expect(result.ok).to.equal(true);
      const stored = manager.listMcpServers()['srv'] as McpStdioConfig;
      expect(stored.env?.['API_KEY']).to.equal('real-secret');
      expect(stored.enabled).to.equal(false);
    });

    it('overwrites the stored secret when a real new value is sent', async () => {
      await manager.addMcpServer('srv', {
        command: 'node',
        args: [],
        env: { API_KEY: 'old-secret' },
      });
      await patchMcpServerHandler(manager, 'srv', { env: { API_KEY: 'new-secret' } });
      const stored = manager.listMcpServers()['srv'] as McpStdioConfig;
      expect(stored.env?.['API_KEY']).to.equal('new-secret');
    });
  });

  describe('deleteMcpServerHandler()', () => {
    it('removes an existing server', async () => {
      await manager.addMcpServer('srv', { command: 'node', args: [] });
      const result = await deleteMcpServerHandler(manager, 'srv');
      expect(result.ok).to.equal(true);
      expect(manager.listMcpServers()).to.not.have.key('srv');
    });

    it('returns 404 when the server does not exist', async () => {
      const result = await deleteMcpServerHandler(manager, 'ghost');
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });
  });

  describe('testNewMcpServerHandler()', () => {
    it('returns 200 with capabilities data when the probe succeeds', async () => {
      const capabilities = {
        tools: [{ name: 'a', description: 'tool a' }],
        resources: [{ uri: 'file:///x', name: 'x' }],
        resourceTemplates: [],
      };
      const result = await testNewMcpServerHandler(
        { command: 'node', args: [] },
        async () => capabilities,
      );
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data).to.deep.equal(capabilities);
    });

    it('returns 502 when the probe fails', async () => {
      const result = await testNewMcpServerHandler({ command: 'node', args: [] }, async () => {
        throw new Error('connection refused');
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) {
        expect(result.status).to.equal(502);
        expect(result.error).to.include('connection refused');
      }
    });

    it('returns 400 for an invalid draft config', async () => {
      const result = await testNewMcpServerHandler({ args: [] }, async () => ({
        tools: [],
        resources: [],
        resourceTemplates: [],
      }));
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(400);
    });
  });

  describe('testExistingMcpServerHandler()', () => {
    it('returns 404 before ever calling the test function for an unknown name', async () => {
      let called = false;
      const result = await testExistingMcpServerHandler(manager, 'ghost', {}, async () => {
        called = true;
        return { tools: [], resources: [], resourceTemplates: [] };
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
      expect(called).to.equal(false);
    });

    it('unmasks the stored secret before probing', async () => {
      await manager.addMcpServer('srv', {
        command: 'node',
        args: [],
        env: { API_KEY: 'real-secret' },
      });
      let seenValue: string | undefined;
      const result = await testExistingMcpServerHandler(
        manager,
        'srv',
        { env: { API_KEY: MASK } },
        async (config) => {
          seenValue = (config as McpStdioConfig).env?.['API_KEY'];
          return {
            tools: [{ name: 'x', description: 'tool x' }],
            resources: [],
            resourceTemplates: [],
          };
        },
      );
      expect(result.ok).to.equal(true);
      expect(seenValue).to.equal('real-secret');
    });

    it('returns 502 when the probe fails', async () => {
      await manager.addMcpServer('srv', { command: 'node', args: [] });
      const result = await testExistingMcpServerHandler(manager, 'srv', {}, async () => {
        throw new Error('timed out');
      });
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(502);
    });
  });

  describe('setMcpToolDefaultsHandler()', () => {
    let configDir: string;

    beforeEach(async () => {
      configDir = mkdtempSync(join(tmpdir(), 'mcp-tool-defaults-config-'));
      await manager.addMcpServer('srv', { command: 'node', args: [] });
    });

    afterEach(() => {
      rmSync(configDir, { recursive: true, force: true });
    });

    function writeConfig(config: Record<string, unknown>): void {
      writeFileSync(join(configDir, 'config.yaml'), yaml.stringify(config), 'utf8');
    }

    function readConfig(): Record<string, unknown> {
      return yaml.parse(readFileSync(join(configDir, 'config.yaml'), 'utf8')) as Record<
        string,
        unknown
      >;
    }

    it('returns 404 for a server that is not configured [unit]', () => {
      const result = setMcpToolDefaultsHandler(manager, 'ghost', { enabled: false }, configDir);
      expect(result.ok).to.equal(false);
      if (!result.ok) expect(result.status).to.equal(404);
    });

    it('returns 400 when enabled is missing or not a boolean, and writes nothing [unit]', () => {
      for (const body of [{}, { enabled: 'no' }, null]) {
        const result = setMcpToolDefaultsHandler(manager, 'srv', body, configDir);
        expect(result.ok).to.equal(false);
        if (!result.ok) expect(result.status).to.equal(400);
      }
      expect(() => readFileSync(join(configDir, 'config.yaml'), 'utf8')).to.throw();
    });

    it('the standing switch writes only the server default and leaves tool overrides alone [unit]', () => {
      writeConfig({ tools: { 'srv:read': { enabled: true, instructions: 'be careful' } } });
      const result = setMcpToolDefaultsHandler(manager, 'srv', { enabled: false }, configDir);
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data).to.deep.equal({ enabled: false, resetCount: 0 });
      expect(readConfig()).to.deep.equal({
        tools: { 'srv:read': { enabled: true, instructions: 'be careful' } },
        mcpToolDefaults: { srv: { enabled: false } },
      });
    });

    it('the bulk action clears only enabled, keeping every other tool field [unit]', () => {
      writeConfig({
        tools: {
          'srv:read': { enabled: true, cacheable: true, instructions: 'x' },
          'srv:write': { enabled: false, cacheTtlMs: 1000 },
        },
      });
      const result = setMcpToolDefaultsHandler(
        manager,
        'srv',
        { enabled: false, resetOverrides: true },
        configDir,
      );
      expect(result.ok).to.equal(true);
      expect(readConfig()['tools']).to.deep.equal({
        'srv:read': { cacheable: true, instructions: 'x' },
        'srv:write': { cacheTtlMs: 1000 },
      });
    });

    it('the bulk action removes a tool entry that held only enabled [unit]', () => {
      writeConfig({ tools: { 'srv:read': { enabled: true }, 'srv:write': { enabled: false } } });
      setMcpToolDefaultsHandler(manager, 'srv', { enabled: true, resetOverrides: true }, configDir);
      expect(readConfig()['tools']).to.deep.equal({});
    });

    it('resetCount counts only the cleared enabled values, not untouched entries [unit]', () => {
      writeConfig({
        tools: {
          'srv:a': { enabled: true },
          'srv:b': { enabled: false },
          'srv:c': { instructions: 'no enabled here' },
        },
      });
      const result = setMcpToolDefaultsHandler(
        manager,
        'srv',
        { enabled: false, resetOverrides: true },
        configDir,
      );
      expect(result.ok).to.equal(true);
      if (result.ok) expect(result.data.resetCount).to.equal(2);
    });

    it("the bulk action leaves other servers' tools and defaults untouched, even a longer slug sharing the prefix [unit]", async () => {
      await manager.addMcpServer('srv-prod', { command: 'node', args: [] });
      writeConfig({
        tools: {
          'srv:read': { enabled: true },
          'srv-prod:read': { enabled: true },
          'other:read': { enabled: false },
          web_fetch: { enabled: false },
        },
        mcpToolDefaults: { 'srv-prod': { enabled: false } },
      });
      setMcpToolDefaultsHandler(
        manager,
        'srv',
        { enabled: false, resetOverrides: true },
        configDir,
      );
      expect(readConfig()).to.deep.equal({
        tools: {
          'srv-prod:read': { enabled: true },
          'other:read': { enabled: false },
          web_fetch: { enabled: false },
        },
        mcpToolDefaults: { 'srv-prod': { enabled: false }, srv: { enabled: false } },
      });
    });

    it('keeps ${VAR} lookups in the config unresolved when it rewrites tools [unit]', () => {
      writeConfig({
        tools: {
          shell_exec: { env: { GH_TOKEN: '${GH_TOKEN}' } },
          'srv:read': { enabled: true, instructions: 'x' },
        },
      });
      setMcpToolDefaultsHandler(
        manager,
        'srv',
        { enabled: false, resetOverrides: true },
        configDir,
      );
      const tools = readConfig()['tools'] as Record<string, unknown>;
      expect(tools['shell_exec']).to.deep.equal({ env: { GH_TOKEN: '${GH_TOKEN}' } });
    });

    it('calls reload only after the config has been written [orchestration]', () => {
      let seenOnReload: unknown;
      setMcpToolDefaultsHandler(manager, 'srv', { enabled: false }, configDir, () => {
        seenOnReload = readConfig()['mcpToolDefaults'];
      });
      expect(seenOnReload).to.deep.equal({ srv: { enabled: false } });
    });
  });
});
