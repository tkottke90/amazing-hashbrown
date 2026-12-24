// What stays in view while the user works through an item's cards: what the
// item is, what has been decided, and the choices that cover the whole item.
import { useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import { X } from 'lucide-preact';
import { Button, buttonVariants } from '@/components/ui/button';
import type { CurationItem, Decision } from '@/services/curation-api';
import { InstructionInput } from './controls';
import {
  acceptActions,
  actionKey,
  addInstruction,
  build,
  currentActions,
  currentDeferred,
  currentInstructions,
  describeAction,
  removeInstruction,
  toDecision,
} from './draft';
import { deferredLabel } from './cards';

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

function DecisionRow({ label, onUndo }: { label: string; onUndo: () => void }) {
  return (
    <li className="flex items-center justify-between gap-2">
      <span className="min-w-0 break-words">{label}</span>
      <button
        type="button"
        aria-label={`Undo: ${label}`}
        className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
        onClick={onUndo}
      >
        <X className="size-4" />
      </button>
    </li>
  );
}

export function ItemHeader({
  item,
  content,
  onDecide,
}: {
  item: CurationItem;
  /** Empty until the page has loaded. */
  content: string;
  onDecide: (decision: Decision | null) => void;
}) {
  const actions = currentActions(item.decision);
  const isPage = item.targetKind === 'page';
  const name = item.path || item.wikiId;
  const { recommendation } = item;
  const instructions = currentInstructions(item.decision);
  const state = instructions?.draft ? 'To review' : 'Pending';
  const deferred = currentDeferred(item.decision);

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

      {/* The buttons float beside <details>, since a summary cannot hold other
          controls. A float keeps them still when the block opens, and drops the
          summary below them, not under them, when the panel is narrow. */}
      <div className="flow-root">
        <div className="float-right flex gap-2">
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
              onClick={() => onDecide(acceptActions(item.decision, recommendation))}
            >
              Accept recommendation
            </Button>
          )}
        </div>
        <details>
          <summary className="w-fit cursor-pointer py-1 text-sm font-medium">
            Decisions{' '}
            <span
              data-testid="decision-count"
              className="rounded-full bg-muted px-2 text-xs text-muted-foreground"
            >
              {item.decision?.kind === 'keep'
                ? 'Kept'
                : actions.length + (instructions?.texts.length ?? 0) + deferred.length}
            </span>
          </summary>
          <div className="clear-both max-h-28 overflow-y-auto pt-1 pl-4 text-sm">
            {item.decision?.kind === 'keep' && <p>Keep as is.</p>}
            {!item.decision && <p className="text-muted-foreground">Not decided yet.</p>}
            {(actions.length > 0 || instructions || deferred.length > 0) && (
              <ul className="flex flex-col gap-1">
                {actions.map((action) => (
                  <DecisionRow
                    key={actionKey(action)}
                    label={describeAction(action)}
                    onUndo={() =>
                      onDecide(
                        toDecision(
                          actions.filter((a) => actionKey(a) !== actionKey(action)),
                          item.decision,
                        ),
                      )
                    }
                  />
                ))}
                {deferred.map((key) => (
                  <DecisionRow
                    key={key}
                    label={`Deferred: ${deferredLabel(key)}`}
                    onUndo={() =>
                      onDecide(
                        build(
                          actions,
                          instructions,
                          deferred.filter((other) => other !== key),
                        ),
                      )
                    }
                  />
                ))}
                {instructions?.texts.map((text, i) => (
                  <DecisionRow
                    key={`${i}:${text}`}
                    label={`${state}: “${text}”`}
                    onUndo={() => onDecide(removeInstruction(item.decision, i))}
                  />
                ))}
              </ul>
            )}
          </div>
          {instructions?.error && (
            <p role="alert" className="pl-4 text-sm text-destructive">
              {instructions.error}
            </p>
          )}
          {isPage && (
            <div className="clear-both pt-2 pl-4">
              <InstructionInput onAdd={(text) => onDecide(addInstruction(item.decision, text))} />
            </div>
          )}
        </details>
      </div>
    </header>
  );
}
