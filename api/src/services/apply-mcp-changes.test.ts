import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { ToolsManager } from '@tkottke90/tools-manager';
import { applyMcpChanges } from './apply-mcp-changes.js';
import type { ToolSettingsStore } from './tool-settings-store.js';

function harness(refresh: () => Promise<void> = async () => {}) {
  const events: string[] = [];
  const manager = {
    refreshMcpTools: async () => {
      events.push('refresh');
      await refresh();
    },
    getMcpServerStatuses: () => new Map(),
    listMcpServers: () => ({}),
    list: () => [],
  } as unknown as ToolsManager;
  const store = {
    deleteMcpServerRows: (name: string) => events.push(`delete ${name}`),
    recordMcpDiscoveryResult: () => events.push('record'),
  } as unknown as ToolSettingsStore;
  const invalidateAgents = () => events.push('invalidate');
  return { events, manager, store, invalidateAgents };
}

describe('services/apply-mcp-changes', () => {
  it('refreshes, reconciles, then drops cached agents [orchestration]', async () => {
    const h = harness();
    await applyMcpChanges(h.manager, h);
    expect(h.events).to.deep.equal(['refresh', 'record', 'invalidate']);
  });

  it("deletes a removed server's rows [orchestration]", async () => {
    const h = harness();
    await applyMcpChanges(h.manager, { ...h, removedServer: 'gone' });
    expect(h.events).to.include('delete gone');
  });

  it('still reconciles and invalidates when the refresh fails [unit]', async () => {
    const h = harness(async () => {
      throw new Error('boom');
    });
    await applyMcpChanges(h.manager, h);
    expect(h.events).to.deep.equal(['refresh', 'record', 'invalidate']);
  });
});
