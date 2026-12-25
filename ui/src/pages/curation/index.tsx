// Review page for the open Curation Run. Nothing is written until Apply.
import { useEffect } from 'preact/hooks';
import { useSignal } from '@preact/signals';
import { Layout } from '@/components/layout';
import { Button } from '@/components/ui/button';
import {
  curationDrafting,
  curationItems,
  curationLoaded,
  curationRun,
  refreshCuration,
} from '@/hooks/use-curation';
import { useTitle } from '@/hooks/use-title';
import { showToast } from '@/lib/toast';
import {
  addPage,
  applyRun,
  CurationError,
  discardRun,
  draftInstructions,
  fetchPageOptions,
  postDecisions,
  putDecision,
  type CurationItem,
  type Decision,
  type PageOption,
  type PageRef,
} from '@/services/curation-api';
import { CollectProgress, curationTitle } from './collect-progress';
import { FIELD, PagePicker } from './controls';
import { checkLabel, itemState, type ItemState } from './draft';
import { ItemDetail } from './item-detail';
import { ItemList } from './item-list';
import { RunActions } from './run-actions';

type StateFilter = 'all' | ItemState;

const matchesState = (item: CurationItem, state: StateFilter) =>
  state === 'all' || itemState(item.decision) === state;

function replaceItem(next: CurationItem) {
  curationItems.value = curationItems.value.map((i) => (i.id === next.id ? next : i));
}

async function decide(item: CurationItem, decision: Decision | null) {
  // Shown at once, so a second click builds on the first.
  replaceItem({ ...item, decision });
  try {
    replaceItem(await putDecision(item.id, decision));
  } catch (err) {
    showToast('error', (err as Error).message);
    await refreshCuration();
  }
}

function Results({ items }: { items: CurationItem[] }) {
  const done = items.filter((i) => i.result);
  const count = (status: string) => done.filter((i) => i.result!.status === status).length;
  return (
    <div className="flex flex-col gap-3 p-6">
      <h1 className="text-xl font-semibold">Curation applied</h1>
      <p className="text-sm">
        {count('applied')} applied, {count('skipped')} skipped, {count('failed')} failed.
      </p>
      <ul className="flex flex-col gap-1 text-sm">
        {done
          .filter((i) => i.result!.status !== 'applied')
          .map((i) => (
            <li key={i.id}>
              {i.wikiId}: {i.path} — {i.result!.message}
            </li>
          ))}
      </ul>
      <a className="text-sm underline" href="/wiki">
        Back to the wiki
      </a>
    </div>
  );
}

