import type { ToolsManager } from '@tkottke90/tools-manager';
import { syncMcpToolStatus } from '../agents/mcp-tool-status.js';
import { getToolSettingsStore, type ToolSettingsStore } from './tool-settings-store.js';
import { logger } from '../config/logger.js';

export interface ApplyMcpChangesOptions {
  // Name of a server that was just deleted. Its rows go even when it was the
  // last one, which the store's orphan sweep deliberately leaves alone.
  removedServer?: string;
  // Drops cached agents, which hold the previous tool set.
  invalidateAgents?: () => void;
  store?: ToolSettingsStore;
}

// Makes an MCP config change visible without a restart: reconnect, reconcile
// the tool list, then drop cached agents. A server that can't be reached never
// fails the change itself.
export async function applyMcpChanges(
  manager: ToolsManager,
  { removedServer, invalidateAgents, store }: ApplyMcpChangesOptions = {},
): Promise<void> {
  try {
    await manager.refreshMcpTools();
  } catch (err) {
    logger.warn('MCP refresh failed', { err: err instanceof Error ? err.message : String(err) });
  }
  const settings = store ?? getToolSettingsStore();
  if (removedServer) settings.deleteMcpServerRows(removedServer);
  syncMcpToolStatus(manager, settings);
  invalidateAgents?.();
}
