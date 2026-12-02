import { useEffect } from 'preact/hooks';
import { signal, useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import { FlaskConical } from 'lucide-preact';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ActionButton } from '@/components/chat-message';
import {
  createEvalExport,
  fetchEvalExportPreview,
  type EvalExportPreview,
  type EvalExportRequest,
  type EvalExportType,
} from '@/services/eval-export-api';

// The Eval Export dialog (GLOSSARY.md; ADR-0080) is opened from two places —
// the assistant-message action and the Thread Report's deep link — so both
// just set this signal and the single <EvalExportDialogHost /> (mounted once
// at the app root, like MovePrompts) does the rest.
export interface EvalExportTarget {
  threadId: string;
  seq: number;
}
export const evalExportTarget = signal<EvalExportTarget | null>(null);

export function openEvalExport(target: EvalExportTarget): void {
  evalExportTarget.value = target;
}

export function ExportEvalAction({ threadId, seq }: EvalExportTarget) {
  return (
    <ActionButton label="Export as eval case" onClick={() => openEvalExport({ threadId, seq })}>
      <FlaskConical className="size-4" />
    </ActionButton>
  );
}

const TYPE_LABELS: Record<EvalExportType, string> = {
  'tool-call': 'Tool call',
  'tool-sequence': 'Tool sequence',
  'llm-judge': 'LLM judge',
  deterministic: 'Deterministic',
};

// The `tool` field takes a leading `!` to assert the tool is NOT called.
export interface ExportDraft {
  type: EvalExportType;
  id: string;
  name: string;
  purpose: string;
  tool: string;
  rubric: string;
  match: 'contains' | 'exact' | 'regex';
  expected: string;
}

// Returns the request body, or null while a required field is still blank —
// the dialog's Download stays disabled so no placeholder can reach a file.
export function toExportRequest(seq: number, d: ExportDraft): EvalExportRequest | null {
  const base = { seq, id: d.id.trim(), name: d.name.trim(), purpose: d.purpose.trim() };
  if (!base.id || !base.name || !base.purpose) return null;
  switch (d.type) {
    case 'tool-call':
    case 'tool-sequence':
      return d.tool.trim() ? { ...base, type: d.type, tool: d.tool.trim() } : null;
    case 'llm-judge':
      return d.rubric.trim() ? { ...base, type: 'llm-judge', rubric: d.rubric.trim() } : null;
    case 'deterministic':
      return d.expected.trim()
        ? { ...base, type: 'deterministic', match: d.match, expected: d.expected }
        : null;
  }
}

