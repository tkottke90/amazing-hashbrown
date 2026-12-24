// What stays in view while the user works through an item's cards: what the
// item is, what has been decided, and the choices that cover the whole item.
import { useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import { X } from 'lucide-preact';
import { Button, buttonVariants } from '@/components/ui/button';
import type { CurationItem, Decision } from '@/services/curation-api';
import { DirectionBox } from './controls';
import { actionKey, currentActions, describeAction, toDecision } from './draft';

function TextModal({ title, label, content }: { title: string; label: string; content: string }) {
  // The text is rendered only once asked for: a closed dialog stays in the page.
  const opens = useSignal(0);
  return (
    <Modal
      title={title}
      className="my-auto w-[min(56rem,92vw)] max-w-none bg-background lg:max-w-none dark:bg-background"
      onOpen={() => opens.value++}
      trigger={
        <Button type="button" variant="outline" size="sm">
          {label}
        </Button>
      }
    >
      {opens.value > 0 && (
        <div className="mt-3 max-h-[70vh] overflow-auto rounded-md border border-border py-2 font-mono text-xs">
          {content.split('\n').map((line, i) => (
            <div key={i} className="flex gap-3 px-2">
              <span className="w-8 shrink-0 select-none text-right text-muted-foreground">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 whitespace-pre-wrap break-words">{line}</span>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function ItemHeader({
  item,
  content,
  onDecide,
  onDirect,
}: {
  item: CurationItem;
  /** Empty until the page has loaded. */
  content: string;
  onDecide: (decision: Decision | null) => void;
  onDirect: (text: string) => Promise<void>;
}) {
  const actions = currentActions(item.decision);
  const isPage = item.targetKind === 'page';
  const name = item.path || item.wikiId;
  const { recommendation } = item;

  return (
    <header className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{name}</h2>
          <p className="text-xs text-muted-foreground">{item.wikiId}</p>
        </div>
        <div className="flex shrink-0 gap-2">
          {content && (
            <TextModal
              title={name}
              label={item.targetKind === 'source' ? 'Show file' : 'Show text'}
              content={content}
            />
          )}
          {isPage && (
            <a
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
              href={`/wiki?view=document&domain=${encodeURIComponent(item.wikiId)}&page=${encodeURIComponent(item.path)}`}
            >
              Open page
            </a>
          )}
        </div>
      </div>

      {!item.analysedAt && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for a recommendation…
        </p>
      )}
      {recommendation ? (
        <p className="line-clamp-3 text-sm text-muted-foreground">
          Recommended: {recommendation.map(describeAction).join(', ')}. {item.note}
        </p>
      ) : (
        item.note && <p className="line-clamp-3 text-sm text-muted-foreground">{item.note}</p>
      )}

      {/* The buttons sit beside <details>: a summary cannot hold other controls.
          They wrap below it when the panel is narrow, and never cover it. */}
      <div className="flex flex-wrap items-start justify-end gap-2">
        <details className="mr-auto min-w-0">
          <summary className="cursor-pointer py-1 text-sm font-medium">
            Decisions{' '}
            <span
              data-testid="decision-count"
              className="rounded-full bg-muted px-2 text-xs text-muted-foreground"
            >
              {item.decision?.kind === 'keep' ? 'Kept' : actions.length}
            </span>
          </summary>
          <div className="max-h-28 overflow-y-auto pt-1 pl-4 text-sm">
            {item.decision?.kind === 'keep' && <p>Keep as is.</p>}
            {!item.decision && <p className="text-muted-foreground">Not decided yet.</p>}
            {actions.length > 0 && (
              <ul className="flex flex-col gap-1">
                {actions.map((action) => (
                  <li key={actionKey(action)} className="flex items-center justify-between gap-2">
                    <span>{describeAction(action)}</span>
                    <button
                      type="button"
                      aria-label={`Undo: ${describeAction(action)}`}
                      className="rounded p-1 text-muted-foreground hover:text-foreground"
                      onClick={() =>
                        onDecide(
                          toDecision(actions.filter((a) => actionKey(a) !== actionKey(action))),
                        )
                      }
                    >
                      <X className="size-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onDecide({ kind: 'keep' })}
          >
            Keep as is
          </Button>
          {recommendation && (
            <Button
              type="button"
              size="sm"
              onClick={() => onDecide({ kind: 'accept', actions: recommendation })}
            >
              Accept recommendation
            </Button>
          )}
        </div>
      </div>

      {isPage && item.analysedAt && <DirectionBox onSend={onDirect} />}
    </header>
  );
}
