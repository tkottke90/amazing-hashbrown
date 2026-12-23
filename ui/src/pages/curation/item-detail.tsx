import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { X } from 'lucide-preact';
import { Button } from '@/components/ui/button';
import {
  fetchItemDetail,
  type CurationAction,
  type CurationItem,
  type Decision,
  type ItemDetail as Detail,
  type PageOption,
} from '@/services/curation-api';
import { Card, MetadataEditor, PagePicker, TextEditor } from './controls';
import { actionKey, currentActions, describeAction, toDecision, withAction } from './draft';
import { FindingCard } from './finding-card';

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
  const act = (action: CurationAction) => onDecide(toDecision(withAction(actions, action)));
  const self = { wikiId: item.wikiId, path: item.path };
  // The editor starts from what has already been chosen, so saving keeps it.
  const chosen = actions.find((a) => a.type === 'set_metadata');
  const isPage = item.targetKind === 'page';
  // A rewrite has to be readable before it is accepted.
  const rewrite = [...actions, ...(item.recommendation ?? [])].find(
    (a) => a.type === 'replace_content',
  );

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="truncate text-lg font-semibold">{item.path || item.wikiId}</h2>
          <p className="text-xs text-muted-foreground">{item.wikiId}</p>
        </div>
        {isPage && (
          <a
            className="shrink-0 text-sm underline"
            href={`/wiki?view=document&domain=${encodeURIComponent(item.wikiId)}&page=${encodeURIComponent(item.path)}`}
          >
            Open page
          </a>
        )}
      </header>

      {!item.analysedAt && (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for a recommendation…
        </p>
      )}
      {item.note && !item.recommendation && (
        <p className="text-sm text-muted-foreground">{item.note}</p>
      )}

      {item.recommendation && (
        <Card title={`Recommended: ${item.recommendation.map(describeAction).join(', ')}`}>
          {item.note && <p className="text-sm text-muted-foreground">{item.note}</p>}
          <Button
            type="button"
            size="sm"
            className="self-start"
            onClick={() => onDecide({ kind: 'accept', actions: item.recommendation! })}
          >
            Accept
          </Button>
        </Card>
      )}

      {rewrite?.type === 'replace_content' && (
        <Card title="Proposed text">
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap text-xs">{rewrite.body}</pre>
        </Card>
      )}

      <Card title="Your decision">
        {item.decision?.kind === 'keep' && <p className="text-sm">Keep as is.</p>}
        {!item.decision && <p className="text-sm text-muted-foreground">Not decided yet.</p>}
        {actions.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm">
            {actions.map((action) => (
              <li key={actionKey(action)} className="flex items-center justify-between gap-2">
                <span>{describeAction(action)}</span>
                <button
                  type="button"
                  aria-label={`Undo: ${describeAction(action)}`}
                  className="rounded p-1 text-muted-foreground hover:text-foreground"
                  onClick={() =>
                    onDecide(toDecision(actions.filter((a) => actionKey(a) !== actionKey(action))))
                  }
                >
                  <X className="size-4" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => onDecide({ kind: 'keep' })}
        >
          Keep as is
        </Button>
      </Card>

      {error.value && (
        <p role="alert" className="text-sm text-destructive">
          {error.value}
        </p>
      )}

      {detail.value && (
        <>
          {item.findings.map((finding) => (
            <FindingCard
              key={`${finding.check}:${finding.message}`}
              item={item}
              finding={finding}
              detail={detail.value!}
              pages={pages}
              actions={actions}
              onAction={act}
            />
          ))}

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
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => act({ type: 'delete' })}
                >
                  Delete page
                </Button>
                <PagePicker
                  label="Delete and move links to"
                  pages={pages}
                  exclude={self}
                  onPick={(replacement) => act({ type: 'delete', replacement })}
                />
              </div>
            </Card>
          )}

          {detail.value.content && (
            <Card title={item.targetKind === 'source' ? 'Current file' : 'Current text'}>
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap text-xs">
                {detail.value.content}
              </pre>
            </Card>
          )}
        </>
      )}
    </div>
  );
}
