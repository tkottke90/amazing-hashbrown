import { useEffect } from 'preact/hooks';
import { signal, useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import { BookPlus } from 'lucide-preact';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ActionButton } from '@/components/chat-message';
import { SkillEvalCaseEditor } from '@/components/skill-evals/eval-case-editor';
import { caseProblem, newCase } from '@/components/skill-evals/eval-case-state';
import { loadSkills, skillList } from '@/hooks/use-skills-panel';
import { fetchEvalExportPreview, type EvalExportPreview } from '@/services/eval-export-api';
import { addCaseToSkill } from '@/services/skill-eval-cases';
import type { EvalCase } from '@/services/skills-manage-api';

// Opened from an assistant message, like Eval Export, but writes straight into a
// skill's evals instead of downloading YAML, and runs nothing (spec 11).
export interface AddToSkillTarget {
  threadId: string;
  seq: number;
}
export const addToSkillTarget = signal<AddToSkillTarget | null>(null);

export function AddToSkillEvalsAction({ threadId, seq }: AddToSkillTarget) {
  return (
    <ActionButton
      label="Add to a skill's evals"
      onClick={() => (addToSkillTarget.value = { threadId, seq })}
    >
      <BookPlus className="size-4" />
    </ActionButton>
  );
}

/** The user message the response answered (the export masks secrets) and the response itself. */
export function draftCaseFromPreview(preview: EvalExportPreview): EvalCase {
  const lastUser = [...preview.turns].reverse().find((t) => typeof t.user === 'string');
  return {
    ...newCase(),
    prompt: lastUser?.user ?? '',
    expected_output: preview.finalAssistantText,
  };
}

export function AddToSkillEvalsForm({
  preview,
  onDone,
}: {
  preview: EvalExportPreview;
  onDone: () => void;
}) {
  const draft = useSignal<EvalCase>(draftCaseFromPreview(preview));
  const skill = useSignal('');
  const busy = useSignal(false);
  const error = useSignal<string | null>(null);

  useEffect(() => {
    if (skillList.value === null) void loadSkills();
  }, []);

  const problem = caseProblem(draft.value);

  async function submit(e: Event) {
    e.preventDefault();
    if (!skill.value || problem) return;
    busy.value = true;
    error.value = null;
    try {
      await addCaseToSkill(skill.value, draft.value);
      onDone();
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Could not add the case';
    } finally {
      busy.value = false;
    }
  }

  return (
    <form onSubmit={submit} class="flex flex-col gap-3" data-testid="add-to-skill-form">
      <p class="text-xs text-muted-foreground">
        Adds this exchange to a skill as an eval case. Nothing runs yet. Secrets in your message are
        masked.
      </p>
      <div class="space-y-1.5">
        <Label htmlFor="add-to-skill">Skill</Label>
        <select
          id="add-to-skill"
          class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          value={skill.value}
          onChange={(e) => (skill.value = (e.target as HTMLSelectElement).value)}
        >
          <option value="">Choose a skill…</option>
          {(skillList.value ?? []).map((s) => (
            <option key={s.name} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <SkillEvalCaseEditor
        evalCase={draft.value}
        index={0}
        onChange={(next) => (draft.value = next)}
        onRemove={onDone}
      />
      {error.value && (
        <p role="alert" class="text-sm text-destructive">
          {error.value}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={!skill.value || !!problem || busy.value}>
          {busy.value ? 'Adding…' : 'Add case'}
        </Button>
      </div>
    </form>
  );
}

function AddToSkillModal({ target }: { target: AddToSkillTarget }) {
  const open = useSignal(true);
  const preview = useSignal<EvalExportPreview | null>(null);
  const loadError = useSignal<string | null>(null);
  const close = () => {
    addToSkillTarget.value = null;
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
    <Modal title="Add to a skill's evals" open={open} onClose={close} onCancel={close}>
      {loadError.value ? (
        <p role="alert" class="text-sm text-destructive">
          {loadError.value}
        </p>
      ) : preview.value ? (
        <AddToSkillEvalsForm preview={preview.value} onDone={close} />
      ) : (
        <p class="text-sm text-muted-foreground">Loading…</p>
      )}
    </Modal>
  );
}

// Mounted once at the app root; rendered only while a target is set.
export function AddToSkillEvalsDialogHost() {
  const target = addToSkillTarget.value;
  if (!target) return null;
  return <AddToSkillModal key={`${target.threadId}:${target.seq}`} target={target} />;
}
