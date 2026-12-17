import type { BaseChatModel, BindToolsInput } from '@langchain/core/language_models/chat_models';
import type { Embeddings } from '@langchain/core/embeddings';
import { tool } from '@langchain/core/tools';
import { z } from 'zod';
import {
  HumanMessage,
  AIMessage,
  ToolMessage,
  SystemMessage,
  type BaseMessage,
} from '@langchain/core/messages';
import { loadSuite, type SuiteLoaderConfig } from './loader.js';
import { runDeterministic } from './executors/deterministic.js';
import { runSemantic } from './executors/semantic.js';
import { runLlmJudge } from './executors/llm-judge.js';
import { runRubricJudge } from './executors/rubric-judge.js';
import { runStructured } from './executors/structured.js';
import { runToolCall, type InvokedToolCall } from './executors/tool-call.js';
import { runToolSequence } from './executors/tool-sequence.js';
import {
  detectArgumentsOnlyToolCall,
  detectMalformedToolCall,
  detectProseQuestion,
} from './malformed-tool-call.js';
import { detectUnregisteredToolCalls, findUnknownExpectedTools } from './unregistered-tool-call.js';
import { runHumanSkipped, runHumanPending, runHumanInteractive } from './executors/human.js';
import type {
  EvalRun,
  ScenarioResult,
  Suite,
  Scenario,
  DeterministicScenario,
  SemanticScenario,
  LlmJudgeScenario,
  StructuredScenario,
  ToolCallScenario,
  ToolSequenceScenario,
  GatedMcpTool,
  HumanScenario,
  ToolTurn,
  StepResult,
  ConversationEntry,
  DeterministicStepAssert,
  LlmJudgeStepAssert,
  ToolSequenceStepAssert,
} from './schemas.js';
import type { EvaluationsStore } from './store.js';
import { extractUsage, type TokenUsage } from './usage.js';

// Structural, framework-agnostic shapes for the two production
// Skill-Gated Tools middleware hooks (api/src/agents/skill-expansion.
// middleware.ts and skill-gated-tools.middleware.ts) — deliberately NOT
// imported from `langchain` (the package their real factory/return types
// live in), since this package only peer-depends on @langchain/core, not
// langchain itself. Each interface describes only the exact call shape
// runner.ts uses; the caller (bin/eval.ts) bridges its real, richer-typed
// middleware instances into these with an explicit, one-line `as unknown
// as` cast at the single point they're constructed — see
// docs/superpowers/specs/2026-08-27-skill-gated-tools-hardening-design.md.
// Verified safe against the real hook bodies: beforeAgent only ever reads
// state.messages, and wrapModelCall only ever reads request.state.
// activeSkill/request.tools and forwards whatever the handler returns
// untouched — neither touches anything outside the shape described here.
export interface SkillExpansionMiddlewareLike {
  beforeAgent: (state: {
    messages: BaseMessage[];
  }) => Promise<{ messages: BaseMessage[]; activeSkill?: string | null } | undefined>;
}

export interface SkillGatedToolsMiddlewareLike {
  wrapModelCall: (
    request: { tools: BindToolsInput[]; state: { activeSkill: string | null } },
    handler: (request: { tools: BindToolsInput[] }) => Promise<unknown>,
  ) => Promise<unknown>;
}

// Bridges the real createSkillGatedMcpToolsMiddleware (api/src/agents/
// skill-gated-mcp-tools.middleware.ts) — the add-only MCP half of
// Skill-Gated Tools (issue #409/#431). Unlike SkillExpansionMiddlewareLike/
// SkillGatedToolsMiddlewareLike/ToolSyntaxMiddlewareLike above (one real
// instance built once per run, against the real evalSkillsManager/
// env.tools), this middleware's *registration* is scenario-specific — its
// tool candidates and skill→tool mapping come from each scenario's own
// gatedMcpTools field (see schemas.ts), not a run-wide fixture. So
// RunConfig takes the FACTORY function itself, called fresh per scenario by
// resolveGatedMcpTools below, rather than a pre-built instance. The
// returned middleware's wrapModelCall shape is identical to
// SkillGatedToolsMiddlewareLike's (filtering and adding differ only in what
// the handler is called with, not the type) — reused, not duplicated.
export interface SkillGatedMcpToolsMiddlewareFactoryLike {
  (
    mcpTools: BindToolsInput[],
    getSkills: () => { list: () => Array<{ name: string; tools?: string }> },
    getToolsConfig: () => Record<string, { enabled?: boolean }>,
  ): SkillGatedToolsMiddlewareLike;
}

// Structural shape of the real production tool-syntax.middleware.ts's
// beforeAgent hook (api/src/agents/middleware/tool-syntax.middleware.ts),
// same reasoning as the two interfaces above: this package only
// peer-depends on @langchain/core, so the caller (bin/eval.ts) bridges the
// real instance in with an `as unknown as` cast. Verified safe against the
// real hook body: it only ever reads state.messages and never mutates it,
// returning either {requestedToolIds} or undefined — notably NOT
// {messages, ...} like SkillExpansionMiddlewareLike above, since this hook
// never touches message content, only reads it.
export interface ToolSyntaxMiddlewareLike {
  beforeAgent: (state: {
    messages: BaseMessage[];
  }) => Promise<{ requestedToolIds?: string[] } | undefined>;
}

export interface RunConfig {
  suiteId: string;
  model: BaseChatModel;
  modelId: string;
  judgeModel: BaseChatModel;
  judgeModelId: string;
  embeddings?: Embeddings;
  tools?: BindToolsInput[];
  /** Prepended as a SystemMessage ahead of every scenario type's model call
   * (see withSystemPrompt) — undefined when the suite opted out via
   * appliesHarnessSystemPrompt: false. */
  systemPrompt?: string;
  /** Gates tool-scoped sections out of systemPrompt for a scenario's actual
   * bound-tool set (issue #154) — called, when set, in the tool-call/
   * tool-sequence branches of executeScenario right before withSystemPrompt,
   * with the ids of the tools that scenario actually ends up bound to
   * (post-excludeTools/gated-skill resolution). Injected as a plain function
   * rather than imported directly, like skillExpansionMiddleware/
   * skillGatedToolsMiddleware below — this package has no dependency on the
   * app that owns the real section-to-tool mapping (api/src/agents/
   * system-prompt.ts's filterHarnessSections), and shouldn't gain one just
   * to support this. Callers that don't set it (or don't set systemPrompt at
   * all) get today's unfiltered behavior unchanged. */
  filterHarnessSections?: (prompt: string, availableToolIds: Set<string>) => string;
  /** Detects `#tool-name` tokens in a scenario's literal, pre-expansion
   * authored text (issue #172) — same split as filterHarnessSections above:
   * this package has no dependency on the app that owns the real
   * implementation (api/src/agents/tool-syntax.ts's extractRequestedToolIds),
   * so it's injected as a plain function. This is now only the FALLBACK path
   * for a scenario with no `gatedSkill` set (no skill-expansion ever runs for
   * those, so the scenario's own text genuinely IS the latest human message).
   * A `gatedSkill` scenario instead goes through toolSyntaxMiddleware below,
   * scanning the real post-expansion message — see resolveRequestedToolIds.
   * Confirmed via real eval transcripts that scanning the pre-expansion text
   * for a `gatedSkill` scenario misses any #token embedded in the skill's
   * own expanded body (e.g. default-skills.ts's create-skill entry), which
   * is exactly the case toolSyntaxMiddleware exists to cover correctly. */
  extractRequestedToolIds?: (content: string) => string[];
  /** Turns detected requested tool ids into <required-tool> instruction
   * blocks (issue #172), scoped to a scenario's actual bound-tool set the
   * same way filterHarnessSections is — same source
   * (api/src/agents/tool-syntax.ts's buildRequiredToolBlocks), same
   * plain-function injection reasoning. Requires extractRequestedToolIds to
   * also be set; either can be omitted independently to opt out. */
  buildRequiredToolBlocks?: (requestedToolIds: string[], availableToolIds: Set<string>) => string[];
  suitePaths: SuiteLoaderConfig;
  resultPath: string;
  ci?: boolean;
  noHtml?: boolean;
  store?: EvaluationsStore;
  /** Real production skillExpansionMiddleware. Required whenever any
   * scenario in the run sets `gatedSkill` — see the tool-call/tool-sequence
   * branches of executeScenario, which throw a clear error rather than
   * silently skipping gating if a gatedSkill scenario runs without it. */
  skillExpansionMiddleware?: SkillExpansionMiddlewareLike;
  /** Real production skillGatedToolsMiddleware. Same requirement as
   * skillExpansionMiddleware above. */
  skillGatedToolsMiddleware?: SkillGatedToolsMiddlewareLike;
  /** Real production tool-syntax.middleware.ts, bridged in the same way as
   * the two middlewares above. Required whenever a `gatedSkill` scenario
   * also has buildRequiredToolBlocks configured (i.e. the #tool-name
   * feature is opted into for a run that includes gated-skill scenarios) —
   * see the tool-call/tool-sequence branches of executeScenario, which
   * throw a clear error rather than silently falling back to scanning the
   * scenario's pre-expansion text (the exact bug this field fixes) if
   * missing. Not required for a run with no gatedSkill scenarios, or one
   * that never configures buildRequiredToolBlocks at all. */
  toolSyntaxMiddleware?: ToolSyntaxMiddlewareLike;
  /** Real production createSkillGatedMcpToolsMiddleware, bridged as a
   * FACTORY (not a pre-built instance like the three middlewares above) —
   * see SkillGatedMcpToolsMiddlewareFactoryLike's doc comment for why.
   * Required whenever a scenario in the run sets `gatedMcpTools` — the
   * tool-call/tool-sequence branches of executeScenario throw a clear
   * error rather than silently skipping MCP-tool gating if a
   * gatedMcpTools scenario runs without it. */
  skillGatedMcpToolsMiddlewareFactory?: SkillGatedMcpToolsMiddlewareFactoryLike;
  /** The sampling settings bin/eval.ts actually resolved for the model
   * under test, carried straight through onto the returned EvalRun (see
   * EvalRunSchema's sampling field) — this package never reads or
   * interprets it itself, same treatment as systemPrompt above. */
  sampling?: EvalRun['sampling'];
}

