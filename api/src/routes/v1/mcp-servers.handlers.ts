import { z } from 'zod';
import { testMcpConnection, slugifyServerName } from '@tkottke90/tools-manager';
import type { ToolsManager, McpServerConfig, McpCapabilities } from '@tkottke90/tools-manager';
import { env, type McpToolDefaults, type ToolEntry } from '../../config/env.js';
import { MASK, readConfigYaml, mergeConfigYaml } from './settings.handlers.js';

// ---- HandlerResult (mirrors workspaces.handlers.ts) ---------------------------

export interface HandlerFailure {
  ok: false;
  status: 400 | 404 | 409 | 502;
  error: string;
}

export type HandlerResult<T> = { ok: true; data: T } | HandlerFailure;

function ok<T>(data: T): HandlerResult<T> {
  return { ok: true, data };
}

function notFound(error: string): HandlerFailure {
  return { ok: false, status: 404, error };
}

function badRequest(error: string): HandlerFailure {
  return { ok: false, status: 400, error };
}

function conflict(error: string): HandlerFailure {
  return { ok: false, status: 409, error };
}

function badGateway(error: string): HandlerFailure {
  return { ok: false, status: 502, error };
}

// ---- Validation ----------------------------------------------------------------

const RestartSchema = z.object({
  enabled: z.boolean().optional(),
  maxAttempts: z.number().optional(),
  delayMs: z.number().optional(),
});

const McpStdioConfigSchema = z.object({
  transport: z.literal('stdio').optional(),
  enabled: z.boolean().optional(),
  command: z.string().min(1),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  restart: RestartSchema.optional(),
});

const McpHttpConfigSchema = z.object({
  transport: z.enum(['http', 'sse']),
  enabled: z.boolean().optional(),
  url: z.string().min(1),
  headers: z.record(z.string(), z.string()).optional(),
  reconnect: RestartSchema.optional(),
});

// Full-config validation for POST / — a proper discriminated union.
const McpServerConfigSchema = z.union([McpStdioConfigSchema, McpHttpConfigSchema]);

// PATCH / test bodies are a partial merge over whatever's already stored
// (ToolsManager.editMcpServer does an untyped shallow merge regardless of
// transport), so this is a single permissive object rather than a
// discriminated union `.partial()` (which zod can't express cleanly).
const McpServerPatchSchema = z.object({
  transport: z.enum(['stdio', 'http', 'sse']).optional(),
  enabled: z.boolean().optional(),
  command: z.string().optional(),
  args: z.array(z.string()).optional(),
  env: z.record(z.string(), z.string()).optional(),
  cwd: z.string().optional(),
  restart: RestartSchema.optional(),
  url: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  reconnect: RestartSchema.optional(),
});

type McpServerPatch = z.infer<typeof McpServerPatchSchema>;

const CreateMcpServerSchema = z.object({
  name: z.string().min(1),
  config: McpServerConfigSchema,
});

// ---- Secret masking --------------------------------------------------------------
//
// env (stdio) / headers (http, sse) values are masked/unmasked the same way
// the apiKey field is (MASK/maskApiKey/unmaskApiKey in settings.handlers.ts),
// but per-record-entry rather than per-field: an empty string value is a
// real, intentional value here (e.g. DEBUG=""), not "absent", so it's left
// as-is rather than treated like maskApiKey treats an empty apiKey.

function maskValue(value: string): string {
  return value === '' ? '' : MASK;
}

function unmaskValue(incoming: string, stored: string | undefined): string {
  return incoming === MASK ? (stored ?? incoming) : incoming;
}

function mapSecretRecord(
  record: Record<string, string> | undefined,
  transform: (key: string, value: string) => string,
): Record<string, string> | undefined {
  if (!record) return record;
  return Object.fromEntries(Object.entries(record).map(([k, v]) => [k, transform(k, v)]));
}

// `McpStdioConfig & McpHttpConfig` collapses to `never` (their `transport`
// fields have disjoint literal types), so reading env/headers off either
// shape needs its own small permissive type instead of intersecting the
// two real branded interfaces.
interface McpSecretFields {
  env?: Record<string, string>;
  headers?: Record<string, string>;
}