// Blob + anchor on purpose (no showSaveFilePicker): deterministic in tests.
function downloadYaml(filename: string, yaml: string): void {
  const url = URL.createObjectURL(new Blob([yaml], { type: 'application/yaml' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function EvalExportForm({
  threadId,
  seq,
  preview,
  onDone,
}: {
  threadId: string;
  seq: number;
  preview: EvalExportPreview;
  onDone: () => void;
}) {
  const suggested = preview.suggestedToolCalls[0]?.name ?? '';
  const draft = useSignal<ExportDraft>({
    type: preview.allowedTypes[0] ?? 'llm-judge',
    id: preview.defaultId,
    name: preview.defaultName,
    purpose: `Regression: captured from thread ${threadId}`,
    tool: '',
    rubric: '',
    match: 'contains',
    expected: '',
  });
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);
  const set = (patch: Partial<ExportDraft>) => (draft.value = { ...draft.value, ...patch });
  const body = toExportRequest(seq, draft.value);
  const type = draft.value.type;

  async function submit(e: Event) {
    e.preventDefault();
    if (!body) return;
    busy.value = true;
    error.value = null;
    try {
      const { filename, yaml } = await createEvalExport(threadId, body);
      downloadYaml(filename, yaml);
      onDone();
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Export failed';
    } finally {
      busy.value = false;
    }
  }

  return (
    <form onSubmit={submit} class="flex flex-col gap-3" data-testid="eval-export-form">
      <p class="text-xs text-muted-foreground">
        Exports the conversation up to this response as one eval scenario. Earlier assistant replies
        are not included — only your messages and tool results.
      </p>
      {preview.incomplete && (
        <p role="alert" class="rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
          Incomplete source: {preview.incompleteReason}. The note is added to the purpose.
        </p>
      )}
      <p class="text-xs" data-testid="eval-export-redactions">
        {preview.redactions.length === 0
          ? 'No credential-like text was found. This check is best-effort — review the file before sharing it.'
          : `${preview.redactions.length} credential-like value(s) were redacted (${[
              ...new Set(preview.redactions.map((r) => r.kind)),
            ].join(', ')}). Detection is best-effort — review the file before sharing it.`}
      </p>

      <Label>
        Scenario type
        <select
          class="mt-1 w-full rounded-md border bg-background p-2 text-sm"
          value={type}
          onInput={(e) => set({ type: (e.target as HTMLSelectElement).value as EvalExportType })}
        >
          {preview.allowedTypes.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABELS[t]}
            </option>
          ))}
        </select>
      </Label>

      {(type === 'tool-call' || type === 'tool-sequence') && (
        <Label>
          Expected tool (prefix with ! to assert it is not called)
          <Input
            value={draft.value.tool}
            placeholder={suggested ? `Actual call: ${suggested}` : ''}
            onInput={(e) => set({ tool: (e.target as HTMLInputElement).value })}
          />
        </Label>
      )}
      {type === 'llm-judge' && (
        <Label>
          Rubric
          <Textarea
            value={draft.value.rubric}
            onInput={(e) => set({ rubric: (e.target as HTMLTextAreaElement).value })}
          />
        </Label>
      )}
      {type === 'deterministic' && (
        <>
          <Label>
            Match
            <select
              class="mt-1 w-full rounded-md border bg-background p-2 text-sm"
              value={draft.value.match}
              onInput={(e) =>
                set({ match: (e.target as HTMLSelectElement).value as ExportDraft['match'] })
              }
            >
              <option value="contains">contains</option>
              <option value="exact">exact</option>
              <option value="regex">regex</option>
            </select>
          </Label>
          <Label>
            Expected text
            <Input
              value={draft.value.expected}
              onInput={(e) => set({ expected: (e.target as HTMLInputElement).value })}
            />
          </Label>
        </>
      )}

      <Label>
        Purpose — why does this scenario matter?
        <Textarea
          value={draft.value.purpose}
          onInput={(e) => set({ purpose: (e.target as HTMLTextAreaElement).value })}
        />
      </Label>
      <Label>
        Name
        <Input
          value={draft.value.name}
          onInput={(e) => set({ name: (e.target as HTMLInputElement).value })}
        />
      </Label>
      <Label>
        Scenario id
        <Input
          value={draft.value.id}
          onInput={(e) => set({ id: (e.target as HTMLInputElement).value })}
        />
      </Label>

      {error.value && (
        <p role="alert" class="text-sm text-destructive">
          {error.value}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!body || busy.value}>
          {busy.value ? 'Exporting…' : 'Download'}
        </Button>
      </div>
    </form>
  );
}

function EvalExportModal({ target }: { target: EvalExportTarget }) {
  const open = useSignal(true);
  const preview = useSignal<EvalExportPreview | null>(null);
  const loadError = useSignal<string | null>(null);
  const close = () => {
    evalExportTarget.value = null;
  };

  useEffect(() => {
    let cancelled = false;
    fetchEvalExportPreview(target.threadId, target.seq)
      .then((p) => {
        if (!cancelled) preview.value = p;
      })
      .catch((err: unknown) => {
        if (!cancelled) loadError.value = err instanceof Error ? err.message : 'Failed to load';
      });
    return () => {
      cancelled = true;
    };
  }, [target.threadId, target.seq]);

  return (
    <Modal title="Export as eval case" open={open} onClose={close} onCancel={close}>
      {loadError.value ? (
        <p role="alert" class="text-sm text-destructive">
          {loadError.value}
        </p>
      ) : preview.value ? (
        <EvalExportForm
          threadId={target.threadId}
          seq={target.seq}
          preview={preview.value}
          onDone={close}
        />
      ) : (
        <p class="text-sm text-muted-foreground">Loading…</p>
      )}
    </Modal>
  );
}

// Rendered only while a target is set: a closed preact-dialog <dialog> stays
// in the DOM, so an always-mounted modal would add a stray dialog to every page.
export function EvalExportDialogHost() {
  const target = evalExportTarget.value;
  if (!target) return null;
  return <EvalExportModal key={`${target.threadId}:${target.seq}`} target={target} />;
}
