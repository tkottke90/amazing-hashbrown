import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { DialogBody, DialogFooter } from '@tkottke90/preact-dialog';
import { Button } from '@/components/ui/button';
import { CheckModelCard } from '@/pages/evaluations/check-model-card';
import { deleteCustomCase, listCustomCases, saveCustomCase } from '@/services/evaluations-api';
import { loadEvalsAction, saveEvalsAction } from '@/hooks/use-skills-panel';
import type { EvalCase } from '@/services/skills-manage-api';
import { RequestError } from '@/utils/fetch.utils';
import { SkillEvalCaseEditor } from '@/components/skill-evals/eval-case-editor';
import { caseProblem, newCase } from '@/components/skill-evals/eval-case-state';

// A built-in skill's own cases are shipped and read-only; the user's Custom
// Evaluation sits beneath them (spec 11). A user skill has just its evals.json.
async function loadCustom(skill: string): Promise<EvalCase[] | 'not_builtin'> {
  try {
    return await listCustomCases(skill);
  } catch (err) {
    if (err instanceof RequestError && err.code === 'not_builtin_skill') return 'not_builtin';
    throw err;
  }
}

export function SkillEvalsTab({ skillName }: { skillName: string }) {
  const cases = useSignal<EvalCase[] | null>(null);
  const shipped = useSignal<EvalCase[]>([]);
  const builtIn = useSignal(false);
  const saved = useSignal('[]');
  const saving = useSignal(false);
  const runCustom = useSignal(true);
  const loadError = useSignal<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    cases.value = null;
    loadError.value = null;
    void (async () => {
      try {
        const custom = await loadCustom(skillName);
        const suite = await loadEvalsAction(skillName);
        if (cancelled) return;
        builtIn.value = custom !== 'not_builtin';
        shipped.value = builtIn.value ? (suite?.evals ?? []) : [];
        const own = custom === 'not_builtin' ? (suite?.evals ?? []) : custom;
        cases.value = own;
        saved.value = JSON.stringify(own);
      } catch (err) {
        if (!cancelled) loadError.value = err instanceof Error ? err.message : 'Could not load';
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [skillName]);

  const current = cases.value;
  const dirty = current !== null && JSON.stringify(current) !== saved.value;
  const anyProblem = current?.some((c) => caseProblem(c) !== null) ?? false;

  function update(index: number, next: EvalCase) {
    if (current) cases.value = current.map((c, i) => (i === index ? next : c));
  }

  async function save() {
    if (!current) return;
    saving.value = true;
    try {
      if (builtIn.value) {
        const before = JSON.parse(saved.value) as EvalCase[];
        const kept = new Set(current.map((c) => String(c.id)));
        for (const gone of before.filter((c) => !kept.has(String(c.id)))) {
          await deleteCustomCase(skillName, String(gone.id));
        }
        for (const c of current) await saveCustomCase(skillName, c);
        saved.value = JSON.stringify(current);
      } else if (await saveEvalsAction(skillName, { skill_name: skillName, evals: current })) {
        saved.value = JSON.stringify(current);
      }
    } catch (err) {
      loadError.value = err instanceof Error ? err.message : 'Could not save';
    } finally {
      saving.value = false;
    }
  }

  if (loadError.value && current === null) {
    return (
      <DialogBody className="text-sm text-destructive">
        <p role="alert">{loadError.value}</p>
      </DialogBody>
    );
  }
  if (current === null) {
    return <DialogBody className="text-sm text-muted-foreground">Loading…</DialogBody>;
  }

  const canRun =
    !dirty && !anyProblem && (current.length > 0 || (builtIn.value && !runCustom.value));
  const runShipped = builtIn.value && !runCustom.value;

  return (
    <div class="contents">
      <DialogBody className="space-y-4">
        {builtIn.value && (
          <section class="space-y-2" data-testid="shipped-evals">
            <h3 class="text-sm font-medium">Built-in evaluation (read-only)</h3>
            {shipped.value.length === 0 ? (
              <p class="text-sm text-muted-foreground">This skill ships no cases.</p>
            ) : (
              <ul class="space-y-1 text-sm text-muted-foreground">
                {shipped.value.map((c) => (
                  <li key={c.id} class="truncate rounded border border-border px-2 py-1">
                    {c.prompt}
                  </li>
                ))}
              </ul>
            )}
            <h3 class="pt-2 text-sm font-medium">Your custom evaluation</h3>
          </section>
        )}
        {loadError.value && (
          <p role="alert" class="text-sm text-destructive">
            {loadError.value}
          </p>
        )}
        {current.length === 0 && <p class="text-sm text-muted-foreground">No eval cases yet.</p>}
        {current.map((evalCase, index) => (
          <SkillEvalCaseEditor
            key={evalCase.id}
            evalCase={evalCase}
            index={index}
            onChange={(next) => update(index, next)}
            onRemove={() => (cases.value = current.filter((_, i) => i !== index))}
          />
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => (cases.value = [...current, newCase()])}
        >
          + Add case
        </Button>

        <div class="space-y-2 border-t border-border pt-4">
          {builtIn.value && (
            <label class="flex items-center gap-2 text-sm">
              Run
              <select
                aria-label="Which evaluation to run"
                class="rounded-md border border-input bg-background px-2 py-1 text-sm"
                value={runCustom.value ? 'custom' : 'shipped'}
                onChange={(e) =>
                  (runCustom.value = (e.target as HTMLSelectElement).value === 'custom')
                }
              >
                <option value="custom">Your custom evaluation</option>
                <option value="shipped">The built-in evaluation</option>
              </select>
            </label>
          )}
          {canRun ? (
            <CheckModelCard
              title="Run these evals"
              intro="Pick a model to test. Results open as a report you can read per case and per check."
              scope={{ kind: 'skill', skill: skillName, custom: builtIn.value && !runShipped }}
            />
          ) : (
            <p class="text-sm text-muted-foreground" data-testid="run-blocked">
              {dirty
                ? 'Save your changes to run these evals.'
                : anyProblem
                  ? 'Fix the highlighted cases to run these evals.'
                  : 'Add a case to run these evals.'}
            </p>
          )}
        </div>
      </DialogBody>

      <DialogFooter className="border-border">
        <Button
          type="button"
          disabled={saving.value || !dirty || anyProblem}
          onClick={() => void save()}
        >
          {saving.value ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </div>
  );
}