export interface RunResult {
  run: EvalRun;
  results: ScenarioResult[];
  yamlPath: string;
  htmlPath?: string;
}

// ---------------------------------------------------------------------------
// Jest-style live progress board — the full scenario list prints up front
// (pending scenarios marked "-"), and each line updates in place as its
// scenario starts running and then completes, so progress against the whole
// suite is visible the entire time, not just a trailing log of finished
// scenarios. In a real terminal this uses ANSI cursor movement to rewrite
// individual lines; when output isn't a TTY (piped, redirected to a file, CI
// logs) cursor movement can't do anything useful, so it falls back to
// printing only each completed line as it finishes — the same behavior as
// before, and safe for captured logs.
// ---------------------------------------------------------------------------

const isTTY = Boolean(process.stdout.isTTY);

function colorize(code: string, text: string): string {
  return isTTY ? `\x1b[${code}m${text}\x1b[0m` : text;
}
const green = (s: string) => colorize('32', s);
const red = (s: string) => colorize('31', s);
const yellow = (s: string) => colorize('33', s);
const dim = (s: string) => colorize('2', s);

function formatPendingLine(scenario: Scenario): string {
  return `  ${dim('-')} ${scenario.name}`;
}

function formatRunningLine(scenario: Scenario): string {
  return `  ${dim('›')} ${scenario.name}`;
}

function formatDoneLine(scenario: Scenario, result: ScenarioResult): string {
  if (result.details.type === 'skipped') {
    return `  ${yellow('S')} ${scenario.name} ${dim('(skipped)')}`;
  }
  if (result.details.type === 'human') {
    const label = result.details.status === 'skipped' ? '(skipped)' : '(awaiting human review)';
    return `  ${yellow('○')} ${scenario.name} ${dim(label)}`;
  }
  const icon = result.passed ? green('✓') : red('✕');
  return `  ${icon} ${scenario.name} ${dim(`(${result.latencyMs}ms)`)}`;
}

interface ProgressBoard {
  markRunning(index: number): void;
  markDone(index: number, result: ScenarioResult): void;
}

function createProgressBoard(scenarios: Scenario[]): ProgressBoard {
  const lines = scenarios.map(formatPendingLine);

  if (!isTTY) {
    // No cursor control available — print each completed line as it happens.
    return {
      markRunning: () => {},
      markDone: (index, result) => {
        console.log(formatDoneLine(scenarios[index]!, result));
      },
    };
  }

  for (const line of lines) console.log(line);

  function rewrite(index: number, line: string): void {
    lines[index] = line;
    const linesFromBottom = lines.length - index;
    process.stdout.write(`\x1b[${linesFromBottom}A`); // up to the target line
    process.stdout.write(`\r\x1b[2K${line}`); // clear it and write the new content
    process.stdout.write(`\x1b[${linesFromBottom}B\r`); // back down to the bottom, column 0
  }

  return {
    markRunning(index) {
      rewrite(index, formatRunningLine(scenarios[index]!));
    },
    markDone(index, result) {
      rewrite(index, formatDoneLine(scenarios[index]!, result));
    },
  };
}

function extractContent(raw: unknown): string {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && 'content' in raw) {
    const content = (raw as { content: unknown }).content;
    if (typeof content === 'string') {
      if (content !== '') return content;
      // Ollama "thinking" models (e.g. gpt-oss, qwen3) can leave .content
      // empty while putting the whole answer in additional_kwargs
      // .reasoning_content instead — the tool-call path already accounts for
      // this via its own reasoningContent field (see ExtractedToolCallData),
      // but the plain-invoke path used by llm-judge/deterministic/semantic
      // scenarios had no equivalent, so a real answer was silently scored as
      // empty. Fall back to it here too.
      const reasoning = (raw as { additional_kwargs?: { reasoning_content?: unknown } })
        .additional_kwargs?.reasoning_content;
      return typeof reasoning === 'string' && reasoning !== '' ? reasoning : content;
    }
    return JSON.stringify(content);
  }
  return String(raw);
}

// Hand-rolled retry/timeout wrapper for the three target-model invoke
// helpers below — deliberately NOT LangChain's .withRetry() (used by the
// judge model in executors/llm-judge.ts), because .withRetry() doesn't
// surface how many attempts it took, and issue #289's success criterion
// requires reporting a non-zero retryAttempts per scenario. See
// docs/superpowers/specs/2026-10-12-eval-harness-retry-tests-storage-design.md
// for the full rationale, including why the timeout is a generous 10
// minutes per attempt (these are blocking, non-streaming invoke() calls, so
// it's unavoidably "time to finish," not "time to first token") and why
// retry count/timeout are conservative hardcoded constants rather than new
// CLI-configurable knobs (matching how the judge's own retry is hardcoded
// today).
const TARGET_MODEL_MAX_ATTEMPTS = 2; // 1 initial + 1 retry
const TARGET_MODEL_TIMEOUT_MS = 600_000; // 10 minutes per attempt

export interface ResilientInvokeResult<T> {
  result: T;
  attempts: number;
}

export async function invokeWithResilience<T>(
  invoke: (signal: AbortSignal) => Promise<T>,
  maxAttempts = TARGET_MODEL_MAX_ATTEMPTS,
  timeoutMs = TARGET_MODEL_TIMEOUT_MS,
): Promise<ResilientInvokeResult<T>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const result = await invoke(controller.signal);
      return { result, attempts: attempt };
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  // Unreachable (the loop above always returns or throws) — keeps TS's
  // control-flow analysis happy without a non-null assertion.
  throw lastError;
}

async function invokeModel(
  model: BaseChatModel,
  input: string | BaseMessage[],
): Promise<{
  content: string;
  latencyMs: number;
  attempts: number;
  request: unknown;
  response: unknown;
}> {
  const start = Date.now();
  const { result: response, attempts } = await invokeWithResilience((signal) =>
    model.invoke(input, { signal }),
  );
  const latencyMs = Date.now() - start;
  return { content: extractContent(response), latencyMs, attempts, request: input, response };
}

