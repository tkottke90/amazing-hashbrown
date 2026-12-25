import { cn } from '@/lib/utils';
import type { CurationItem } from '@/services/curation-api';
import { itemKind, itemState, type ItemState } from './draft';

const UNREGISTERED = 'Unregistered wikis';

/** Findings by wiki; folders not yet registered get a group of their own. */
export function groupItems(items: CurationItem[]): [string, CurationItem[]][] {
  const groups = new Map<string, CurationItem[]>();
  for (const item of items) {
    const name = item.targetKind === 'wiki' ? UNREGISTERED : item.wikiId;
    groups.set(name, [...(groups.get(name) ?? []), item]);
  }
  return [...groups];
}

const MARKS: Record<ItemState, [string, string]> = {
  accept: ['✓', 'Accepted'],
  keep: ['–', 'Kept'],
  pending: ['…', 'Pending'],
  review: ['?', 'To review'],
  undecided: ['●', 'Undecided'],
};

function mark(item: CurationItem): [string, string] {
  return MARKS[itemState(item.decision)];
}

export function ItemList({
  items,
  selectedId,
  onSelect,
}: {
  items: CurationItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <>
      {groupItems(items).map(([name, group]) => (
        <section key={name}>
          <h2 className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground">
            {name} · {group.length}
          </h2>
          <ul>
            {group.map((item) => {
              const [symbol, state] = mark(item);
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={item.id === selectedId}
                    className={cn(
                      'flex w-full items-center gap-2 px-4 py-2 text-left hover:bg-muted/50',
                      item.id === selectedId && 'bg-muted',
                    )}
                    onClick={() => onSelect(item.id)}
                  >
                    <span className="w-3 text-xs" role="img" aria-label={state}>
                      {symbol}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {item.path || item.wikiId}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {itemKind(item.findings)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </>
  );
}
