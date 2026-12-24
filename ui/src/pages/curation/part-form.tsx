// The fields for one part of a split.
import { useSignal } from '@preact/signals';
import { Button } from '@/components/ui/button';
import { FIELD, PAGE_TYPES, TagChecks } from './controls';
import type { PartEdit } from './split-draft';

export interface PartFormProps {
  initial: PartEdit;
  original: string;
  /** The first part keeps the page's path, so its type and place are fixed. */
  first: boolean;
  onSave: (edit: PartEdit) => void;
  onCancel: () => void;
  taxonomy: string[];
}

export function PartForm({ initial, original, first, onSave, onCancel, taxonomy }: PartFormProps) {
  const edit = useSignal(initial);
  const set = (change: Partial<PartEdit>) => (edit.value = { ...edit.value, ...change });
  const value = (e: Event) => (e.target as HTMLInputElement).value;
  const rewritten = edit.value.text !== original;

  return (
    <div className="flex flex-col gap-3 pt-3 text-sm">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Name
        <input
          className={FIELD}
          value={edit.value.title}
          onInput={(e) => set({ title: value(e) })}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Type
        <select
          className={FIELD}
          disabled={first}
          value={edit.value.type}
          onChange={(e) => set({ type: value(e) })}
        >
          {PAGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <TagChecks
        choices={[...new Set([...taxonomy, ...edit.value.tags])]}
        selected={edit.value.tags}
        onChange={(tags) => set({ tags })}
      />
      <div className="flex gap-3">
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
          First line
          <input
            type="number"
            className={`${FIELD} w-full`}
            disabled={first || rewritten}
            value={edit.value.first}
            onInput={(e) => set({ first: Number(value(e)) })}
          />
        </label>
        <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-muted-foreground">
          Last line
          <input
            type="number"
            className={`${FIELD} w-full`}
            disabled={rewritten}
            value={edit.value.last}
            onInput={(e) => set({ last: Number(value(e)) })}
          />
        </label>
      </div>
      {!first && (
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={edit.value.drop}
            onChange={() => set({ drop: !edit.value.drop })}
          />
          Drop these lines (no page is created)
        </label>
      )}
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Text
        <textarea
          rows={8}
          className={`${FIELD} font-mono`}
          value={edit.value.text}
          onInput={(e) => set({ text: value(e) })}
        />
      </label>
      {rewritten && (
        <p className="text-xs text-muted-foreground">
          Edited text locks this page’s lines.{' '}
          <button type="button" className="underline" onClick={() => set({ text: original })}>
            Revert to original
          </button>
        </p>
      )}
      {/* Stuck to the bottom of the column, so it is in reach however long the form. */}
      <div className="sticky bottom-0 flex justify-end gap-2 border-t border-border bg-background py-2">
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!edit.value.title.trim()}
          onClick={() => onSave(edit.value)}
        >
          Save
        </Button>
      </div>
    </div>
  );
}
