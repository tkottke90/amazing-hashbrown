// What the agent drafted from the user's instructions. Nothing in it counts
// until the user accepts it.
import { Button } from '@/components/ui/button';
import type { CurationAction, Decision, ItemDetail } from '@/services/curation-api';
import { Card } from './controls';
import {
  acceptDraft,
  actionKey,
  build,
  currentActions,
  currentDeferred,
  currentInstructions,
  describeAction,
  rejectDraft,
} from './draft';
import { bodyLines, endOf, fromParts } from './split-draft';
import { SplitModal } from './split-editor';

export function ProposalCard({
  name,
  decision,
  detail,
  onDecide,
}: {
  name: string;
  decision: Decision | null;
  /** Null until the page has loaded. */
  detail: ItemDetail | null;
  onDecide: (decision: Decision | null) => void;
}) {
  const instructions = currentInstructions(decision);
  const draft = instructions?.draft;
  if (!instructions || !draft) return null;

  const split = draft.actions.find((a) => a.type === 'split');
  const editLost = split && currentActions(decision).some((a) => a.type === 'replace_content');
  // An adjusted split is still only a proposal.
  const redraft = (next: CurationAction) =>
    onDecide(
      build(
        currentActions(decision),
        {
          ...instructions,
          draft: { ...draft, actions: draft.actions.map((a) => (a.type === next.type ? next : a)) },
        },
        currentDeferred(decision),
      ),
    );

  const lines = split && detail ? bodyLines(detail.content) : null;
  const segments = split?.type === 'split' ? fromParts(split.parts) : [];

  return (
    <Card title="Proposed by the agent">
      {draft.note && <p className="text-sm text-muted-foreground">{draft.note}</p>}
      <ul className="flex flex-col gap-2 text-sm">
        {draft.actions.map((action) => (
          <li key={actionKey(action)} className="flex flex-col gap-1">
            <span>{describeAction(action)}</span>
            {action.type === 'replace_content' && (
              <pre className="max-h-96 overflow-auto rounded-md border border-border p-2 text-xs whitespace-pre-wrap">
                {action.body}
              </pre>
            )}
          </li>
        ))}
      </ul>
      {lines && detail && (
        <>
          <ul className="flex flex-col gap-1 text-sm">
            {segments.map((seg, i) => (
              <li key={seg.start} className="flex justify-between gap-2">
                <span className="min-w-0 truncate">{seg.drop ? 'Dropped' : seg.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  lines {seg.start}–{endOf(segments, i, lines.length)}
                </span>
              </li>
            ))}
          </ul>
          <SplitModal
            name={name}
            saveLabel="Save"
            initial={segments}
            lines={lines}
            taxonomy={detail.taxonomy}
            onAccept={(parts) => redraft({ type: 'split', parts })}
            trigger={
              <Button type="button" variant="outline" size="sm" className="self-start">
                Adjust boundaries
              </Button>
            }
          />
        </>
      )}
      {editLost && (
        <p className="text-sm text-destructive">Accepting drops your edit to the text.</p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onDecide(rejectDraft(decision))}
        >
          Reject
        </Button>
        <Button type="button" size="sm" onClick={() => onDecide(acceptDraft(decision))}>
          Accept
        </Button>
      </div>
    </Card>
  );
}