async function invokeStructuredModel(
  model: BaseChatModel,
  input: string | BaseMessage[],
  outputSchema: Record<string, unknown>,
): Promise<{
  parsed: unknown;
  content: string;
  latencyMs: number;
  attempts: number;
  request: unknown;
  response: unknown;
}> {
  const start = Date.now();
  const { result: parsed, attempts } = await invokeWithResilience((signal) =>
    model.withStructuredOutput(outputSchema).invoke(input, { signal }),
  );
  const latencyMs = Date.now() - start;
  return {
    parsed,
    content: JSON.stringify(parsed),
    latencyMs,
    attempts,
    request: input,
    response: parsed,
  };
}

// Walks an ordered `turns` list (issue #235), building the exact message
// sequence the author wrote — a `{ tool }` entry becomes a synthetic
// AIMessage(tool_call) + ToolMessage(result) pair, a `{ user }` entry
// becomes a HumanMessage, in order. Fixes the bug buildSeededMessages (this
// function's predecessor) had: it always put the scenario's `input` first,
// so a reply that answers something later in `priorTurns` was shown to the
// model before the question it was answering. One invocation always
// happens, at the end, on whatever this produces — this function only
// fixes order, nothing else; see runIntermediateSteps below for the
// separate multi-invocation (`steps`) mechanism.
export function buildTurnMessages(turns: Array<ToolTurn | { user: string }>): BaseMessage[] {
  const messages: BaseMessage[] = [];
  let toolSeedIndex = 0;
  for (const turn of turns) {
    if ('tool' in turn) {
      const toolCallId = `eval-seed-${toolSeedIndex++}`;
      messages.push(
        new AIMessage({
          content: '',
          tool_calls: [{ id: toolCallId, name: turn.tool, args: turn.args }],
        }),
      );
      messages.push(
        new ToolMessage({ tool_call_id: toolCallId, content: JSON.stringify(turn.result) }),
      );
    } else {
      messages.push(new HumanMessage(turn.user));
    }
  }
  return messages;
}

// Reconstructs the full transcript (issue #235's "show the full
// conversation" requirement) from the actual BaseMessage history — rather
// than tracking it in parallel while building that history, which would
// risk drifting out of sync with what was really sent.
export function messagesToConversation(messages: BaseMessage[]): ConversationEntry[] {
  return messages.map((m): ConversationEntry => {
    if (m instanceof HumanMessage) {
      return { role: 'user', content: extractContent(m) };
    }
    if (m instanceof AIMessage) {
      const toolCalls = (m.tool_calls ?? []).map((c) => ({ name: c.name, args: c.args }));
      return {
        role: 'assistant',
        content: extractContent(m),
        ...(toolCalls.length ? { toolCalls } : {}),
      };
    }
    return { role: 'tool', content: extractContent(m) };
  });
}

interface Step<TAssert> {
  user: string;
  assert?: TAssert;
  mocks?: Record<string, Record<string, unknown>>;
}

interface StepResponse {
  content: string;
  latencyMs: number;
  toolCalls: InvokedToolCall[];
}

// Runs every step but the last through a real model invocation, advancing
// the conversation after each — issue #235 (b)'s multi-step mechanism.
// Deliberately stops one step short of the end: the scenario's existing
// single-invoke code (identical for a plain `input` string, a `turns`-only
// seed, or this) handles the final invocation, including everything
// type-specific (skill gating, malformed-tool-call detection, response
// rubrics) that would otherwise have to be duplicated here. Callers append
// the last step's HumanMessage to this function's returned `messages` and
// fall straight into that existing code.
//
// Resolves the open "tool calls during a live step" design question via
// per-step `mocks` keyed by tool name (the issue's own first-listed
// option — "fits the existing never make real calls in developer tests
// rule"). A tool call with no matching mock throws: there is nothing to
// feed back, and silently dropping it would leave the next invocation
// looking at a conversation the provider's own chat template may reject
// (an AIMessage tool call with no following ToolMessage).
async function runIntermediateSteps<TAssert>(
  initialMessages: BaseMessage[],
  steps: Array<Step<TAssert>>,
  invoke: (messages: BaseMessage[]) => Promise<StepResponse>,
  scoreStep: (
    step: Step<TAssert>,
    response: StepResponse,
  ) => Promise<{ passed: boolean; score: number; details: StepResult['details'] }>,
): Promise<{ messages: BaseMessage[]; stepResults: StepResult[] }> {
  let messages = initialMessages;
  const stepResults: StepResult[] = [];
  for (const [index, step] of steps.entries()) {
    messages = [...messages, new HumanMessage(step.user)];
    const response = await invoke(messages);
    const toolCallEntries = response.toolCalls.map((call, i) => ({
      id: `eval-step-${index}-${i}`,
      name: call.name,
      args: call.args,
    }));
    messages = [
      ...messages,
      new AIMessage({ content: response.content, tool_calls: toolCallEntries }),
    ];
    for (const [i, call] of response.toolCalls.entries()) {
      const mockResult = step.mocks?.[call.name];
      if (!mockResult) {
        throw new Error(
          `step ${index} ("${step.user}") called tool "${call.name}" with no mocks["${call.name}"] entry — nothing to feed back, cannot continue the conversation`,
        );
      }
      messages = [
        ...messages,
        new ToolMessage({
          tool_call_id: toolCallEntries[i]!.id,
          content: JSON.stringify(mockResult),
        }),
      ];
    }
    if (step.assert) {
      const scored = await scoreStep(step, response);
      stepResults.push({
        index,
        actualOutput: response.content,
        latencyMs: response.latencyMs,
        passed: scored.passed,
        score: scored.score,
        details: scored.details,
      });
    }
  }
  return { messages, stepResults };
}

// Prepends a SystemMessage ahead of the given input when a systemPrompt is
// configured (config.systemPrompt is undefined when the suite opted out via
// appliesHarnessSystemPrompt: false); returns input unchanged otherwise.
export function withSystemPrompt(
  input: string | BaseMessage[],
  systemPrompt?: string,
): string | BaseMessage[] {
  if (!systemPrompt) return input;
  const messages = typeof input === 'string' ? [new HumanMessage(input)] : input;
  return [new SystemMessage(systemPrompt), ...messages];
}

// Resolves activeSkill for a gatedSkill scenario, always deferring to
// the real skillExpansionMiddleware first. If the scenario's last human
// message is itself a slash command the middleware recognizes ("fresh
// invocation" scenarios, e.g. cwp-001), the middleware's own expansion wins
// — the model sees the live default-skills.ts body instead of hand-typed
// scenario text, and activeSkill is confirmed from that real
// expansion rather than trusted blindly from the YAML field. If the
// middleware returns undefined (plain continuation text — "continuation"
// scenarios, e.g. cwp-003, where the invocation happened in a turn the
// seeded history doesn't literally replay), falls back to trusting
// scenario.gatedSkill directly: there's no earlier slash-command turn to
// re-derive it from, and production's own middleware only re-expands the
// latest human message per turn anyway, so this matches real turn-by-turn
// behavior rather than inventing a fuller simulation. This delegates 100%
// of "is this a slash command, which one, is it found, is it gated"
// parsing to the real production code — no duplicated parsing here.
export async function resolveGatedSkillState(
  messages: BaseMessage[],
  gatedSkill: string,
  middleware?: SkillExpansionMiddlewareLike,
): Promise<{ messages: BaseMessage[]; activeSkill: string | null }> {
  const result = middleware ? await middleware.beforeAgent({ messages }) : undefined;
  if (result) {
    return { messages: result.messages, activeSkill: result.activeSkill ?? null };
  }
  return { messages, activeSkill: gatedSkill };
}

// Runs the real skillGatedToolsMiddleware.wrapModelCall against a synthetic
// request, capturing the tools it narrows the list down to via the
// handler — the middleware's own return value is a forwarded
// AIMessage/Command in production and is never inspected here, matching
// the capture-via-handler style already used in
// skill-gated-tools.middleware.test.ts.
export async function resolveGatedTools(
  tools: BindToolsInput[],
  activeSkill: string | null,
  middleware: SkillGatedToolsMiddlewareLike,
): Promise<BindToolsInput[]> {
  let filtered = tools;
  await middleware.wrapModelCall({ tools, state: { activeSkill } }, async (request) => {
    filtered = request.tools;
    return undefined;
  });
  return filtered;
}

