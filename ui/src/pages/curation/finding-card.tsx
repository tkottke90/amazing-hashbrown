// The quick choices for one finding. Anything not offered here is covered by
// the "Other changes" card.
import { Check } from 'lucide-preact';
import { Button } from '@/components/ui/button';
import type {
  CurationAction,
  CurationItem,
  Finding,
  ItemDetail,
  PageOption,
  PageRef,
} from '@/services/curation-api';
import { isChosen } from './cards';
import { FIELD, PagePicker } from './controls';
import { OrphanChoices } from './orphan-choices';
import { checkLabel, currentActions, draftTags } from './draft';
import { CHOSEN, DecisionCard, type Settling } from './settled-card';

export interface FindingCardProps {
  item: CurationItem;
  finding: Finding;
  detail: ItemDetail;
  pages: PageOption[];
  /** The choices without this card's own, which a button's action adds to. */
  actions: CurationAction[];
  onAction: (action: CurationAction) => void;
  /** Replaces the pages chosen to link to an orphan. */
  onLinks: (from: PageRef[]) => void;
}

function Choices(props: FindingCardProps) {
  const { item, finding, detail, pages, actions, onAction, onLinks } = props;
  const self = { wikiId: item.wikiId, path: item.path };
  const link = finding.detail?.link ?? '';
  const tag = finding.detail?.tag ?? '';
  const current = currentActions(item.decision);
  const button = (label: string, action: CurationAction) => {
    const chosen = isChosen(current, action);
    return (
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-pressed={chosen}
        className={CHOSEN}
        onClick={() => onAction(action)}
      >
        {chosen && <Check className="size-3.5" aria-hidden="true" />}
        {label}
      </Button>
    );
  };

  switch (finding.check) {
    case 'orphans': {
      const linked = current.flatMap((a) =>
        a.type === 'add_link' && a.to.wikiId === self.wikiId && a.to.path === self.path
          ? [a.from]
          : [],
      );
      return (
        <OrphanChoices
          // Starts again when the choice changes elsewhere.
          key={JSON.stringify(linked)}
          self={self}
          suggestions={item.suggestions ?? []}
          pages={pages}
          linked={linked}
          onLinks={onLinks}
        />
      );
    }
    case 'broken_links':
    case 'cross_wiki_links':
      return (
        <>
          <PagePicker
            label="Point it at"
            pages={pages}
            exclude={self}
            chosen={
              current.flatMap((a) =>
                a.type === 'retarget_link' && a.link === link && a.to ? [a.to] : [],
              )[0]
            }
            onPick={(to) => onAction({ type: 'retarget_link', link, to })}
          />
          {button('Remove link', { type: 'retarget_link', link, to: null })}
        </>
      );
    case 'tag_audit': {
      const tags = draftTags(detail.frontmatter, actions);
      const set = (next: string[]) =>
        onAction({ type: 'set_metadata', metadata: { tags: [...new Set(next)] } });
      const added = draftTags(detail.frontmatter, current).find((t) => !tags.includes(t));
      return (
        <>
          {button('Add to taxonomy', { type: 'taxonomy', change: { op: 'add', tag } })}
          <select
            aria-label={`Replace ${tag} with`}
            className={FIELD}
            value={added && detail.taxonomy.includes(added) ? added : '-'}
            onChange={(e) => {
              const to = (e.target as HTMLSelectElement).value;
              set(tags.map((t) => (t === tag ? to : t)));
            }}
          >
            <option value="-" disabled>
              Replace with…
            </option>
            {detail.taxonomy.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {button('Remove tag', {
            type: 'set_metadata',
            metadata: { tags: [...new Set(tags.filter((t) => t !== tag))] },
          })}
        </>
      );
    }
    case 'contradictions':
    case 'quality':
      return (
        <>
          {button('Clear the flags', {
            type: 'set_metadata',
            metadata: { contested: null, contradictions: null },
          })}
          <p className="w-full text-xs text-muted-foreground">
            Fix the text first with “Edit text” if the page is wrong.
          </p>
        </>
      );
    case 'superseded': {
      const list = detail.frontmatter.supersedes;
      const kept = Array.isArray(list) ? list.map(String).filter((v) => v !== link) : [];
      return button('Remove that entry', {
        type: 'set_metadata',
        metadata: { supersedes: kept.length ? kept : null },
      });
    }
    case 'duplicate': {
      const other = finding.detail?.page ?? '';
      return (
        <>
          {button(`Delete this, keep ${other}`, {
            type: 'delete',
            replacement: { wikiId: item.wikiId, path: other },
          })}
          <p className="w-full text-xs text-muted-foreground">
            To merge, edit the other page’s text first.
          </p>
        </>
      );
    }
    case 'tombstone':
    case 'stale_episode':
      return button('Delete page', { type: 'delete' });
    case 'index':
      return button('Add to index', { type: 'add_to_index' });
    case 'source_drift':
      return button('Accept current file', { type: 'accept_source' });
    case 'registry_sync':
      return button('Register wiki', { type: 'register_domain' });
    default:
      return (
        <p className="text-xs text-muted-foreground">Use “Edit metadata” below to fix this.</p>
      );
  }
}

export function FindingCard({ settling, ...props }: FindingCardProps & { settling: Settling }) {
  return (
    <DecisionCard
      title={`${checkLabel(props.finding.check)}: ${props.finding.message}`}
      settling={settling}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Choices {...props} />
      </div>
    </DecisionCard>
  );
}