function maskConfigSecrets(config: McpServerConfig): McpServerConfig {
  const c = config as McpSecretFields;
  return {
    ...config,
    ...(c.env !== undefined ? { env: mapSecretRecord(c.env, (_k, v) => maskValue(v)) } : {}),
    ...(c.headers !== undefined
      ? { headers: mapSecretRecord(c.headers, (_k, v) => maskValue(v)) }
      : {}),
  } as McpServerConfig;
}

function unmaskConfigSecrets(draft: McpServerPatch, stored: McpServerConfig): McpServerPatch {
  const s = stored as McpSecretFields;
  const result: McpServerPatch = { ...draft };
  if (draft.env !== undefined) {
    result.env = mapSecretRecord(draft.env, (k, v) => unmaskValue(v, s.env?.[k]));
  }
  if (draft.headers !== undefined) {
    result.headers = mapSecretRecord(draft.headers, (k, v) => unmaskValue(v, s.headers?.[k]));
  }
  return result;
}

// ---- Handlers --------------------------------------------------------------------

export interface McpServerListItem {
  name: string;
  config: McpServerConfig;
  // Headers whose stored value is a bearer token. Values are masked, so this
  // is how the UI knows to keep showing them as one. Names only.
  bearerHeaders: string[];
}

function bearerHeaderNames(config: McpServerConfig): string[] {
  const headers = (config as McpSecretFields).headers ?? {};
  return Object.keys(headers).filter((name) => /^bearer /i.test(headers[name]!));
}

function toListItem(name: string, config: McpServerConfig): McpServerListItem {
  return { name, config: maskConfigSecrets(config), bearerHeaders: bearerHeaderNames(config) };
}

// The list also carries each server's standing tool default (see
// setMcpToolDefaultsHandler); create/patch keep returning the plain item.
export interface McpServerListEntry extends McpServerListItem {
  toolDefault: { enabled: boolean };
}

export function listMcpServersHandler(
  manager: ToolsManager,
  mcpDefaults: McpToolDefaults = env.mcpToolDefaults,
): HandlerResult<McpServerListEntry[]> {
  const servers = manager.listMcpServers();
  const data = Object.entries(servers).map(([name, config]) => ({
    ...toListItem(name, config),
    toolDefault: { enabled: mcpDefaults[slugifyServerName(name)]?.enabled ?? true },
  }));
  return ok(data);
}

// Called after a successful write so the change takes effect without a
// restart (services/apply-mcp-changes.ts). Receives a deleted server's name.
export type McpChangeListener = (removedServer?: string) => Promise<void>;

const ignoreChange: McpChangeListener = async () => {};

export async function createMcpServerHandler(
  manager: ToolsManager,
  body: unknown,
  onChange: McpChangeListener = ignoreChange,
): Promise<HandlerResult<McpServerListItem>> {
  const parsed = CreateMcpServerSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const { name, config } = parsed.data;
  if (name in manager.listMcpServers()) {
    return conflict(`MCP server "${name}" already exists`);
  }
  await manager.addMcpServer(name, config as McpServerConfig);
  await onChange();
  return ok(toListItem(name, config as McpServerConfig));
}

export async function patchMcpServerHandler(
  manager: ToolsManager,
  name: string,
  body: unknown,
  onChange: McpChangeListener = ignoreChange,
): Promise<HandlerResult<McpServerListItem>> {
  const stored = manager.listMcpServers()[name];
  if (!stored) return notFound(`MCP server "${name}" not found`);

  const parsed = McpServerPatchSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const unmasked = unmaskConfigSecrets(parsed.data, stored);
  await manager.editMcpServer(name, unmasked as Partial<McpServerConfig>);
  await onChange();
  const updated = manager.listMcpServers()[name]!;
  return ok(toListItem(name, updated));
}

export async function deleteMcpServerHandler(
  manager: ToolsManager,
  name: string,
  onChange: McpChangeListener = ignoreChange,
): Promise<HandlerResult<{ deleted: true }>> {
  if (!(name in manager.listMcpServers())) {
    return notFound(`MCP server "${name}" not found`);
  }
  await manager.removeMcpServer(name);
  await onChange(name);
  return ok({ deleted: true });
}

