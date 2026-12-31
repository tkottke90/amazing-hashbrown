// Small form pieces the item detail composes.
import { useSignal } from '@preact/signals';
import type { ComponentChildren } from 'preact';
import { Button } from '@/components/ui/button';
import type { PageOption, PageRef } from '@/services/curation-api';

export const FIELD = 'rounded-md border border-border bg-background px-2 py-1.5 text-sm';

export function Card({ title, children }: { title: string; children: ComponentChildren }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** A page dropdown that fires as soon as one is picked. */
export function PagePicker({
  label,
  pages,
  exclude,
  chosen,
  onPick,
}: {
  label: string;
  pages: PageOption[];
  exclude: PageRef;
  /** The page already picked, shown as selected. */
  chosen?: PageRef;
  onPick: (ref: PageRef) => void;
}) {
  const others = pages.filter((p) => p.wikiId !== exclude.wikiId || p.path !== exclude.path);
  const picked = others.findIndex((p) => p.wikiId === chosen?.wikiId && p.path === chosen.path);
  return (
    <select
      aria-label={label}
      className={`${FIELD} max-w-full`}
      value={picked < 0 ? '-' : String(picked)}
      onChange={(e) => {
        const picked = others[Number((e.target as HTMLSelectElement).value)];
        if (picked) onPick({ wikiId: picked.wikiId, path: picked.path });
      }}
    >
      <option value="-" disabled>
        {label}…
      </option>
      {others.map((p, i) => (
        <option key={`${p.wikiId}:${p.path}`} value={String(i)}>
          {p.title} ({p.wikiId}: {p.path})
        </option>
      ))}
    </select>
  );
}

export function TextEditor({
  initial,
  onSave,
}: {
  initial: string;
  onSave: (body: string) => void;
}) {
  const open = useSignal(false);
  const text = useSignal(initial);
  if (!open.value) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => (open.value = true)}>
        Edit text
      </Button>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2">
      <textarea
        aria-label="Page text"
        rows={10}
        className={`${FIELD} w-full font-mono`}
        value={text.value}
        onInput={(e) => (text.value = (e.target as HTMLTextAreaElement).value)}
      />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => (open.value = false)}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => {
            onSave(text.value);
            open.value = false;
          }}
        >
          Use this text
        </Button>
      </div>
    </div>
  );
}

export const PAGE_TYPES = [
  'entity',
  'concept',
  'comparison',
  'query',
  'summary',
  'episode',
  'runbook',
];

export function TagChecks({
  choices,
  selected,
  onChange,
}: {
  choices: string[];
  selected: string[];
  onChange: (tags: string[]) => void;
}) {
  return (
    <fieldset className="flex flex-wrap gap-3 text-sm">
      <legend className="text-xs text-muted-foreground">Tags</legend>
      {choices.map((tag) => (
        <label key={tag} className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={selected.includes(tag)}
            onChange={() =>
              onChange(
                selected.includes(tag) ? selected.filter((t) => t !== tag) : [...selected, tag],
              )
            }
          />
          {tag}
        </label>
      ))}
    </fieldset>
  );
}

export function MetadataEditor({
  frontmatter,
  taxonomy,
  onSave,
}: {
  frontmatter: Record<string, unknown>;
  taxonomy: string[];
  onSave: (metadata: Record<string, unknown>) => void;
}) {
  const open = useSignal(false);
  const title = useSignal(String(frontmatter.title ?? ''));
  const type = useSignal(String(frontmatter.type ?? 'concept'));
  const tags = useSignal<string[]>(
    Array.isArray(frontmatter.tags) ? frontmatter.tags.map(String) : [],
  );
  if (!open.value) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => (open.value = true)}>
        Edit metadata
      </Button>
    );
  }
  // Tags already on the page stay listed even when the taxonomy lacks them.
  const choices = [...new Set([...taxonomy, ...tags.value])];

  function save() {
    onSave({
      title: title.value.trim(),
      type: type.value,
      tags: tags.value,
      // A page missing these cannot be written at all.
      sources: Array.isArray(frontmatter.sources) ? frontmatter.sources.map(String) : [],
      ...(frontmatter.created ? {} : { created: new Date().toISOString().slice(0, 10) }),
    });
    open.value = false;
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Title
        <input
          className={FIELD}
          value={title.value}
          onInput={(e) => (title.value = (e.target as HTMLInputElement).value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        Type
        <select
          className={FIELD}
          value={type.value}
          onChange={(e) => (type.value = (e.target as HTMLSelectElement).value)}
        >
          {PAGE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      <TagChecks choices={choices} selected={tags.value} onChange={(next) => (tags.value = next)} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => (open.value = false)}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={!title.value.trim()} onClick={save}>
          Use these values
        </Button>
      </div>
    </div>
  );
}

/** A change in the user's own words. It waits until drafting is asked for. */
export function InstructionInput({ onAdd }: { onAdd: (text: string) => void }) {
  const text = useSignal('');
  function add(e: Event) {
    e.preventDefault();
    onAdd(text.value.trim());
    text.value = '';
  }
  return (
    <form className="flex items-center gap-2" onSubmit={add}>
      <input
        aria-label="Instruction for the agent"
        placeholder="Tell the agent what to do"
        maxLength={2000}
        className={`${FIELD} min-w-0 flex-1`}
        value={text.value}
        onInput={(e) => (text.value = (e.target as HTMLInputElement).value)}
      />
      <Button type="submit" size="sm" variant="outline" disabled={!text.value.trim()}>
        Add
      </Button>
    </form>
  );
}
