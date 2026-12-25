// Choosing to move a page to another wiki. Picking one only opens the dialog, so
// a stray pick records nothing.
import { useSignal } from '@preact/signals';
import { Modal } from '@tkottke90/preact-dialog';
import { useEffect } from 'preact/hooks';
import { Button } from '@/components/ui/button';
import { fetchMoveTargets, type CurationAction, type MoveTarget } from '@/services/curation-api';
import { FIELD, TagChecks } from './controls';

export function MovePage({
  itemId,
  name,
  blocked,
  onMove,
}: {
  itemId: string;
  name: string;
  /** Instructions are waiting, so the page has to stay where it is. */
  blocked: boolean;
  onMove: (action: CurationAction) => void;
}) {
  const targets = useSignal<MoveTarget[]>([]);
  const error = useSignal<string | null>(null);
  const picked = useSignal<MoveTarget | null>(null);
  const keep = useSignal<string[]>([]);
  const open = useSignal(false);

  useEffect(() => {
    fetchMoveTargets(itemId).then(
      (data) => (targets.value = data.targets ?? []),
      (err: Error) => (error.value = err.message),
    );
  }, [itemId]);

  if (error.value) return <p className="w-full text-xs text-destructive">{error.value}</p>;
  if (!targets.value.length) return null;
  const target = picked.value;

  return (
    <>
      <select
        aria-label="Move to wiki"
        className={`${FIELD} max-w-full`}
        value="-"
        disabled={blocked}
        onChange={(e) => {
          const select = e.target as HTMLSelectElement;
          const next = targets.value.find((t) => t.wikiId === select.value);
          select.value = '-';
          if (!next) return;
          picked.value = next;
          keep.value = next.unknownTags;
          open.value = true;
        }}
      >
        <option value="-" disabled>
          Move to wiki…
        </option>
        {targets.value.map((t) => (
          <option key={t.wikiId} value={t.wikiId}>
            {t.wikiId}
          </option>
        ))}
      </select>
      {blocked && (
        <p className="w-full text-xs text-muted-foreground">
          To move this page, first finish or remove its instructions.
        </p>
      )}
      <Modal
        title={`Move ${name}`}
        className="my-auto w-[min(32rem,92vw)] max-w-none bg-background dark:bg-background"
        open={open}
      >
        {open.value && target && (
          <div className="mt-3 flex flex-col gap-4 text-sm">
            <p>
              Move to <strong>{target.wikiId}</strong>. Links to the page follow it.
            </p>
            {target.problem ? (
              <p className="text-destructive">Cannot move there: {target.problem}</p>
            ) : (
              target.unknownTags.length > 0 && (
                <>
                  <p className="text-muted-foreground">
                    {target.wikiId} does not list these tags. Ticked ones are kept and added to it;
                    the others come off the page.
                  </p>
                  <TagChecks
                    choices={target.unknownTags}
                    selected={keep.value}
                    onChange={(tags) => (keep.value = tags)}
                  />
                </>
              )
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={() => (open.value = false)}>
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={Boolean(target.problem)}
                onClick={() => {
                  onMove({
                    type: 'move',
                    to: target.wikiId,
                    dropTags: target.unknownTags.filter((tag) => !keep.value.includes(tag)),
                  });
                  open.value = false;
                }}
              >
                Move
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
