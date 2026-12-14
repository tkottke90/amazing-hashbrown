// Validation of the `config.yaml` snippets in the public Docs Pages (docs-site/content/docs).
// A snippet is every ```yaml fence under an `#### In config.yaml` heading; a fence marked
// ```yaml skip is illustrative and not checked. Each top-level key is checked against the same
// Zod schema the API loads that section with, so a doc cannot teach a key the app rejects.

import { z } from 'zod';
import { parse } from 'yaml';
import {
  AfterAgentSchema,
  AgentSchema,
  AnyProviderSchema,
  ArtifactGcSchema,
  ChatSchema,
  CostEntrySchema,
  DatabaseSchema,
  EmbeddingsSchema,
  FavoriteModelSchema,
  McpToolDefaultsSchema,
  ObservabilitySchema,
  SkillsConfigSchema,
  TaskBoardSchema,
  TaskCreationSchema,
  TelemetrySchema,
  ToolsConfigSchema,
  UpdatesSchema,
  WorkspacesSchema,
} from '../config/env.js';

/** Top-level keys whose value is a list, each element validated by this schema. */
const LIST_SCHEMAS: Record<string, z.ZodTypeAny> = {
  providers: AnyProviderSchema,
  favoriteModels: FavoriteModelSchema,
};

/** Top-level keys whose whole value is validated by one schema. */
const SECTION_SCHEMAS: Record<string, z.ZodTypeAny> = {
  afterAgent: AfterAgentSchema,
  agent: AgentSchema,
  artifactGc: ArtifactGcSchema,
  chat: ChatSchema,
  costs: z.record(z.string(), CostEntrySchema),
  database: DatabaseSchema,
  embeddings: EmbeddingsSchema,
  mcpToolDefaults: McpToolDefaultsSchema,
  observability: ObservabilitySchema,
  skills: SkillsConfigSchema,
  taskBoard: TaskBoardSchema,
  taskCreation: TaskCreationSchema,
  telemetry: TelemetrySchema,
  tools: ToolsConfigSchema,
  updates: UpdatesSchema,
  workspaces: WorkspacesSchema,
};

/**
 * Top-level keys the config reads as a plain scalar (a name, a level, a path). They have no
 * schema to check against, so they are accepted when the value is a string or number. A key that
 * is in neither table is reported, so a new section cannot go unchecked without anyone noticing.
 */
const SCALAR_KEYS = new Set([
  'artifactRoot',
  'dashboardRoot',
  'defaultProvider',
  'logLevel',
  'mcpConfigDir',
  'port',
  'projectsRoot',
  'skillsRoot',
  'tempProjectsRoot',
  'timezone',
  'wikiRoot',
]);

export interface ConfigSnippet {
  /** Page path relative to content/docs. */
  file: string;
  /** 1-based line of the opening fence. */
  line: number;
  text: string;
}

/** Every checked ```yaml fence under an `#### In config.yaml` heading. */
export function extractConfigSnippets(file: string, markdown: string): ConfigSnippet[] {
  const snippets: ConfigSnippet[] = [];
  const lines = markdown.split('\n');
  let inConfigTab = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = /^```(\S*)\s*(\S*)/.exec(line);
    if (fence) {
      const closing = lines.findIndex((l, j) => j > i && /^```\s*$/.test(l));
      const end = closing === -1 ? lines.length : closing;
      if (inConfigTab && fence[1] === 'yaml' && fence[2] !== 'skip') {
        snippets.push({ file, line: i + 1, text: lines.slice(i + 1, end).join('\n') });
      }
      i = end;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) inConfigTab = heading[1] === '####' && heading[2]!.trim() === 'In config.yaml';
  }
  return snippets;
}

/** Keys present in `input` that `parsed` (the schema's output) dropped: the schema does not know them. */
function droppedKeys(input: unknown, parsed: unknown, path: string): string[] {
  if (Array.isArray(input) && Array.isArray(parsed)) {
    return input.flatMap((item, index) => droppedKeys(item, parsed[index], `${path}[${index}]`));
  }
  if (isRecord(input) && isRecord(parsed)) {
    return Object.keys(input).flatMap((key) =>
      key in parsed ? droppedKeys(input[key], parsed[key], `${path}.${key}`) : [`${path}.${key}`],
    );
  }
  return [];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function check(schema: z.ZodTypeAny, value: unknown, path: string): string[] {
  const result = schema.safeParse(value);
  if (!result.success) {
    return result.error.issues.map(
      (issue) => `${path}${issue.path.map((p) => `.${String(p)}`).join('')}: ${issue.message}`,
    );
  }
  // Zod drops unknown keys silently; a doc that names one has a typo or a removed option.
  return droppedKeys(value, result.data, path).map((key) => `${key}: not a known option`);
}

/** Problems with one config.yaml snippet, as readable strings. Empty when it is valid. */
export function validateConfigSnippet(text: string): string[] {
  let doc: unknown;
  try {
    doc = parse(text);
  } catch (err) {
    return [`not valid YAML: ${(err as Error).message}`];
  }
  if (!isRecord(doc)) return ['must be a mapping of top-level config keys'];

  return Object.entries(doc).flatMap(([key, value]) => {
    if (key in LIST_SCHEMAS) {
      if (!Array.isArray(value)) return [`${key}: must be a list`];
      return value.flatMap((item, index) => check(LIST_SCHEMAS[key]!, item, `${key}[${index}]`));
    }
    if (key in SECTION_SCHEMAS) return check(SECTION_SCHEMAS[key]!, value, key);
    if (SCALAR_KEYS.has(key)) {
      return typeof value === 'string' || typeof value === 'number'
        ? []
        : [`${key}: must be a string or number`];
    }
    return [`${key}: not a known top-level config key`];
  });
}