// One-line local conversion matching the real toBoundMatchKeys() forward-
// only rule (api/src/agents/tool-config.ts) — not imported, to keep this
// package's import graph light (same reasoning toolName() below already
// follows for not importing from api/src).
function toBoundName(toolId: string): string {
  const colonIdx = toolId.indexOf(':');
  return colonIdx === -1 ? toolId : `${toolId.slice(0, colonIdx)}__${toolId.slice(colonIdx + 1)}`;
}

// Shallow, hand-rolled JSON-Schema→zod conversion for a gatedMcpTools
// entry's argsSchema — enumerates top-level `properties` keys only
// (ignoring nested shape/type), each mapped to z.unknown(), `.optional()`
// unless listed in `required`. Deliberately not a general JSON-Schema-to-
// zod library: every other bindTools() caller in this codebase (evalTools,
// eval-fixtures.ts) uses a real tool() + zod schema, never a raw
// JSON-Schema object through model.bindTools() — that path is unproven
// against a real provider (model.withStructuredOutput() is the only place
// raw JSON-Schema is actually used here, a different entry point).
// Reusing the proven tool()+zod path is the safe choice; this converter
// only needs to be good enough for a scenario author's own declared
// argsSchema, not arbitrary JSON-Schema.
function argsSchemaToZod(argsSchema?: Record<string, unknown>): z.ZodTypeAny {
  if (!argsSchema) return z.object({}).passthrough();
  const properties = (argsSchema.properties ?? {}) as Record<string, unknown>;
  const required = new Set((argsSchema.required as string[] | undefined) ?? []);
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const key of Object.keys(properties)) {
    shape[key] = required.has(key) ? z.unknown() : z.unknown().optional();
  }
  return z.object(shape);
}

// Builds one tool()-backed BindToolsInput per gatedMcpTools entry, plus the
// synthetic getSkills/getToolsConfig closures standing in for
// resolveSkillGatedRegistrations' real output and ADR-0074's per-tool
// override — then runs the real createSkillGatedMcpToolsMiddleware
// (bridged in as `factory`) through the same capture-via-handler pattern
// resolveGatedTools() above already uses.
export async function resolveGatedMcpTools(
  tools: BindToolsInput[],
  activeSkill: string | null,
  gatedSkill: string,
  gatedMcpTools: GatedMcpTool[],
  factory: SkillGatedMcpToolsMiddlewareFactoryLike,
): Promise<BindToolsInput[]> {
  const mcpClientTools: BindToolsInput[] = gatedMcpTools.map((t) =>
    tool(
      async (): Promise<never> => {
        throw new Error(
          `gatedMcpTools fixture "${t.toolId}": eval fixture, never meant to execute`,
        );
      },
      {
        name: toBoundName(t.toolId),
        description: t.description,
        schema: argsSchemaToZod(t.argsSchema),
      },
    ),
  );
  const getSkills = () => ({
    list: () => [{ name: gatedSkill, tools: gatedMcpTools.map((t) => t.toolId).join(',') }],
  });
  const getToolsConfig = () =>
    Object.fromEntries(gatedMcpTools.map((t) => [t.toolId, { enabled: t.enabled }]));

  const middleware = factory(mcpClientTools, getSkills, getToolsConfig);
  let resolvedTools = tools;
  await middleware.wrapModelCall({ tools, state: { activeSkill } }, async (request) => {
    resolvedTools = request.tools;
    return undefined;
  });
  return resolvedTools;
}

// Distinct from InvokedToolCall — populated when the model attempts a tool
// call that fails to parse/validate against the tool's schema. A non-empty
// invalidToolCalls with empty toolCalls means "the model tried and failed,"
// not "the model chose not to act" — those look identical if you only read
// response.tool_calls and response.content, which is all this file used to do.
export interface InvalidToolCallInfo {
  name?: string;
  args?: string;
  error?: string;
}

export interface ExtractedToolCallData {
  toolCalls: InvokedToolCall[];
  invalidToolCalls: InvalidToolCallInfo[];
  // Raw passthrough, not normalized — response_metadata's shape is
  // provider-specific (Ollama uses done_reason, OpenAI uses finish_reason,
  // etc.), and guessing a single canonical field name would be wrong more
  // often than it'd help.
  responseMetadata?: Record<string, unknown>;
  // Ollama "thinking" models (e.g. qwen3) can put chain-of-thought here
  // instead of .content — if the model spends its whole generation
  // "thinking" without a distinct final-answer segment, .content is
  // legitimately empty while this holds everything it actually generated.
  reasoningContent?: string;
  content: string;
}

export function extractToolCallData(response: AIMessage): ExtractedToolCallData {
  const toolCalls: InvokedToolCall[] = (response.tool_calls ?? []).map((call) => ({
    name: call.name,
    args: call.args,
  }));
  const invalidToolCalls: InvalidToolCallInfo[] = (response.invalid_tool_calls ?? []).map(
    (call) => ({ name: call.name, args: call.args, error: call.error }),
  );
  const responseMetadata =
    response.response_metadata && Object.keys(response.response_metadata).length > 0
      ? response.response_metadata
      : undefined;
  const reasoningContent =
    typeof response.additional_kwargs?.reasoning_content === 'string' &&
    response.additional_kwargs.reasoning_content !== ''
      ? response.additional_kwargs.reasoning_content
      : undefined;
  return {
    toolCalls,
    invalidToolCalls,
    responseMetadata,
    reasoningContent,
    content: extractContent(response),
  };
}

export async function invokeToolCallModel(
  model: BaseChatModel,
  input: string | BaseMessage[],
  tools: BindToolsInput[],
): Promise<{
  toolCalls: InvokedToolCall[];
  invalidToolCalls: InvalidToolCallInfo[];
  responseMetadata?: Record<string, unknown>;
  reasoningContent?: string;
  content: string;
  latencyMs: number;
  attempts: number;
  request: unknown;
  response: unknown;
}> {
  if (!model.bindTools) {
    throw new Error(
      'the configured model does not support bindTools — required for tool-call scenarios',
    );
  }
  // Bound once, outside the retry closure: `model.bindTools` narrowing above
  // doesn't persist into a callback (TS can't prove the captured `model`
  // wasn't mutated by the time the closure runs), and re-binding on every
  // retry attempt would be pointless work anyway — binding is deterministic
  // and cheap, only .invoke() needs to actually re-run per attempt.
  const boundModel = model.bindTools(tools);
  const start = Date.now();
  const { result: response, attempts } = await invokeWithResilience((signal) =>
    boundModel.invoke(input, { signal }),
  );
  const latencyMs = Date.now() - start;
  return { ...extractToolCallData(response), latencyMs, attempts, request: input, response };
}

// Same name-extraction idiom already used inline for excludeTools filtering
// in the tool-call/tool-sequence branches below — shared here too since
// config.filterHarnessSections needs the same tool-id set from the same
// BindToolsInput[] shape.
function toolName(t: BindToolsInput): string {
  return typeof t === 'object' && t !== null && 'name' in t ? (t as { name: string }).name : '';
}

// Throws when a tool-call/tool-sequence scenario references a tool that is in
// neither the full harness catalog nor the tools bound for this call (the
// union covers gatedMcpTools-only tools — see the unregisteredToolCalls
// comment in executeScenario). A suite misconfiguration, not a model result;
// issue #454.
//
// gatedMcpTools-declared names count as known even when the tool ends up
// unbound (an admin-disabled one, as in mcp-tool-discovery.yaml mtd-004): the
// scenario itself declares that tool exists, and "it must NOT be called" is
// exactly what such a scenario tests.
function assertExpectedToolsExist(
  scenarioId: string,
  expectedToolNames: string[],
  config: RunConfig,
  toolsForCall: BindToolsInput[],
  declaredMcpToolIds: string[] = [],
): void {
  const unknown = findUnknownExpectedTools(expectedToolNames, [
    ...new Set([
      ...(config.tools ?? []).map(toolName),
      ...toolsForCall.map(toolName),
      ...declaredMcpToolIds.map(toBoundName),
    ]),
  ]);
  if (unknown.length > 0) {
    throw new Error(
      `scenario "${scenarioId}" expects tool(s) never offered to the model: ${unknown.join(', ')}. ` +
        'Register them in the harness tool catalog (api/src/agents/eval-harness.ts evalTools) or fix the scenario.',
    );
  }
}

