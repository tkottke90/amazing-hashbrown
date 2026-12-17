import { z } from 'zod';
import { isValidDir, isSafeBasename, FILE_DIRS } from '@tkottke90/skills-manager';
import type {
  SkillsManager,
  Skill,
  SkillSummary,
  CreateSkillInput,
  EditSkillInput,
  EvalSuite,
} from '@tkottke90/skills-manager';

// Plain, Express-agnostic handler functions — no req/res anywhere, same idiom
// as settings.handlers.ts/projects.handlers.ts. This file declares its own
// local HandlerFailure/HandlerResult (rather than importing the narrower
// type from threads.handlers.ts) because it needs both a 409 status (gated
// skill delete) and fieldErrors (zod validation) at once — settings.handlers.ts
// does the same thing for the same reason.

export interface HandlerFailure {
  ok: false;
  status: 400 | 404 | 409 | 500;
  error: string;
  fieldErrors?: Record<string, string[]>;
}

export type HandlerResult<T> = { ok: true; data: T } | HandlerFailure;

function ok<T>(data: T): HandlerResult<T> {
  return { ok: true, data };
}

function notFound(error: string): HandlerFailure {
  return { ok: false, status: 404, error };
}

function invalid(error: string, fieldErrors?: Record<string, string[]>): HandlerFailure {
  return { ok: false, status: 400, error, fieldErrors };
}

function conflict(error: string): HandlerFailure {
  return { ok: false, status: 409, error };
}

function serverError(error: string): HandlerFailure {
  return { ok: false, status: 500, error };
}

function isEnoent(err: unknown): boolean {
  return !!err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT';
}

function skillExists(manager: SkillsManager, name: string): boolean {
  return manager.list().some((s) => s.name === name);
}

function mapCreateSkillError(err: unknown): HandlerFailure {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('already exists')) return conflict(message);
  if (message.includes('Invalid skill name')) return invalid(message);
  return serverError(message);
}

// ---- Request body schemas ----------------------------------------------------
// Only `name`/`description` are checked for non-emptiness here — the
// manager's own NAME_RE/length check remains the single source of truth for
// name *format*, mapped to 400 via mapCreateSkillError above rather than
// duplicated in a zod regex.

const MetadataSchema = z.record(z.string(), z.string());

const CreateSkillSchema = z.object({
  name: z.string().min(1, 'name is required'),
  description: z.string().min(1, 'description is required'),
  body: z.string(),
  license: z.string().optional(),
  compatibility: z.string().optional(),
  metadata: MetadataSchema.optional(),
  allowedTools: z.string().optional(),
  tools: z.string().optional(),
});

const EditSkillSchema = z.object({
  description: z.string().min(1).optional(),
  body: z.string().optional(),
  license: z.string().optional(),
  compatibility: z.string().optional(),
  metadata: MetadataSchema.optional(),
  allowedTools: z.string().optional(),
  tools: z.string().optional(),
  enabled: z.boolean().optional(),
});

// One schema per Check kind, discriminated on `kind` — each kind keeps its own
// fields rather than sharing an option bag (see EvalCheck in skills-manager).
const EvalCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('contains'), text: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('not_contains'), text: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('calls_tool'),
      tool: z.string().min(1),
      arg: z
        .object({ name: z.string().min(1), contains: z.string() })
        .strict()
        .optional(),
    })
    .strict(),
  z.object({ kind: z.literal('not_calls_tool'), tool: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal('matches'),
      pattern: z
        .string()
        .min(1)
        .refine(
          (p) => {
            try {
              new RegExp(p);
              return true;
            } catch {
              return false;
            }
          },
          { message: 'Invalid regular expression' },
        ),
    })
    .strict(),
]);

export const EvalCaseSchema = z.object({
  id: z.union([z.number(), z.string()]),
  prompt: z.string(),
  expected_output: z.string(),
  files: z.array(z.string()).optional(),
  assertions: z.array(z.string()).optional(),
  checks: z.array(EvalCheckSchema).optional(),
});

const EvalSuiteSchema = z.object({
  skill_name: z.string(),
  evals: z.array(EvalCaseSchema),
});

// ---- File path safety ---------------------------------------------------------
// SkillsManager.readFile/writeFile/deleteFile join `basename` straight into a
// filesystem path with no validation of their own — isValidDir/isSafeBasename
// (imported above from @tkottke90/skills-manager) are where path-traversal
// protection lives, shared with the model-facing skill-artifact tools so
// there's exactly one copy of this check rather than one per caller.

// ---- Handlers -------------------------------------------------------------

export interface SkillListItemWithBadges extends SkillSummary {
  hasScripts?: boolean;
  hasReferences?: boolean;
  hasEvals?: boolean;
}

// hasEvals reuses the same "no evals yet" detection as getSkillEvalsHandler
// rather than reading the manager's on-disk layout directly.
async function hasEvals(manager: SkillsManager, name: string): Promise<boolean> {
  try {
    const suite = await manager.loadEvals(name);
    return suite.evals.length > 0;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (message.includes('No evals found for skill')) return false;
    throw err;
  }
}