export type TestConnectionData = McpCapabilities;

// testFn is injectable (defaulting to the real testMcpConnection) purely so
// tests can exercise the 200/502 branching without spawning a real MCP
// server or opening a real network connection.
export async function testNewMcpServerHandler(
  body: unknown,
  testFn: (c: McpServerConfig) => Promise<TestConnectionData> = testMcpConnection,
): Promise<HandlerResult<TestConnectionData>> {
  const parsed = McpServerConfigSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(parsed.error.issues.map((i) => i.message).join('; '));
  }
  try {
    const result = await testFn(parsed.data as McpServerConfig);
    return ok(result);
  } catch (err) {
    return badGateway(err instanceof Error ? err.message : String(err));
  }
}

export async function testExistingMcpServerHandler(
  manager: ToolsManager,
  name: string,
  body: unknown,
  testFn: (c: McpServerConfig) => Promise<TestConnectionData> = testMcpConnection,
): Promise<HandlerResult<TestConnectionData>> {
  const stored = manager.listMcpServers()[name];
  if (!stored) return notFound(`MCP server "${name}" not found`);

  const parsed = McpServerPatchSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const unmasked = unmaskConfigSecrets(parsed.data, stored) as McpServerConfig;
  try {
    const result = await testFn(unmasked);
    return ok(result);
  } catch (err) {
    return badGateway(err instanceof Error ? err.message : String(err));
  }
}

// ---- Tool defaults (enable/disable all) -----------------------------------------
//
// design: docs/superpowers/specs/2026-12-14-mcp-server-tool-defaults-design.md

const McpToolDefaultsPatchSchema = z.object({
  enabled: z.boolean(),
  // The bulk action: also drop every explicit tools.<slug>:*.enabled so the
  // new default applies to the whole server, not just to tools with no say.
  resetOverrides: z.boolean().optional(),
});

export interface McpToolDefaultsResult {
  enabled: boolean;
  // How many explicit tools.<id>.enabled values were cleared.
  resetCount: number;
}

// Works on the raw config.yaml (never env.tools, which holds resolved ${VAR}
// values) and does not need the server to be reachable — it only edits config.
// reload() is called after the write so the config-manager singleton serves
// the change on the next read.
export function setMcpToolDefaultsHandler(
  manager: ToolsManager,
  name: string,
  body: unknown,
  configDir: string,
  reload: () => void = () => {},
): HandlerResult<McpToolDefaultsResult> {
  if (!(name in manager.listMcpServers())) {
    return notFound(`MCP server "${name}" not found`);
  }
  const parsed = McpToolDefaultsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return badRequest(parsed.error.issues.map((i) => i.message).join('; '));
  }
  const { enabled, resetOverrides } = parsed.data;
  const slug = slugifyServerName(name);

  const raw = readConfigYaml(configDir);
  const defaults = { ...((raw['mcpToolDefaults'] as McpToolDefaults | undefined) ?? {}) };
  defaults[slug] = { enabled };
  const updates: Record<string, unknown> = { mcpToolDefaults: defaults };

  let resetCount = 0;
  if (resetOverrides) {
    // A slug is hyphen-only, so "<slug>:" can never match another server's
    // tools (a prefix slug like "a" does not match "a-b:...").
    const prefix = `${slug}:`;
    const tools = { ...((raw['tools'] as Record<string, ToolEntry> | undefined) ?? {}) };
    for (const [toolId, entry] of Object.entries(tools)) {
      if (!toolId.startsWith(prefix) || entry?.enabled === undefined) continue;
      const rest = { ...entry };
      delete rest.enabled;
      resetCount++;
      if (Object.keys(rest).length === 0) delete tools[toolId];
      else tools[toolId] = rest;
    }
    if (resetCount > 0) updates['tools'] = tools;
  }

  mergeConfigYaml(configDir, updates);
  reload();
  return ok({ enabled, resetCount });
}
