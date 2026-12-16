export interface SkillFrontmatter {
  name: string;
  description: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, string>;
  'allowed-tools'?: string; // parsed and stored as-is; enforcement deferred until tools-manager is built
  // Comma-separated tool names (built-in names or MCP display ids, e.g.
  // "create_workspace,n8n:workflow_search") this skill gates — the
  // additive Skill-Gated Tools mechanism, not a restriction. Deliberately
  // not `allowed-tools`: that field's ecosystem-standard meaning is
  // restrictive ("only these tools may be used"), while this one unlocks
  // extra tools on top of the normal set. See GLOSSARY.md § Skill
  // Invocation & Runtime Access, Skill Tools Field.
  tools?: string;
}

export interface Skill {
  name: string;
  slashCommand: string;
  enabled: boolean;
  path: string;
  frontmatter: SkillFrontmatter;
  body: string;
  scripts: Record<string, string>; // basename → absolute filepath; use readFile() for content
  references: Record<string, string>; // basename → absolute filepath; use readFile() for content
}

export interface SkillSummary {
  name: string;
  description: string;
  slashCommand: string;
  enabled: boolean;
  largeDesc: boolean; // true when description.length > DESCRIPTION_MAX (1024)
  source: string; // label of the manager that owns the skill ('global' for a root manager)
  overrides?: boolean; // true on a child manager's skill that shadows a same-named parent skill
  tools?: string; // mirrors SkillFrontmatter.tools — lets callers read gating without a full load()
}

export type SkipReason = 'invalid-frontmatter' | 'name-mismatch' | 'reserved';

export interface SkippedSkill {
  dir: string; // directory name under the manager's root
  reason: SkipReason;
  detail?: string; // validation message for invalid-frontmatter
}

export interface BootResult {
  skipped: SkippedSkill[];
}

export interface CreateSkillInput {
  name: string;
  description: string;
  body: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, string>;
  allowedTools?: string;
  tools?: string;
}

export interface EditSkillInput {
  description?: string;
  body?: string;
  license?: string;
  compatibility?: string;
  metadata?: Record<string, string>;
  allowedTools?: string;
  tools?: string;
  enabled?: boolean;
}

export interface ScriptResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

// Result of SkillsManager.inspect() — a raw, non-throwing read of a named
// skill's SKILL.md directly off disk, independent of boot()'s cache. Unlike
// load()/lookup() (which only resolve a name already in the cache, i.e. a
// skill that already passed validation), inspect() exists specifically to
// reach a skill broken enough to have failed boot() validation, so repair
// has something to work from. `issue` is a single string, not a list:
// validateFrontmatter throws on the first problem it finds rather than
// collecting every one, so repair is inherently iterative.
export interface SkillInspection {
  exists: boolean;
  raw?: string;
  frontmatter?: SkillFrontmatter;
  body?: string;
  scripts?: Record<string, string>;
  references?: Record<string, string>;
  nameMismatch?: boolean;
  issue?: string;
}

// ── Output quality eval types ──────────────────────────────────────────

// A condition on one argument of a tool call: the argument named `name`
// must contain `contains` (string match on its JSON text).
export interface EvalToolArgCondition {
  name: string;
  contains: string;
}

// A typed, code-scored Check on a skill case (GLOSSARY.md: Check). Statements
// are the plain `assertions` strings and are judged by a Judge; these kinds
// need no Judge. One shape per kind, discriminated on `kind`, so each kind
// keeps its own honest fields.
export type EvalCheck =
  | { kind: 'contains'; text: string }
  | { kind: 'not_contains'; text: string }
  | { kind: 'calls_tool'; tool: string; arg?: EvalToolArgCondition }
  | { kind: 'not_calls_tool'; tool: string }
  | { kind: 'matches'; pattern: string };

export interface EvalCase {
  id: number | string;
  prompt: string;
  expected_output: string;
  files?: string[]; // relative paths to input files (under evals/files/)
  assertions?: string[]; // Statements: plain sentences about the output, judged by a Judge
  checks?: EvalCheck[]; // typed Checks scored in code, no Judge needed
}

export interface EvalSuite {
  skill_name: string;
  evals: EvalCase[];
}

export interface AssertionResult {
  text: string;
  passed: boolean;
  evidence: string; // quote or reference to output; required even for PASS
}

export interface GradingResult {
  assertion_results: AssertionResult[];
  summary: {
    passed: number;
    failed: number;
    total: number;
    pass_rate: number; // passed / total
  };
}

export interface TimingData {
  total_tokens: number;
  duration_ms: number;
}

export interface RunStats {
  pass_rate: { mean: number; stddev: number };
  time_seconds: { mean: number; stddev: number };
  tokens: { mean: number; stddev: number };
}

export interface BenchmarkResult {
  run_summary: {
    with_skill: RunStats;
    without_skill: RunStats;
    delta: {
      pass_rate: number;
      time_seconds: number;
      tokens: number;
    };
  };
}

// ── Description trigger eval types ────────────────────────────────────

export interface EvalQuery {
  query: string;
  should_trigger: boolean;
}

export interface EvalQuerySplit {
  train: EvalQuery[];
  validation: EvalQuery[];
}