// Resolves the #tool-name ids (issue #172) a scenario is requesting, for
// either shape a scenario can take:
//
// - No `gatedSkill` (postExpansionMessages omitted): no skill-expansion ever
//   runs for these, so the scenario's own authored text genuinely IS the
//   latest human message the model sees — scan it directly, matching
//   production's own "scan the latest human message" rule by coincidence
//   rather than by construction.
// - `gatedSkill` set (postExpansionMessages provided): the scenario's own
//   text is NOT what the model sees — resolveGatedSkillState() already
//   expanded it via the real skillExpansionMiddleware into a full skill
//   body that may itself contain #tokens (e.g. default-skills.ts's
//   create-skill entry). Scanning the pre-expansion text misses those
//   entirely — confirmed by grepping real eval transcripts and finding the
//   mechanism never fired. toolSyntaxMiddleware is the REAL production
//   tool-syntax.middleware.ts, so calling its beforeAgent on the actual
//   post-expansion messages reproduces exactly what production detects,
//   rather than this file re-deriving "which text counts as latest human
//   message" a second time and risking it drifting out of sync again.
async function resolveRequestedToolIds(
  scenarioInputText: string,
  postExpansionMessages: BaseMessage[] | undefined,
  config: Pick<
    RunConfig,
    'extractRequestedToolIds' | 'toolSyntaxMiddleware' | 'buildRequiredToolBlocks'
  >,
): Promise<string[]> {
  if (postExpansionMessages) {
    if (!config.toolSyntaxMiddleware) {
      // Fail loudly rather than silently falling back to the known-wrong
      // pre-expansion text — same precedent as the skillGatedToolsMiddleware-
      // missing check elsewhere in this file. Only triggers when the
      // #tool-name feature is actually opted into (buildRequiredToolBlocks
      // set); a gatedSkill scenario that never uses #tokens needs neither.
      if (config.buildRequiredToolBlocks) {
        throw new Error(
          'a gatedSkill scenario is running with buildRequiredToolBlocks configured but no ' +
            'toolSyntaxMiddleware was provided in RunConfig — #tool-name detection would ' +
            "silently miss any token embedded in the skill's expanded body",
        );
      }
      return [];
    }
    const result = await config.toolSyntaxMiddleware.beforeAgent({
      messages: postExpansionMessages,
    });
    return result?.requestedToolIds ?? [];
  }
  return config.extractRequestedToolIds ? config.extractRequestedToolIds(scenarioInputText) : [];
}

// Turns already-resolved requested tool ids into <required-tool>
// instruction blocks (issue #172), appended onto an already-
// filterHarnessSections'd prompt.
function withRequiredToolBlocks(
  systemPrompt: string | undefined,
  requestedToolIds: string[],
  availableToolIds: Set<string>,
  config: Pick<RunConfig, 'buildRequiredToolBlocks'>,
): string | undefined {
  if (!systemPrompt || !config.buildRequiredToolBlocks || requestedToolIds.length === 0) {
    return systemPrompt;
  }
  const blocks = config.buildRequiredToolBlocks(requestedToolIds, availableToolIds);
  return blocks.length > 0 ? `${systemPrompt}\n\n${blocks.join('\n\n')}` : systemPrompt;
}