async function withBadges(
  manager: SkillsManager,
  summary: SkillSummary,
): Promise<SkillListItemWithBadges> {
  const skill = await manager.load(summary.name);
  return {
    ...summary,
    hasScripts: Object.keys(skill.scripts).length > 0,
    hasReferences: Object.keys(skill.references).length > 0,
    hasEvals: await hasEvals(manager, summary.name),
  };
}

export async function searchSkillsHandler(
  manager: SkillsManager,
  q?: string,
  all?: boolean,
): Promise<HandlerResult<{ skills: SkillListItemWithBadges[] }>> {
  if (!all) return ok({ skills: manager.search(q) });
  // Badge presence is only computed for the admin (all=true) listing — the
  // plain q= path backs the chat slash-command autocomplete, hit on every
  // keystroke, and shouldn't pay for the extra per-skill I/O.
  const skills = await Promise.all(manager.list().map((s) => withBadges(manager, s)));
  return ok({ skills });
}

export async function getSkillHandler(
  manager: SkillsManager,
  name: string,
): Promise<HandlerResult<Skill>> {
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  try {
    return ok(await manager.load(name));
  } catch (err) {
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function createSkillHandler(
  manager: SkillsManager,
  body: unknown,
): Promise<HandlerResult<Skill>> {
  const parsed = CreateSkillSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Validation failed',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  try {
    return ok(await manager.create(parsed.data as CreateSkillInput));
  } catch (err) {
    return mapCreateSkillError(err);
  }
}

export async function editSkillHandler(
  manager: SkillsManager,
  name: string,
  body: unknown,
): Promise<HandlerResult<Skill>> {
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  const parsed = EditSkillSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Validation failed',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  try {
    return ok(await manager.edit(name, parsed.data as EditSkillInput));
  } catch (err) {
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function deleteSkillHandler(
  manager: SkillsManager,
  name: string,
  gatedNames: readonly string[],
): Promise<HandlerResult<{ deleted: true }>> {
  // Checked before existence or any manager call — this is a business rule
  // independent of whether the skill happens to exist right now.
  if (gatedNames.includes(name)) {
    return conflict(`Skill "${name}" is required by tool-gating and cannot be deleted`);
  }
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  try {
    await manager.delete(name);
    return ok({ deleted: true });
  } catch (err) {
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function readSkillFileHandler(
  manager: SkillsManager,
  name: string,
  dir: string,
  basename: string,
): Promise<HandlerResult<{ content: string }>> {
  if (!isValidDir(dir)) return invalid(`dir must be one of: ${FILE_DIRS.join(', ')}`);
  if (!isSafeBasename(basename)) return invalid('Invalid file name');
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  try {
    const content = await manager.readFile(name, dir, basename);
    return ok({ content });
  } catch (err) {
    if (isEnoent(err)) return notFound(`File "${basename}" not found`);
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function writeSkillFileHandler(
  manager: SkillsManager,
  name: string,
  dir: string,
  basename: string,
  body: unknown,
): Promise<HandlerResult<{ saved: true }>> {
  if (!isValidDir(dir)) return invalid(`dir must be one of: ${FILE_DIRS.join(', ')}`);
  if (!isSafeBasename(basename)) return invalid('Invalid file name');
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  const content = (body as { content?: unknown } | null)?.content;
  if (typeof content !== 'string') return invalid('content is required');
  try {
    await manager.writeFile(name, dir, basename, content);
    return ok({ saved: true });
  } catch (err) {
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function deleteSkillFileHandler(
  manager: SkillsManager,
  name: string,
  dir: string,
  basename: string,
): Promise<HandlerResult<{ deleted: true }>> {
  if (!isValidDir(dir)) return invalid(`dir must be one of: ${FILE_DIRS.join(', ')}`);
  if (!isSafeBasename(basename)) return invalid('Invalid file name');
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  try {
    await manager.deleteFile(name, dir, basename);
    return ok({ deleted: true });
  } catch (err) {
    if (isEnoent(err)) return notFound(`File "${basename}" not found`);
    return serverError(err instanceof Error ? err.message : String(err));
  }
}

export async function getSkillEvalsHandler(
  manager: SkillsManager,
  name: string,
): Promise<HandlerResult<EvalSuite>> {
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  try {
    return ok(await manager.loadEvals(name));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // No evals/evals.json yet is not an error from this endpoint's
    // perspective — always hand back a valid, possibly-empty suite.
    if (message.includes('No evals found for skill')) {
      return ok({ skill_name: name, evals: [] });
    }
    return serverError(message);
  }
}

export async function saveSkillEvalsHandler(
  manager: SkillsManager,
  name: string,
  body: unknown,
): Promise<HandlerResult<{ saved: true }>> {
  if (!skillExists(manager, name)) return notFound(`Skill "${name}" not found`);
  const parsed = EvalSuiteSchema.safeParse(body);
  if (!parsed.success) {
    return invalid(
      'Validation failed',
      parsed.error.flatten().fieldErrors as Record<string, string[]>,
    );
  }
  try {
    await manager.saveEvals(name, parsed.data as EvalSuite);
    return ok({ saved: true });
  } catch (err) {
    return serverError(err instanceof Error ? err.message : String(err));
  }
}