// path prop is consumed by preact-iso's Router for route matching
export function CurationView(_props: { path?: string }) {
  const { setPageTitle, resetPageTitle } = useTitle();
  const pages = useSignal<PageOption[]>([]);
  const selectedId = useSignal<string | null>(null);
  const typeFilter = useSignal('all');
  const stateFilter = useSignal<StateFilter>('all');
  const confirming = useSignal<'apply' | 'discard' | null>(null);
  const problems = useSignal<string[]>([]);
  const applied = useSignal<CurationItem[] | null>(null);
  const busy = useSignal(false);

  useEffect(() => {
    applied.value = null;
    void refreshCuration();
    fetchPageOptions().then(
      (list) => (pages.value = list),
      (err: Error) => showToast('error', err.message),
    );
  }, []);

  const run = curationRun.value;
  const items = curationItems.value;
  const title = curationTitle(run?.status, items);
  useEffect(() => setPageTitle(title), [title]);
  // Not every page sets its own title, so a count must not be left behind.
  useEffect(
    () => () => {
      resetPageTitle();
    },
    [],
  );

  if (applied.value) {
    return (
      <Layout>
        <Results items={applied.value} />
      </Layout>
    );
  }
  if (!run) {
    return (
      <Layout>
        <div className="p-6 text-sm">
          {curationLoaded.value ? (
            <p>
              No curation run is open. Start one from the{' '}
              <a className="underline" href="/wiki">
                Wiki page
              </a>
              .
            </p>
          ) : (
            <p>Loading…</p>
          )}
        </div>
      </Layout>
    );
  }

  const checks = [...new Set(items.flatMap((i) => i.findings.map((f) => f.check)))];
  const shown = items.filter(
    (i) =>
      matchesState(i, stateFilter.value) &&
      (typeFilter.value === 'all' || i.findings.some((f) => f.check === typeFilter.value)),
  );
  const selected = items.find((i) => i.id === selectedId.value) ?? shown[0] ?? null;
  const count = (state: StateFilter) => items.filter((i) => matchesState(i, state)).length;

  async function bulk(decision: 'accept' | 'keep') {
    try {
      const view = await postDecisions(
        shown.map((i) => i.id),
        decision,
      );
      curationItems.value = view.items;
    } catch (err) {
      showToast('error', (err as Error).message);
    }
  }

  const inRun = new Set(items.map((i) => `${i.wikiId}:${i.path}`));
  async function add(ref: PageRef) {
    try {
      const item = await addPage(ref);
      // Shown whatever the filters were.
      typeFilter.value = 'all';
      stateFilter.value = 'all';
      await refreshCuration();
      selectedId.value = item.id;
    } catch (err) {
      showToast('error', (err as Error).message);
    }
  }

  async function draft() {
    try {
      await draftInstructions();
    } catch (err) {
      showToast('error', (err as Error).message);
    }
    // Asked again, not taken from the reply, which may be older than a broadcast.
    await refreshCuration();
  }

  async function confirm() {
    busy.value = true;
    problems.value = [];
    try {
      if (confirming.value === 'apply') {
        const view = await applyRun();
        applied.value = view.items;
      } else {
        await discardRun();
      }
      confirming.value = null;
      await refreshCuration();
    } catch (err) {
      const conflicts = err instanceof CurationError ? err.conflicts : [];
      problems.value = [(err as Error).message, ...conflicts];
    } finally {
      busy.value = false;
    }
  }

  return (
    <Layout>
      <div className="flex h-full flex-col">
        <header className="shrink-0 border-b border-border px-6 py-3">
          <h1 className="text-lg font-semibold">Wiki curation</h1>
          <p className="text-xs text-muted-foreground">
            Started {new Date(run.createdAt).toLocaleString()}
            {run.provider && ` · ${run.provider} / ${run.model}`}
          </p>
          {run.status === 'collecting' && <CollectProgress items={items} />}
          {run.error && <p className="mt-1 text-sm text-destructive">{run.error}</p>}
        </header>

        <div className="flex min-h-0 flex-1">
          <aside className="flex w-80 shrink-0 flex-col border-r border-border">
            <div className="flex shrink-0 flex-col gap-2 border-b border-border p-3">
              <div className="flex gap-2">
                <select
                  aria-label="Filter by type"
                  className={`${FIELD} min-w-0 flex-1`}
                  value={typeFilter.value}
                  onChange={(e) => (typeFilter.value = (e.target as HTMLSelectElement).value)}
                >
                  <option value="all">All types</option>
                  {checks.map((c) => (
                    <option key={c} value={c}>
                      {checkLabel(c)}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter by status"
                  className={`${FIELD} min-w-0 flex-1`}
                  value={stateFilter.value}
                  onChange={(e) =>
                    (stateFilter.value = (e.target as HTMLSelectElement).value as StateFilter)
                  }
                >
                  <option value="all">Any status</option>
                  <option value="undecided">Undecided</option>
                  <option value="accept">Accepted</option>
                  <option value="keep">Kept</option>
                  <option value="review">To review</option>
                </select>
              </div>
              <PagePicker
                label="Add page"
                pages={pages.value.filter((p) => !inRun.has(`${p.wikiId}:${p.path}`))}
                exclude={{ wikiId: '', path: '' }}
                onPick={(ref) => void add(ref)}
              />
              <div className="flex items-center gap-2">
                <span className="flex-1 text-xs text-muted-foreground">{shown.length} shown</span>
                <Button type="button" variant="outline" size="sm" onClick={() => bulk('accept')}>
                  Accept all
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => bulk('keep')}>
                  Reject all
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto" data-testid="curation-list">
              <ItemList
                items={shown}
                selectedId={selected?.id ?? null}
                onSelect={(id) => (selectedId.value = id)}
              />
            </div>
          </aside>

          <main className="flex min-h-0 flex-1 flex-col" data-testid="curation-detail">
            {selected ? (
              <ItemDetail
                key={selected.id}
                item={selected}
                pages={pages.value}
                onDecide={(decision) => void decide(selected, decision)}
              />
            ) : (
              <p className="p-6 text-sm text-muted-foreground">
                {run.status === 'collecting' ? 'Looking through your wikis…' : 'Nothing to show.'}
              </p>
            )}
          </main>
        </div>

        <footer className="flex shrink-0 flex-col gap-2 border-t border-border px-6 py-3">
          {problems.value.length > 0 && (
            <ul role="alert" className="text-sm text-destructive">
              {problems.value.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="flex items-center gap-3">
            <span className="flex-1 text-sm text-muted-foreground">
              {count('accept')} accepted · {count('keep')} kept · {count('undecided')} undecided
              {count('pending') > 0 && ` · ${count('pending')} pending`}
              {count('review') > 0 && ` · ${count('review')} to review`}
            </span>
            {confirming.value ? (
              <>
                <span className="text-sm">
                  {confirming.value === 'apply'
                    ? `Apply ${count('accept')} changes and close the run? There is no undo.`
                    : 'Discard the run and your decisions?'}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => (confirming.value = null)}
                >
                  Cancel
                </Button>
                <Button type="button" size="sm" disabled={busy.value} onClick={() => confirm()}>
                  {confirming.value === 'apply' ? 'Apply' : 'Discard'}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => (confirming.value = 'discard')}
                >
                  Discard run
                </Button>
                <RunActions
                  status={run.status}
                  drafting={curationDrafting.value}
                  items={items}
                  onDraft={() => void draft()}
                  onApply={() => (confirming.value = 'apply')}
                />
              </>
            )}
          </div>
        </footer>
      </div>
    </Layout>
  );
}