// Every branch below attaches config.systemPrompt (via withSystemPrompt) when
// the suite opts in (SuiteSchema.appliesHarnessSystemPrompt, default true) —
// a scenario type added here should follow the same pattern.
export async function executeScenario(
  scenario: Scenario,
  suite: Suite,
  runId: string,
  config: RunConfig,
  _humanIndex: { count: number; total: number },
): Promise<ScenarioResult> {
  const baseResult = {
    id: crypto.randomUUID(),
    runId,
    scenarioId: scenario.id,
    suiteId: suite.suite.id,
    estimatedCostUsd: 0,
  };

  if (scenario.skip) {
    return {
      ...baseResult,
      passed: false,
      score: null,
      actualOutput: '',
      latencyMs: 0,
      details: { type: 'skipped' },
    };
  }

  try {
    // Issue #289 — timestamps the scenario's model call(s), not the whole
    // function (negligible difference in practice, but this is what the
    // field is meant to mean); set once here so every branch below can
    // attach it without recomputing per-branch.
    const scenarioStartedAt = new Date().toISOString();

    if (scenario.type === 'deterministic') {
      const s = scenario as DeterministicScenario;
      let messages: BaseMessage[] | undefined;
      let stepResults: StepResult[] = [];
      if (s.steps) {
        const invoke = async (msgs: BaseMessage[]): Promise<StepResponse> => {
          const { content, latencyMs } = await invokeModel(
            config.model,
            withSystemPrompt(msgs, config.systemPrompt),
          );
          return { content, latencyMs, toolCalls: [] };
        };
        const scoreStep = async (step: Step<DeterministicStepAssert>, response: StepResponse) => {
          const details = runDeterministic(step.assert!, response.content);
          return { passed: details.passed, score: details.passed ? 1 : 0, details };
        };
        const seeded = s.turns ? buildTurnMessages(s.turns) : [];
        const intermediate = await runIntermediateSteps(
          seeded,
          s.steps.slice(0, -1),
          invoke,
          scoreStep,
        );
        messages = [...intermediate.messages, new HumanMessage(s.steps[s.steps.length - 1]!.user)];
        stepResults = intermediate.stepResults;
      } else if (s.turns) {
        messages = buildTurnMessages(s.turns);
      }
      const input = messages
        ? withSystemPrompt(messages, config.systemPrompt)
        : withSystemPrompt(s.input!, config.systemPrompt);
      const { content, latencyMs, attempts, request, response } = await invokeModel(
        config.model,
        input,
      );
      const details = runDeterministic(s, content);
      const passed = details.passed && stepResults.every((r) => r.passed);
      return {
        ...baseResult,
        passed,
        score: passed ? 1 : 0,
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details: stepResults.length > 0 ? { ...details, steps: stepResults } : details,
        ...(messages
          ? { conversation: messagesToConversation([...messages, new AIMessage(content)]) }
          : {}),
      };
    }

    if (scenario.type === 'semantic') {
      const s = scenario as SemanticScenario;
      if (!config.embeddings) {
        throw new Error('embeddings are required for semantic scenarios');
      }
      const { content, latencyMs, attempts, request, response } = await invokeModel(
        config.model,
        withSystemPrompt(s.input, config.systemPrompt),
      );
      const details = await runSemantic(s, content, config.embeddings);
      const passed = details.similarity >= details.threshold;
      return {
        ...baseResult,
        passed,
        score: details.similarity,
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details,
      };
    }

    if (scenario.type === 'llm-judge') {
      const s = scenario as LlmJudgeScenario;
      // Not bound to tools (unlike tool-call/tool-sequence) — turns/steps
      // here simulate tool calls that already happened, so the model
      // should synthesize a final text answer from them, not call a real
      // tool again.
      let messages: BaseMessage[] | undefined;
      let stepResults: StepResult[] = [];
      if (s.steps) {
        const invoke = async (msgs: BaseMessage[]): Promise<StepResponse> => {
          const { content, latencyMs } = await invokeModel(
            config.model,
            withSystemPrompt(msgs, config.systemPrompt),
          );
          return { content, latencyMs, toolCalls: [] };
        };
        const scoreStep = async (step: Step<LlmJudgeStepAssert>, response: StepResponse) => {
          const details = await runLlmJudge(
            { input: step.user, rubric: step.assert!.rubric },
            response.content,
            config.modelId,
            config.judgeModel,
            config.judgeModelId,
          );
          return {
            passed: details.score >= step.assert!.minScore,
            score: details.score / 10,
            details,
          };
        };
        const seeded = s.turns ? buildTurnMessages(s.turns) : [];
        const intermediate = await runIntermediateSteps(
          seeded,
          s.steps.slice(0, -1),
          invoke,
          scoreStep,
        );
        messages = [...intermediate.messages, new HumanMessage(s.steps[s.steps.length - 1]!.user)];
        stepResults = intermediate.stepResults;
      } else if (s.turns) {
        messages = buildTurnMessages(s.turns);
      }
      const input = messages
        ? withSystemPrompt(messages, config.systemPrompt)
        : withSystemPrompt(s.input!, config.systemPrompt);
      const { content, latencyMs, attempts, request, response } = await invokeModel(
        config.model,
        input,
      );
      const rubricDetails = s.criteria
        ? await runRubricJudge(
            { input: s.input, rubric: s.rubric, criteria: s.criteria },
            content,
            config.modelId,
            config.judgeModel,
            config.judgeModelId,
          )
        : undefined;
      const details =
        rubricDetails ??
        (await runLlmJudge(s, content, config.modelId, config.judgeModel, config.judgeModelId));
      // llm-judge binds no tools, so a text-embedded tool call always shows
      // up as plain content here — this is the ws-002/ws-003 repro from
      // issue #227: a low judge score caused by raw tool-call text, not a
      // genuinely bad answer. Matched against the full harness catalog
      // (config.tools), not a per-scenario bound subset, since none is ever
      // bound for this scenario type. See malformed-tool-call-detection
      // design doc D7.
      const malformedToolCall = detectMalformedToolCall(
        content,
        (config.tools ?? []).map(toolName),
      );
      const judgeDetailsBase = malformedToolCall ? { ...details, malformedToolCall } : details;
      const judgeDetails =
        stepResults.length > 0 ? { ...judgeDetailsBase, steps: stepResults } : judgeDetailsBase;
      // Rubric mode passes only when every criterion passed; the 0-10 path
      // keeps its minScore threshold.
      const judgePassed = rubricDetails
        ? rubricDetails.criteria.every((c) => c.passed)
        : details.score >= s.minScore;
      const passed = judgePassed && stepResults.every((r) => r.passed);
      return {
        ...baseResult,
        passed,
        score: details.score / 10,
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details: judgeDetails,
        ...(messages
          ? { conversation: messagesToConversation([...messages, new AIMessage(content)]) }
          : {}),
      };
    }

    if (scenario.type === 'structured') {
      const s = scenario as StructuredScenario;
      const { parsed, content, latencyMs, attempts, request, response } =
        await invokeStructuredModel(
          config.model,
          withSystemPrompt(s.input, config.systemPrompt),
          s.outputSchema,
        );
      const details = runStructured(s, parsed);
      const passed = details.score >= s.minScore;
      return {
        ...baseResult,
        passed,
        score: details.score,
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details,
      };
    }

    if (scenario.type === 'tool-call') {
      const s = scenario as ToolCallScenario;
      if (!config.tools || config.tools.length === 0) {
        throw new Error('tools are required for tool-call scenarios');
      }
      const excluded = new Set(scenario.excludeTools ?? []);
      const scenarioTools = excluded.size
        ? config.tools.filter((t) => {
            const name =
              typeof t === 'object' && t !== null && 'name' in t
                ? (t as { name: string }).name
                : '';
            return !excluded.has(name);
          })
        : config.tools;
      let modelInput: string | BaseMessage[] = s.input;
      let toolsForCall = scenarioTools;
      if (s.gatedSkill) {
        if (!config.skillGatedToolsMiddleware) {
          throw new Error(
            `scenario "${s.id}" sets gatedSkill but no skillGatedToolsMiddleware was provided in RunConfig`,
          );
        }
        const resolved = await resolveGatedSkillState(
          [new HumanMessage(s.input)],
          s.gatedSkill,
          config.skillExpansionMiddleware,
        );
        modelInput = resolved.messages;
        toolsForCall = await resolveGatedTools(
          scenarioTools,
          resolved.activeSkill,
          config.skillGatedToolsMiddleware,
        );
        if (s.gatedMcpTools) {
          if (!config.skillGatedMcpToolsMiddlewareFactory) {
            throw new Error(
              `scenario "${s.id}" sets gatedMcpTools but no skillGatedMcpToolsMiddlewareFactory was provided in RunConfig`,
            );
          }
          toolsForCall = await resolveGatedMcpTools(
            toolsForCall,
            resolved.activeSkill,
            s.gatedSkill,
            s.gatedMcpTools,
            config.skillGatedMcpToolsMiddlewareFactory,
          );
        }
      }
      assertExpectedToolsExist(
        s.id,
        [s.tool],
        config,
        toolsForCall,
        (s.gatedMcpTools ?? []).map((t) => t.toolId),
      );
      const effectiveSystemPrompt =
        config.filterHarnessSections && config.systemPrompt
          ? config.filterHarnessSections(config.systemPrompt, new Set(toolsForCall.map(toolName)))
          : config.systemPrompt;
      const requestedToolIds = await resolveRequestedToolIds(
        s.input,
        s.gatedSkill ? (modelInput as BaseMessage[]) : undefined,
        config,
      );
      const finalSystemPrompt = withRequiredToolBlocks(
        effectiveSystemPrompt,
        requestedToolIds,
        new Set(toolsForCall.map(toolName)),
        config,
      );
      const {
        toolCalls,
        invalidToolCalls,
        responseMetadata,
        reasoningContent,
        content,
        latencyMs,
        attempts,
        request,
        response,
      } = await invokeToolCallModel(
        config.model,
        withSystemPrompt(modelInput, finalSystemPrompt),
        toolsForCall,
      );
      // Matched against the full harness catalog (config.tools), not
      // toolsForCall/scenarioTools, so the shape stays reachable even when
      // excludeTools/gatedSkill narrow what's actually bound this turn — see
      // malformed-tool-call-detection design doc D7.
      const malformedToolCall =
        toolCalls.length === 0
          ? (detectMalformedToolCall(content, (config.tools ?? []).map(toolName)) ??
            detectArgumentsOnlyToolCall(content))
          : null;
      const proseQuestion =
        toolCalls.length === 0 &&
        (s.tool === 'ask_user' || s.tool === '!ask_user') &&
        detectProseQuestion(content)
          ? { raw: content }
          : null;
      // Same full-catalog basis as the malformed detector above: a real tool
      // hidden by excludeTools/gatedSkill is not "unregistered". Unioned
      // with toolsForCall (not just config.tools) because gatedMcpTools
      // (issue #432) is the first case where a scenario's actual bound set
      // can contain a tool that ISN'T in the static evalTools catalog at
      // all — before gatedMcpTools, toolsForCall was always a subset of
      // config.tools (filters only ever remove), so this union was a no-op;
      // without it, a scenario's own correctly-matched gatedMcpTools call
      // false-flagged itself as unregistered (confirmed via a real eval run
      // across 4 providers, all showing the false positive on mtd-003).
      const unregisteredToolCalls = detectUnregisteredToolCalls(
        toolCalls.map((call) => call.name),
        [...new Set([...(config.tools ?? []).map(toolName), ...toolsForCall.map(toolName)])],
      );
      const toolDetails = {
        ...runToolCall(s, toolCalls),
        invalidToolCalls,
        responseMetadata,
        reasoningContent,
        ...(malformedToolCall ? { malformedToolCall } : {}),
        ...(proseQuestion ? { proseQuestion } : {}),
        ...(unregisteredToolCalls.length > 0 ? { unregisteredToolCalls } : {}),
      };
      // For a negated tool ('!name'), toolCalled is null exactly when the
      // forbidden tool was correctly NOT called — see runToolCall. But if
      // the forbidden tool's name was recovered from text instead, the
      // model still produced the forbidden call — that must not read as a
      // pass, and the score must reflect the failure too (not just
      // `passed`), since the responseRubric branch below still reads
      // `toolDetails.score` directly.
      const forbiddenTool = s.tool.startsWith('!') ? s.tool.slice(1) : null;
      const malformedForbiddenHit =
        forbiddenTool !== null && malformedToolCall?.parsedToolName === forbiddenTool;
      const toolPassed =
        forbiddenTool !== null
          ? toolDetails.toolCalled === null && !malformedForbiddenHit
          : toolDetails.toolCalled === s.tool && toolDetails.score >= s.minScore;
      const effectiveScore = malformedForbiddenHit ? 0 : toolDetails.score;
      if (!s.responseRubric) {
        return {
          ...baseResult,
          passed: toolPassed,
          score: effectiveScore,
          actualOutput: content,
          latencyMs,
          scenarioStartedAt,
          retryAttempts: attempts,
          transport: { request, response },
          details: toolDetails,
        };
      }
      // Judge the reply text from this same tools-bound turn — see
      // ToolCallScenarioSchema.responseRubric.
      const judged = await runLlmJudge(
        { input: s.input, rubric: s.responseRubric },
        content,
        config.modelId,
        config.judgeModel,
        config.judgeModelId,
      );
      const responseMinScore = s.responseMinScore ?? 7;
      return {
        ...baseResult,
        passed: toolPassed && judged.score >= responseMinScore,
        // The weaker of the two checks, so a good tool choice can't mask a
        // failing reply in score-based summaries.
        score: Math.min(effectiveScore, judged.score / 10),
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details: {
          ...toolDetails,
          responseJudge: {
            score: judged.score,
            minScore: responseMinScore,
            reasoning: judged.reasoning,
            judgeModel: judged.judgeModel,
            biasRisk: judged.biasRisk,
          },
        },
      };
    }

    if (scenario.type === 'tool-sequence') {
      const s = scenario as ToolSequenceScenario;
      if (!config.tools || config.tools.length === 0) {
        throw new Error('tools are required for tool-sequence scenarios');
      }
      const excluded = new Set(scenario.excludeTools ?? []);
      const scenarioTools = excluded.size
        ? config.tools.filter((t) => !excluded.has(toolName(t)))
        : config.tools;
      const seeded = s.turns ? buildTurnMessages(s.turns) : [];
      let gatedMessages: BaseMessage[] = seeded;
      let toolsForCall = scenarioTools;
      if (s.gatedSkill) {
        if (!config.skillGatedToolsMiddleware) {
          throw new Error(
            `scenario "${s.id}" sets gatedSkill but no skillGatedToolsMiddleware was provided in RunConfig`,
          );
        }
        const resolved = await resolveGatedSkillState(
          seeded,
          s.gatedSkill,
          config.skillExpansionMiddleware,
        );
        gatedMessages = resolved.messages;
        toolsForCall = await resolveGatedTools(
          scenarioTools,
          resolved.activeSkill,
          config.skillGatedToolsMiddleware,
        );
        if (s.gatedMcpTools) {
          if (!config.skillGatedMcpToolsMiddlewareFactory) {
            throw new Error(
              `scenario "${s.id}" sets gatedMcpTools but no skillGatedMcpToolsMiddlewareFactory was provided in RunConfig`,
            );
          }
          toolsForCall = await resolveGatedMcpTools(
            toolsForCall,
            resolved.activeSkill,
            s.gatedSkill,
            s.gatedMcpTools,
            config.skillGatedMcpToolsMiddlewareFactory,
          );
        }
      }
      assertExpectedToolsExist(
        s.id,
        [s.tool, ...(s.steps ?? []).flatMap((step) => (step.assert ? [step.assert.tool] : []))],
        config,
        toolsForCall,
        (s.gatedMcpTools ?? []).map((t) => t.toolId),
      );
      const effectiveSystemPrompt =
        config.filterHarnessSections && config.systemPrompt
          ? config.filterHarnessSections(config.systemPrompt, new Set(toolsForCall.map(toolName)))
          : config.systemPrompt;
      // #tool-name detection (issue #172) needs *some* literal scenario text
      // to scan — the first user turn/step, since `input` no longer exists
      // for tool-sequence scenarios now that `turns`/`steps` always carries
      // that text instead (see ToolSequenceScenarioSchema).
      const scenarioInputText =
        s.turns?.find((t): t is { user: string } => 'user' in t)?.user ?? s.steps?.[0]?.user ?? '';
      // auto-eval round 2 of agent-wait (2026-10-11): the responseRubric
      // judge below was being handed this same *first*-turn text as
      // "input" even when the turn actually being judged is a later one —
      // aw-007 seeds an unrelated first user turn ("Wait for the nightly
      // backup job...") then judges the reply to a *second*, different
      // user turn ("what command would I use to check a deploy's rollout
      // status?"). The judge (anthropic) was handed the first turn as
      // "input" and, confused about which question it was grading, mixed
      // up the two — same bug independently present in
      // suites/loop-guard.yaml's lg-001/lg-002 (first turn seeds the task,
      // last turn is the actual nudge being judged). This resolves to the
      // *last* user turn/step instead, which is the one whose reply is
      // actually being judged; scenarioInputText above is untouched since
      // #tool-name detection has no evidence of the same problem.
      const lastUserTurnText =
        [...(s.turns ?? [])].reverse().find((t): t is { user: string } => 'user' in t)?.user ??
        s.steps?.[s.steps.length - 1]?.user ??
        scenarioInputText;
      const requestedToolIds = await resolveRequestedToolIds(
        scenarioInputText,
        s.gatedSkill ? gatedMessages : undefined,
        config,
      );
      const finalSystemPrompt = withRequiredToolBlocks(
        effectiveSystemPrompt,
        requestedToolIds,
        new Set(toolsForCall.map(toolName)),
        config,
      );

      let messages: BaseMessage[] = gatedMessages;
      let stepResults: StepResult[] = [];
      if (s.steps) {
        const invoke = async (msgs: BaseMessage[]): Promise<StepResponse> => {
          const result = await invokeToolCallModel(
            config.model,
            withSystemPrompt(msgs, finalSystemPrompt),
            toolsForCall,
          );
          return {
            content: result.content,
            latencyMs: result.latencyMs,
            toolCalls: result.toolCalls,
          };
        };
        const scoreStep = async (step: Step<ToolSequenceStepAssert>, response: StepResponse) => {
          const details = runToolSequence(step.assert!, response.toolCalls);
          return {
            passed:
              details.toolCalled === step.assert!.tool && details.score >= step.assert!.minScore,
            score: details.score,
            details,
          };
        };
        const intermediate = await runIntermediateSteps(
          messages,
          s.steps.slice(0, -1),
          invoke,
          scoreStep,
        );
        messages = [...intermediate.messages, new HumanMessage(s.steps[s.steps.length - 1]!.user)];
        stepResults = intermediate.stepResults;
      }

      const {
        toolCalls,
        invalidToolCalls,
        responseMetadata,
        reasoningContent,
        content,
        latencyMs,
        attempts,
        request,
        response,
      } = await invokeToolCallModel(
        config.model,
        withSystemPrompt(messages, finalSystemPrompt),
        toolsForCall,
      );
      // See the tool-call branch's identical comment — matched against the
      // full harness catalog, not toolsForCall/scenarioTools.
      const malformedToolCall =
        toolCalls.length === 0
          ? (detectMalformedToolCall(content, (config.tools ?? []).map(toolName)) ??
            detectArgumentsOnlyToolCall(content))
          : null;
      const proseQuestion =
        toolCalls.length === 0 &&
        (s.tool === 'ask_user' || s.tool === '!ask_user') &&
        detectProseQuestion(content)
          ? { raw: content }
          : null;
      // See the tool-call branch's identical comment (toolsForCall union,
      // gatedMcpTools false-positive fix).
      const unregisteredToolCalls = detectUnregisteredToolCalls(
        toolCalls.map((call) => call.name),
        [...new Set([...(config.tools ?? []).map(toolName), ...toolsForCall.map(toolName)])],
      );
      const detailsBase = {
        ...runToolSequence(s, toolCalls),
        invalidToolCalls,
        responseMetadata,
        reasoningContent,
        ...(malformedToolCall ? { malformedToolCall } : {}),
        ...(proseQuestion ? { proseQuestion } : {}),
        ...(unregisteredToolCalls.length > 0 ? { unregisteredToolCalls } : {}),
      };
      // See the tool-call branch's identical comment — a text-embedded
      // forbidden call must not read as a pass, and the score must reflect
      // the failure.
      const forbiddenTool = s.tool.startsWith('!') ? s.tool.slice(1) : null;
      const malformedForbiddenHit =
        forbiddenTool !== null && malformedToolCall?.parsedToolName === forbiddenTool;
      const toolPassed =
        forbiddenTool !== null
          ? detailsBase.toolCalled === null && !malformedForbiddenHit
          : detailsBase.toolCalled === s.tool && detailsBase.score >= s.minScore;
      const effectiveScore = malformedForbiddenHit ? 0 : detailsBase.score;
      const passed = toolPassed && stepResults.every((r) => r.passed);
      const details = stepResults.length > 0 ? { ...detailsBase, steps: stepResults } : detailsBase;
      const finalResponseMessage = new AIMessage({
        content,
        tool_calls: toolCalls.map((c, i) => ({
          id: `eval-final-${i}`,
          name: c.name,
          args: c.args,
        })),
      });
      if (!s.responseRubric) {
        return {
          ...baseResult,
          passed,
          score: effectiveScore,
          actualOutput: content,
          latencyMs,
          scenarioStartedAt,
          retryAttempts: attempts,
          transport: { request, response },
          details,
          conversation: messagesToConversation([...messages, finalResponseMessage]),
        };
      }
      // Judge the reply text (and the tool call(s) made this turn, if any)
      // from this same tools-bound turn — see
      // ToolSequenceScenarioSchema.responseRubric. Uses lastUserTurnText,
      // not scenarioInputText — see that variable's comment above.
      const judged = await runLlmJudge(
        { input: lastUserTurnText, rubric: s.responseRubric },
        content,
        config.modelId,
        config.judgeModel,
        config.judgeModelId,
        toolCalls,
      );
      const responseMinScore = s.responseMinScore ?? 7;
      return {
        ...baseResult,
        passed: passed && judged.score >= responseMinScore,
        // The weaker of the two checks, so a good tool choice can't mask a
        // failing reply in score-based summaries.
        score: Math.min(effectiveScore, judged.score / 10),
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details: {
          ...details,
          responseJudge: {
            score: judged.score,
            minScore: responseMinScore,
            reasoning: judged.reasoning,
            judgeModel: judged.judgeModel,
            biasRisk: judged.biasRisk,
          },
        },
        conversation: messagesToConversation([...messages, finalResponseMessage]),
      };
    }

    if (scenario.type === 'human') {
      const s = scenario as HumanScenario;
      if (config.ci) {
        return {
          ...baseResult,
          passed: false,
          score: null,
          actualOutput: '',
          latencyMs: 0,
          details: runHumanSkipped(),
        };
      }

      // In non-ci mode, run the model to get the actual output but defer scoring
      // (interactive TUI runs after all automated scenarios complete)
      const { content, latencyMs, attempts, request, response } = await invokeModel(
        config.model,
        withSystemPrompt(s.input, config.systemPrompt),
      );
      return {
        ...baseResult,
        passed: false,
        score: null,
        actualOutput: content,
        latencyMs,
        scenarioStartedAt,
        retryAttempts: attempts,
        transport: { request, response },
        details: runHumanPending(),
        _humanScenario: s,
      } as ScenarioResult & { _humanScenario: HumanScenario };
    }

    throw new Error(`Unknown scenario type: ${(scenario as Scenario).type}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[eval] scenario "${scenario.id}" (${scenario.type}) errored: ${message}`);
    return {
      ...baseResult,
      passed: false,
      score: 0,
      actualOutput: `[scenario error] ${message}`,
      latencyMs: 0,
      details: {
        type: 'deterministic',
        match: 'exact',
        expected: '',
        passed: false,
      },
    };
  }
}

