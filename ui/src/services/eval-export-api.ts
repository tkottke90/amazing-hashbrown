import { RequestError, request } from '@/utils/fetch.utils';

// Mirrors api/src/routes/v1/threads.handlers.ts's EvalExportPreview (Eval
// Export — see GLOSSARY.md, ADR-0080).
export type EvalExportType = 'tool-call' | 'tool-sequence' | 'llm-judge' | 'deterministic';

export interface EvalExportTurn {
  user?: string;
  tool?: string;
  args?: Record<string, unknown>;
  result?: unknown;
}

export interface EvalExportPreview {
  turns: EvalExportTurn[];
  finalAssistantText: string;
  suggestedToolCalls: { name: string; args: unknown }[];
  allowedTypes: EvalExportType[];
  incomplete: boolean;
  incompleteReason?: string;
  redactions: { kind: string; path: string }[];
  defaultId: string;
  defaultName: string;
}

export type EvalExportRequest = {
  seq: number;
  id: string;
  name: string;
  purpose: string;
} & (
  | { type: 'tool-call' | 'tool-sequence'; tool: string }
  | { type: 'llm-judge'; rubric: string }
  | { type: 'deterministic'; match: 'contains' | 'exact' | 'regex'; expected: string }
);

function evalExportUrl(threadId: string): string {
  return `/api/v1/threads/${encodeURIComponent(threadId)}/eval-export`;
}

export function fetchEvalExportPreview(threadId: string, seq: number): Promise<EvalExportPreview> {
  return request<EvalExportPreview>(`${evalExportUrl(threadId)}?seq=${seq}`);
}

// The POST answers with YAML text (a downloadable file), not JSON, so it
// can't go through request<T>.
export async function createEvalExport(
  threadId: string,
  body: EvalExportRequest,
): Promise<{ filename: string; yaml: string }> {
  const res = await fetch(evalExportUrl(threadId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new RequestError(err.error ?? `Request failed: ${res.status}`, res.status);
  }
  return { filename: `${body.id}.yaml`, yaml: await res.text() };
}
