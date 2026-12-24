// The quick choices for one finding. Anything not offered here is covered by
// the "Other changes" card.
import { Button } from '@/components/ui/button';
import type {
  CurationAction,
  CurationItem,
  Finding,
  ItemDetail,
  PageOption,
} from '@/services/curation-api';
import { Card, FIELD, PagePicker } from './controls';
import { checkLabel, draftTags } from './draft';

export interface FindingCardProps {
  item: CurationItem;
  finding: Finding;
  detail: ItemDetail;
  pages: PageOption[];
  actions: CurationAction[];
  onAction: (action: CurationAction) => void;
}

function Choices({ item, finding, detail, pages, actions, onAction }: FindingCardProps) {
  const self = { wikiId: item.wikiId, path: item.path };
  const link = finding.detail?.link ?? '';
  const tag = finding.detail?.tag ?? '';
  const button = (label: string, action: CurationAction) => (
    <Button type="button" variant="outline" size="sm" onClick={() => onAction(action)}>
      {label}
    </Button>
  );

  switch (finding.check) {
    case 'orphans':
      return (
        <PagePicker
          label="Add a link from"
          pages={pages}
          exclude={self}
          onPick={(from) => onAction({ type: 'add_link', from, to: self })}
        />
      );
    case 'broken_links':
    case 'cross_wiki_links':
      return (
        <>
          <PagePicker
            label="Point it at"
            pages={pages}
            exclude={self}
            onPick={(to) => onAction({ type: 'retarget_link', link, to })}
          />
          {button('Remove link', { type: 'retarget_link', link, to: null })}
        </>
      );
    case 'tag_audit': {
      const tags = draftTags(detail.frontmatter, actions);
      const set = (next: string[]) =>
        onAction({ type: 'set_metadata', metadata: { tags: [...new Set(next)] } });
      return (
        <>
          {button('Add to taxonomy', { type: 'taxonomy', change: { op: 'add', tag } })}
          <select
            aria-label={`Replace ${tag} with`}
            className={FIELD}
            value="-"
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
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => set(tags.filter((t) => t !== tag))}
          >
            Remove tag
          </Button>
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
    case 'page_size':
      return (
        <p className="text-xs text-muted-foreground">
          Use the split editor below, or ask for a split in your own words.
        </p>
      );
    default:
      return (
        <p className="text-xs text-muted-foreground">Use “Edit metadata” below to fix this.</p>
      );
  }
}

export function FindingCard(props: FindingCardProps) {
  return (
    <Card title={`${checkLabel(props.finding.check)}: ${props.finding.message}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Choices {...props} />
      </div>
    </Card>
  );
}
