import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { EvalCase } from '@/services/skills-manage-api';
import {
  CHECK_KINDS,
  caseProblem,
  checksOf,
  kindInfo,
  statementsOf,
  withCheckAdded,
  withCheckRemoved,
  withCheckValue,
  withStatements,
  type CheckKind,
} from './eval-case-state';

// One case: what the user says, and what the response should do. Statements are
// the default; other kinds of check sit behind "Add another kind of check".
export function SkillEvalCaseEditor({
  evalCase,
  index,
  onChange,
  onRemove,
}: {
  evalCase: EvalCase;
  index: number;
  onChange: (next: EvalCase) => void;
  onRemove: () => void;
}) {
  const id = String(evalCase.id);
  const problem = caseProblem(evalCase);
  const checks = checksOf(evalCase);
  return (
    <div class="space-y-3 rounded-lg border border-border p-3" data-testid="eval-case">
      <div class="flex items-center justify-between">
        <span class="text-xs font-medium text-muted-foreground">Case {index + 1}</span>
        <Button type="button" size="xs" variant="ghost" onClick={onRemove}>
          Remove
        </Button>
      </div>
      <div class="space-y-1.5">
        <Label htmlFor={`eval-prompt-${id}`}>What the user says</Label>
        <Textarea
          id={`eval-prompt-${id}`}
          rows={2}
          value={evalCase.prompt}
          onInput={(e) =>
            onChange({ ...evalCase, prompt: (e.target as HTMLTextAreaElement).value })
          }
        />
      </div>
      <div class="space-y-1.5">
        <Label htmlFor={`eval-statements-${id}`}>The response should (one sentence per line)</Label>
        <Textarea
          id={`eval-statements-${id}`}
          rows={3}
          value={statementsOf(evalCase).join('\n')}
          onInput={(e) =>
            onChange(withStatements(evalCase, (e.target as HTMLTextAreaElement).value))
          }
        />
        <p class="text-xs text-muted-foreground">
          A judge model answers yes or no to each sentence, with a reason. Needs a judge to run.
        </p>
      </div>
      {checks.map((check, i) => {
        const info = kindInfo(check.kind);
        return (
          <div key={i} class="flex items-center gap-2">
            <span class="w-44 shrink-0 text-xs text-muted-foreground">{info.label}</span>
            <Input
              aria-label={info.label}
              placeholder={info.placeholder}
              value={
                check.kind === 'matches' ? check.pattern : 'tool' in check ? check.tool : check.text
              }
              onInput={(e) =>
                onChange(withCheckValue(evalCase, i, (e.target as HTMLInputElement).value))
              }
            />
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={`Remove check: ${info.label}`}
              onClick={() => onChange(withCheckRemoved(evalCase, i))}
            >
              ×
            </Button>
          </div>
        );
      })}
      <select
        aria-label="Add another kind of check"
        class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        value=""
        onChange={(e) => {
          const select = e.target as HTMLSelectElement;
          if (select.value) onChange(withCheckAdded(evalCase, select.value as CheckKind));
          select.value = '';
        }}
      >
        <option value="">+ Add another kind of check</option>
        {CHECK_KINDS.filter((k) => !k.advanced).map((k) => (
          <option key={k.kind} value={k.kind}>
            {k.label} (no judge needed)
          </option>
        ))}
        <optgroup label="Advanced">
          {CHECK_KINDS.filter((k) => k.advanced).map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label} (no judge needed)
            </option>
          ))}
        </optgroup>
      </select>
      <details>
        <summary class="cursor-pointer text-xs text-muted-foreground">Optional</summary>
        <div class="mt-2 space-y-1.5">
          <Label htmlFor={`eval-expected-${id}`}>A good answer looks like</Label>
          <Textarea
            id={`eval-expected-${id}`}
            rows={2}
            value={evalCase.expected_output}
            onInput={(e) =>
              onChange({ ...evalCase, expected_output: (e.target as HTMLTextAreaElement).value })
            }
          />
        </div>
      </details>
      {problem && (
        <p role="alert" class="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}
