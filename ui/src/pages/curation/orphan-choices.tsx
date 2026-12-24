// The pages that could link to an orphan, ticked and then added together so the
// card does not close on the first one.
import { useSignal } from '@preact/signals';
import { Button } from '@/components/ui/button';
import type { PageOption, PageRef, Suggestion } from '@/services/curation-api';
import { PagePicker } from './controls';

const keyOf = (ref: PageRef) => `${ref.wikiId}:${ref.path}`;

const GROUPS = [
  { role: 'hub', label: 'Hub pages' },
  { role: 'related', label: 'Related pages' },
] as const;

export function OrphanChoices({
  self,
  suggestions,
  pages,
  linked,
  onLinks,
}: {
  self: PageRef;
  suggestions: Suggestion[];
  pages: PageOption[];
  /** The pages already chosen to link here. */
  linked: PageRef[];
  onLinks: (from: PageRef[]) => void;
}) {
  const offered = new Set(suggestions.map((s) => keyOf(s.from)));
  const added = useSignal(linked.filter((ref) => !offered.has(keyOf(ref))));
  const ticked = useSignal(linked.map(keyOf));
  const toggle = (key: string) =>
    (ticked.value = ticked.value.includes(key)
      ? ticked.value.filter((k) => k !== key)
      : [...ticked.value, key]);

  const row = (from: PageRef, reason?: string) => {
    const key = keyOf(from);
    const title = pages.find((p) => keyOf(p) === key)?.title ?? from.path;
    return (
      <label key={key} className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          aria-label={title}
          checked={ticked.value.includes(key)}
          onChange={() => toggle(key)}
        />
        <span className="min-w-0 break-words">
          {title}{' '}
          <span className="text-xs text-muted-foreground">
            {from.wikiId === self.wikiId ? from.path : key}
          </span>
          {reason && <span className="block text-xs text-muted-foreground">{reason}</span>}
        </span>
      </label>
    );
  };

  const group = (label: string, rows: ReturnType<typeof row>[]) =>
    rows.length > 0 && (
      <fieldset key={label} className="flex flex-col gap-2">
        <legend className="mb-1 text-xs font-medium text-muted-foreground">{label}</legend>
        {rows}
      </fieldset>
    );

  const chosen = [...suggestions.map((s) => s.from), ...added.value].filter((ref) =>
    ticked.value.includes(keyOf(ref)),
  );

  return (
    <div className="flex w-full flex-col gap-3">
      {GROUPS.map(({ role, label }) =>
        group(
          label,
          suggestions.filter((s) => s.role === role).map((s) => row(s.from, s.reason)),
        ),
      )}
      {group(
        'Added by you',
        added.value.map((ref) => row(ref)),
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!chosen.length}
          onClick={() => onLinks(chosen)}
        >
          Add links
        </Button>
        <PagePicker
          label="Other page"
          pages={pages}
          exclude={self}
          onPick={(ref) => {
            const key = keyOf(ref);
            if (!offered.has(key) && !added.value.some((a) => keyOf(a) === key)) {
              added.value = [...added.value, ref];
            }
            if (!ticked.value.includes(key)) ticked.value = [...ticked.value, key];
          }}
        />
      </div>
    </div>
  );
}
