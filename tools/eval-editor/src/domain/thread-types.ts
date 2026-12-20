import { z } from 'zod';

// What the tool reads from a harness API (api/src/routes/v1/threads.handlers.ts: ThreadSummaryResponse
// and ClientThreadDetail, as flattened by toClientMessage). Parsing is deliberately loose: unknown
// fields are ignored, and only what the tool uses is required, so a newer API still works.

export const ThreadSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().default(''),
  updatedAt: z.string(),
  provider: z.string().nullish(),
  model: z.string().nullish(),
});
export type ThreadSummary = z.infer<typeof ThreadSummarySchema>;

export const ThreadMessageSchema = z.object({
  id: z.string(),
  kind: z.string(),
  seq: z.number().int(),
  status: z.string().optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  retryOf: z.string().optional(),
  superseded: z.boolean().optional(),
  content: z.string().optional(),
  toolName: z.string().optional(),
  toolCallId: z.string().optional(),
  inputs: z.record(z.string(), z.unknown()).optional(),
  outputs: z.unknown().optional(),
  // hitl_prompt fields the loop-guard detector reads.
  question: z.string().optional(),
  choices: z.array(z.string()).optional(),
  stepsUsed: z.number().optional(),
  recursionLimit: z.number().optional(),
  summary: z.string().optional(),
});
export type ThreadMessage = z.infer<typeof ThreadMessageSchema>;

export const ThreadDetailSchema = z.object({
  id: z.string().min(1),
  title: z.string().default(''),
  messages: z.array(ThreadMessageSchema),
});
export type ThreadDetail = z.infer<typeof ThreadDetailSchema>;
