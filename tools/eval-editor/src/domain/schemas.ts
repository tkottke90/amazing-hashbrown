import { z } from 'zod';

// Ids become file names (data/evals/<id>.yaml), so the pattern doubles as path-traversal protection.
export const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
export const ID_MESSAGE =
  'Use lowercase letters, digits and hyphens, starting with a letter or digit';
export const isValidId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 100 && ID_PATTERN.test(value);

const Id = z.string().max(100, 'At most 100 characters').regex(ID_PATTERN, ID_MESSAGE);

export const SUPPORTED_EXPECT_TYPES = ['tool-call'] as const;
export const ORIGIN_KINDS = ['thread-export', 'hand-written', 'legacy-suite'] as const;
export const ARG_MATCHES = ['exists', 'equals', 'contains', 'oneOf'] as const;

export const CapabilitySchema = z
  .object({
    id: Id,
    name: z.string().min(1, 'Name is required'),
    required: z.boolean(),
    description: z.string(),
    meaning: z.string(),
    trials: z.number().int().min(1, 'At least 1').max(10, 'At most 10'),
    threshold: z.number().int().min(0, 'At least 0').max(100, 'At most 100'),
    minScenarios: z.number().int().min(1, 'At least 1').max(50, 'At most 50'),
    minShouldNotCall: z.number().int().min(0, 'At least 0').max(50, 'At most 50'),
    dependsOn: z.array(Id),
  })
  .strict();
export type Capability = z.infer<typeof CapabilitySchema>;

export const CapabilitiesFileSchema = z
  .object({ capabilities: z.array(CapabilitySchema) })
  .strict()
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.capabilities.forEach((capability, index) => {
      if (seen.has(capability.id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['capabilities', index, 'id'],
          message: `Duplicate capability id "${capability.id}"`,
        });
      }
      seen.add(capability.id);
    });
  });

const OriginSchema = z.object({ kind: z.enum(ORIGIN_KINDS), ref: z.string() }).strict();

const UserTurnSchema = z
  .object({ kind: z.literal('user'), text: z.string().min(1, 'A user turn needs text') })
  .strict();
const ToolTurnSchema = z
  .object({
    kind: z.literal('tool'),
    tool: z.string().min(1, 'A tool turn needs a tool name'),
    args: z.record(z.string(), z.unknown()),
    result: z.unknown(),
  })
  .strict();
const TurnSchema = z.discriminatedUnion('kind', [UserTurnSchema, ToolTurnSchema]);

const ArgCheckSchema = z
  .object({
    path: z.string().min(1, 'Path is required'),
    match: z.enum(ARG_MATCHES),
    value: z.string().optional(),
  })
  .strict();

const ToolCallExpectSchema = z
  .object({
    type: z.literal('tool-call'),
    tool: z.string().min(1, 'Expected tool is required'),
    shouldCall: z.boolean(),
    argChecks: z.array(ArgCheckSchema),
  })
  .strict();
// One member today. Each later type (tool-sequence, llm-judge...) is added here together with its
// grader, so the editor never offers a form with no runner behind it.
const ExpectSchema = z.discriminatedUnion('type', [ToolCallExpectSchema]);

export const EvalSchema = z
  .object({
    id: Id,
    name: z.string().min(1, 'Name is required'),
    purpose: z.string().min(1, 'Purpose is required'),
    capability: Id.optional(),
    origin: OriginSchema,
    input: z.array(TurnSchema).min(1, 'At least one turn is required'),
    expect: ExpectSchema,
  })
  .strict();
export type Eval = z.infer<typeof EvalSchema>;
export type Turn = z.infer<typeof TurnSchema>;
export type ArgCheck = z.infer<typeof ArgCheckSchema>;
export type OriginKind = (typeof ORIGIN_KINDS)[number];

// Reports are written by the runner (bin/eval-run.ts) and read by the tool. Every field added after
// the first version is optional, so older reports still parse.
export const REPORT_STATUSES = ['complete', 'cancelled', 'failed'] as const;
export const ReportSchema = z.object({
  runId: z.string().min(1),
  model: z.string().min(1),
  provider: z.string().optional(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  /** Absent means complete. */
  status: z.enum(REPORT_STATUSES).optional(),
  sampling: z
    .object({ temperature: z.number().optional(), seed: z.number().optional() })
    .optional(),
  harness: z.object({ sha: z.string() }).optional(),
  /** Hash of every eval and capability at run time, so the page can say the data has since changed. */
  dataHash: z.string().optional(),
  judge: z.string().optional(),
  results: z.array(
    z.object({
      evalId: z.string(),
      trials: z.array(z.boolean()),
      /** contentHash of the eval when it ran, so the page can say it has changed since. */
      evalHash: z.string().optional(),
      failureCategory: z.string().optional(),
      transcript: z.string().optional(),
    }),
  ),
});
export type Report = z.infer<typeof ReportSchema>;

export const ValidationFileSchema = z.object({
  evals: z.record(
    z.string(),
    z.object({
      status: z.enum(['valid', 'suspect']),
      hash: z.string(),
      checkedAt: z.string(),
    }),
  ),
});
export type ValidationFile = z.infer<typeof ValidationFileSchema>;

export type ParseResult<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> };

function collectErrors(error: z.ZodError, input: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const path = issue.path.join('.');
    let message = issue.message;
    if (issue.code === 'invalid_union' && path === 'expect') {
      const given = (input as { expect?: { type?: unknown } } | null)?.expect?.type;
      errors['expect.type'] =
        `Unsupported expect type ${JSON.stringify(given)}; supported: ${SUPPORTED_EXPECT_TYPES.join(', ')}`;
      continue;
    }
    if (issue.code === 'unrecognized_keys') message = `Unknown key: ${issue.keys.join(', ')}`;
    if (!(path in errors)) errors[path] = message;
  }
  return errors;
}

function parseWith<T>(schema: z.ZodType<T>, input: unknown): ParseResult<T> {
  const result = schema.safeParse(input);
  return result.success
    ? { ok: true, value: result.data }
    : { ok: false, errors: collectErrors(result.error, input) };
}

export const parseEval = (input: unknown): ParseResult<Eval> => parseWith(EvalSchema, input);
export const parseCapabilities = (input: unknown): ParseResult<{ capabilities: Capability[] }> =>
  parseWith(CapabilitiesFileSchema, input);
export const parseReport = (input: unknown): ParseResult<Report> => parseWith(ReportSchema, input);
export const parseValidation = (input: unknown): ParseResult<ValidationFile> =>
  parseWith(ValidationFileSchema, input);