export interface RunScenarioResult {
  result: ScenarioResult;
  /** Token counts the provider reported for the Scenario's final model call;
   * undefined when none were reported (never zero). The Judge's own calls are
   * not included. */
  usage?: TokenUsage;
}

/**
 * Runs one Scenario once and returns its result — the same scoring path
 * runEval uses for every Scenario of a suite, without the suite loop, the
 * progress board, human review or file output. Used by the user-facing
 * Evaluation orchestrator, which owns persistence, queueing and progress.
 */
export async function runScenario(
  scenario: Scenario,
  suite: Suite,
  config: RunConfig,
): Promise<RunScenarioResult> {
  const result = await executeScenario(scenario, suite, crypto.randomUUID(), config, {
    count: 0,
    total: 0,
  });
  return { result, usage: extractUsage(result.transport?.response) };
}

export function computeRunSummary(
  results: ScenarioResult[],
  suite: Suite,
  runId: string,
  modelId: string,
  judgeModelId: string,
  startedAt: string,
  systemPrompt?: string,
  sampling?: EvalRun['sampling'],
): EvalRun {
  const scorable = results.filter(
    (r) =>
      r.details.type !== 'skipped' &&
      !(
        r.details.type === 'human' &&
        (r.details.status === 'pending' || r.details.status === 'skipped')
      ),
  );
  const passedScenarios = scorable.filter((r) => r.passed).length;
  const passRate = scorable.length > 0 ? passedScenarios / scorable.length : 1;
  const threshold = suite.suite.passingThreshold ?? 1;
  const passed = passRate >= threshold;
  const totalLatencyMs = results.reduce((sum, r) => sum + r.latencyMs, 0);
  const estimatedCostUsd = results.reduce((sum, r) => sum + r.estimatedCostUsd, 0);

  return {
    id: runId,
    suiteId: suite.suite.id,
    model: modelId,
    judgeModel: judgeModelId,
    startedAt,
    endedAt: new Date().toISOString(),
    passed,
    passRate,
    totalScenarios: results.length,
    scoredScenarios: scorable.length,
    passedScenarios,
    totalLatencyMs,
    estimatedCostUsd,
    systemPrompt: systemPrompt ?? null,
    sampling,
  };
}

