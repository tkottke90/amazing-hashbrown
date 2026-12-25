import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { Button } from '@/components/ui/button';
import {
  fetchItemDetail,
  type CurationAction,
  type CurationItem,
  type Decision,
  type ItemDetail as Detail,
  type PageOption,
} from '@/services/curation-api';
import {
  cardState,
  choose,
  chooseAll,
  clearCard,
  deferCard,
  findingKey,
  prune,
  SPLIT_KEY,
  TEXT_KEY,
  type CardRef,
} from './cards';
import { Card, MetadataEditor, PagePicker, TextEditor } from './controls';
import { currentActions, currentDeferred, currentInstructions, draftTags } from './draft';
import { MovePage } from './move-page';
import { FindingCard } from './finding-card';
import { ItemHeader } from './item-header';
import { CHOSEN, DecisionCard, type Settling } from './settled-card';
import { bodyLines, fromParts, type Segment } from './split-draft';
import { ProposalCard } from './proposal-card';
import { SplitCard } from './split-card';
import { SplitModal } from './split-editor';

/** Render with `key={item.id}`: it loads its page once. */
export function ItemDetail({
  item,
  pages,
  onDecide,
}: {
  item: CurationItem;
  pages: PageOption[];
  onDecide: (decision: Decision | null) => void;
}) {
  const detail = useSignal<Detail | null>(null);
  const error = useSignal<string | null>(null);

  useEffect(() => {
    fetchItemDetail(item.id).then(
      (data) => (detail.value = data),
      (err: Error) => (error.value = err.message),
    );
  }, []);

  const actions = currentActions(item.decision);
  const act = (action: CurationAction) => onDecide(choose(item, action));
  // Everything that rebuilds a decision passes here, so no card stays deferred
  // once a choice deals with it.
  const decide = (decision: Decision | null) => onDecide(prune(item, decision));
  const settling = (card: CardRef): Settling => ({
    state: cardState(item, card),
    onDefer: () => onDecide(deferCard(item, card)),
    onClear: () => onDecide(clearCard(item, card)),
  });
  // A card's buttons replace its own choice, not add to it.
  const without = (card: CardRef) => ({ ...item, decision: clearCard(item, card) });
  const actFrom = (card: CardRef) => (action: CurationAction) =>
    onDecide(choose(without(card), action));
  const self = { wikiId: item.wikiId, path: item.path };
  // The editor starts from what has already been chosen, so saving keeps it.
  const chosen = actions.find((a) => a.type === 'set_metadata');
  const isPage = item.targetKind === 'page';
  // A rewrite has to be readable before it is accepted.
  const rewrite = [...actions, ...(item.recommendation ?? [])].find(
    (a) => a.type === 'replace_content',
  );

  // The chosen split, else the proposed one.
  const split = [...actions, ...(item.recommendation ?? [])].find((a) => a.type === 'split');
  const oversized = item.findings.find((f) => f.check === 'page_size');
  const deferred = currentDeferred(item.decision);
  const showSplit = isPage && Boolean(split || oversized || deferred.includes(SPLIT_KEY));
  const splitCard: CardRef = oversized
    ? { key: findingKey(oversized), finding: oversized }
    : { key: SPLIT_KEY };
  const textCard: CardRef = { key: TEXT_KEY };
  const text = rewrite?.type === 'replace_content' ? rewrite.body : null;
  const whole = (): Segment[] => [
    {
      start: 1,
      title: String(detail.value!.frontmatter.title ?? item.path),
      type: String(detail.value!.frontmatter.type ?? 'concept'),
      tags: draftTags(detail.value!.frontmatter, []),
      drop: false,
      text: null,
    },
  ];

  return (
    <>
      <div className="shrink-0 border-b border-border px-6 py-4 shadow-sm">
        <ItemHeader item={item} content={detail.value?.content ?? ''} onDecide={decide} />
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-6" data-testid="curation-cards">
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {error.value && (
            <p role="alert" className="text-sm text-destructive">
              {error.value}
            </p>
          )}

          <ProposalCard
            name={item.path}
            decision={item.decision}
            detail={detail.value}
            onDecide={decide}
          />

          {isPage && (text !== null || deferred.includes(TEXT_KEY)) && (
            <DecisionCard title="Proposed text" settling={settling(textCard)}>
              {text !== null && (
                <>
                  <pre className="max-h-96 overflow-auto whitespace-pre-wrap text-xs">{text}</pre>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={`self-start ${CHOSEN}`}
                    aria-pressed={actions.some((a) => a.type === 'replace_content')}
                    onClick={() => actFrom(textCard)({ type: 'replace_content', body: text })}
                  >
                    Use this text
                  </Button>
                </>
              )}
            </DecisionCard>
          )}

          {detail.value && (
            <>
              {showSplit && (
                <SplitCard
                  name={item.path}
                  message={oversized?.message ?? null}
                  initial={split?.type === 'split' ? fromParts(split.parts) : whole()}
                  lines={bodyLines(detail.value.content)}
                  taxonomy={detail.value.taxonomy}
                  onAccept={(parts) => actFrom(splitCard)({ type: 'split', parts })}
                  settling={settling(splitCard)}
                />
              )}

              {item.findings
                // The split card carries the oversized message.
                .filter((finding) => !(isPage && finding === oversized))
                .map((finding) => {
                  const card = { key: findingKey(finding), finding };
                  return (
                    <FindingCard
                      key={card.key}
                      item={item}
                      finding={finding}
                      detail={detail.value!}
                      pages={pages}
                      actions={currentActions(clearCard(item, card))}
                      onAction={actFrom(card)}
                      onLinks={(from) =>
                        onDecide(
                          chooseAll(
                            without(card),
                            from.map((ref) => ({ type: 'add_link', from: ref, to: self })),
                          ),
                        )
                      }
                      settling={settling(card)}
                    />
                  );
                })}

              {isPage && (
                <Card title="Other changes">
                  <div className="flex flex-wrap items-start gap-2">
                    <TextEditor
                      initial={detail.value.content}
                      onSave={(body) => act({ type: 'replace_content', body })}
                    />
                    <MetadataEditor
                      frontmatter={{
                        ...detail.value.frontmatter,
                        ...(chosen?.type === 'set_metadata' ? chosen.metadata : {}),
                      }}
                      taxonomy={detail.value.taxonomy}
                      onSave={(metadata) => act({ type: 'set_metadata', metadata })}
                    />
                    {!showSplit && (
                      <SplitModal
                        name={item.path}
                        initial={whole()}
                        lines={bodyLines(detail.value.content)}
                        taxonomy={detail.value.taxonomy}
                        onAccept={(parts) => act({ type: 'split', parts })}
                        trigger={
                          <Button type="button" variant="outline" size="sm">
                            Split page
                          </Button>
                        }
                      />
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => act({ type: 'delete' })}
                    >
                      Delete page
                    </Button>
                    <MovePage
                      key={item.id}
                      itemId={item.id}
                      name={item.path}
                      blocked={Boolean(currentInstructions(item.decision))}
                      // Replaces everything: there is nothing to keep beside a move.
                      onMove={(action) => onDecide({ kind: 'accept', actions: [action] })}
                    />
                    <PagePicker
                      label="Delete and move links to"
                      pages={pages}
                      exclude={self}
                      onPick={(replacement) => act({ type: 'delete', replacement })}
                    />
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </>
  );
}
