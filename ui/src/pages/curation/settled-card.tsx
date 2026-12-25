// A card asking for one decision. Once settled it collapses to the choice, and
// opening it shows the same controls again.
import { Check, ChevronDown, Pause } from 'lucide-preact';
import type { ComponentChildren } from 'preact';
import { Button } from '@/components/ui/button';
import type { CardState } from './cards';
import { Card } from './controls';

// How a chosen button looks, on any card.
export const CHOSEN =
  'aria-pressed:border-green-600 aria-pressed:bg-green-50 aria-pressed:text-green-900 dark:aria-pressed:bg-green-950/40 dark:aria-pressed:text-green-100';

export interface Settling {
  state: CardState;
  onDefer: () => void;
  onClear: () => void;
}

const STYLE = {
  accept: {
    word: 'Accepted',
    Icon: Check,
    box: 'border-green-300 dark:border-green-800',
    head: 'bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-100',
    dot: 'bg-green-600',
  },
  defer: {
    word: 'Deferred',
    Icon: Pause,
    box: 'border-amber-300 dark:border-amber-800',
    head: 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-100',
    dot: 'bg-amber-600',
  },
};

export function DecisionCard({
  title,
  settling: { state, onDefer, onClear },
  children,
}: {
  title: string;
  settling: Settling;
  children: ComponentChildren;
}) {
  const footer = (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={state.state === 'defer'}
        className="aria-pressed:border-amber-600 aria-pressed:bg-amber-50 aria-pressed:text-amber-900 dark:aria-pressed:bg-amber-950/40 dark:aria-pressed:text-amber-100"
        onClick={onDefer}
      >
        Defer
      </Button>
      {state.state !== 'undecided' && (
        <button
          type="button"
          className="ml-auto text-xs text-muted-foreground underline hover:text-foreground"
          onClick={onClear}
        >
          Clear choice
        </button>
      )}
    </div>
  );

  if (state.state === 'undecided') {
    return (
      <Card title={title}>
        {children}
        {footer}
      </Card>
    );
  }

  const { word, Icon, box, head, dot } = STYLE[state.state];
  return (
    // Keyed by the choice, so a new one closes the card again.
    <details
      key={`${state.state}:${state.headline}`}
      className={`group shrink-0 overflow-hidden rounded-xl border bg-card ${box}`}
    >
      <summary
        className={`flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden ${head}`}
      >
        <span className={`grid size-6 shrink-0 place-items-center rounded-full text-white ${dot}`}>
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold break-words">{state.headline}</span>
          <span className="text-xs break-words opacity-70">
            {word} · {title}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1 text-xs opacity-70">
          Change
          <ChevronDown className="size-3.5 group-open:rotate-180" aria-hidden="true" />
        </span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-border p-4">
        {children}
        {footer}
      </div>
    </details>
  );
}