// run.scoredScenarios is the denominator passRate was actually computed
// against; older YAML/DB results predate the field, so fall back to
// totalScenarios (which is what they were effectively scored against before
// this distinction existed).
export function getScoredScenarios(run: EvalRun): number {
  return run.scoredScenarios ?? run.totalScenarios;
}

export async function runEval(config: RunConfig): Promise<RunResult> {
  const suite = await loadSuite(config.suiteId, config.suitePaths);
  if (!suite) {
    throw new Error(`Suite "${config.suiteId}" not found in ${config.suitePaths.bundledPath}`);
  }

  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  const humanIndex = { count: 0, total: suite.scenarios.filter((s) => s.type === 'human').length };

  // Execute all scenarios; collect partial results
  console.log(`\n${suite.suite.name}`);
  const board = createProgressBoard(suite.scenarios);
  const results: Array<ScenarioResult & { _humanScenario?: HumanScenario }> = [];
  for (const [index, scenario] of suite.scenarios.entries()) {
    board.markRunning(index);
    const result = await executeScenario(scenario, suite, runId, config, humanIndex);
    board.markDone(index, result);
    results.push(result as ScenarioResult & { _humanScenario?: HumanScenario });
  }
  console.log();

  // Interactive human scoring TUI (only when not in CI mode)
  if (!config.ci) {
    const humanPending = results.filter(
      (r) => r.details.type === 'human' && r.details.status === 'pending' && r._humanScenario,
    );
    let idx = 1;
    for (const r of humanPending) {
      const s = r._humanScenario!;
      const humanDetails = await runHumanInteractive(s, r.actualOutput, idx++, humanPending.length);
      r.details = humanDetails;
      r.passed = humanDetails.status === 'approved';
      r.score = r.passed ? 1 : 0;
    }
  }

  // Strip internal _humanScenario field
  const cleanResults: ScenarioResult[] = results.map(({ _humanScenario: _, ...r }) => r);

  const run = computeRunSummary(
    cleanResults,
    suite,
    runId,
    config.modelId,
    config.judgeModelId,
    startedAt,
    config.systemPrompt,
    config.sampling,
  );

  // Dual-write: SQLite (if store provided) and YAML
  if (config.store) {
    try {
      config.store.saveRun(run, cleanResults);
    } catch (err) {
      console.warn(`[eval] Failed to save to SQLite: ${String(err)}`);
    }
  }

  // Import serializer lazily to avoid circular deps at type level
  const { writeResultYaml, writeResultHtml } = await import('./serializer.js');

  let yamlPath: string;
  try {
    yamlPath = await writeResultYaml(run, cleanResults, config.resultPath);
  } catch (err) {
    throw new Error(`Failed to write YAML result: ${String(err)}`);
  }

  let htmlPath: string | undefined;
  if (!config.noHtml) {
    try {
      htmlPath = await writeResultHtml(run, cleanResults, suite, config.resultPath);
    } catch (err) {
      console.warn(`[eval] Failed to write HTML report: ${String(err)}`);
    }
  }

  return { run, results: cleanResults, yamlPath, htmlPath };
}
