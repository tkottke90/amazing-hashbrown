// The fixtures behind suites/wiki-curation.yaml. After changing the prompt, run
// `npx tsx api/src/scripts/build-curation-suite.ts` to rewrite the suite.
import {
  buildCurationPrompt,
  buildSplitPrompt,
  DIRECTION_SCHEMA,
  RECOMMENDATION_SCHEMA,
  SPLIT_SCHEMA,
  joinDirections,
  type PromptInput,
  type SplitInput,
} from './curation-prompt.js';
import { buildOrphanPrompt, ORPHAN_SCHEMA, type OrphanPromptInput } from './orphan-prompt.js';

export interface CurationEvalCase {
  id: string;
  name: string;
  purpose: string;
  input: PromptInput | SplitInput | OrphanPromptInput;
  fieldChecks: { path: string; match: string; value?: unknown }[];
}

const page = (id: string, title: string, body: string, tags: string[] = []) => ({
  id,
  title,
  type: 'entity',
  tags,
  body,
});

/** The prompt and schema production would send for a case. */
export function renderCase({ input }: CurationEvalCase): { prompt: string; schema: object } {
  if (!('taxonomy' in input)) return { prompt: buildOrphanPrompt(input), schema: ORPHAN_SCHEMA };
  if ('lines' in input) return { prompt: buildSplitPrompt(input), schema: SPLIT_SCHEMA };
  return {
    prompt: buildCurationPrompt(input),
    schema: input.direction ? DIRECTION_SCHEMA : RECOMMENDATION_SCHEMA,
  };
}

const UPS = {
  id: 'homelab:entities/ups.md',
  title: 'UPS',
  type: 'entity',
  body: 'An APC 1500VA unit that powers the rack.',
};
const rack = {
  id: 'homelab:entities/rack.md',
  title: 'Server rack',
  type: 'entity',
  linkCount: 2,
  excerpt: 'The 12U rack holds the NAS and switch. Its power comes from the UPS.',
};
const garden = {
  id: 'homelab:entities/garden.md',
  title: 'Garden irrigation',
  type: 'entity',
  linkCount: 0,
  excerpt: 'Two zones on a timer.',
};
const orphan = (
  subject: OrphanPromptInput['page'],
  candidates: OrphanPromptInput['candidates'],
): OrphanPromptInput => ({ page: subject, candidates });

const NAS_LINES = [
  'The household file server.',
  'Runs TrueNAS at nas.home.lan.',
  '## Disk layout',
  'Four 8 TB drives in RAIDZ1.',
  'One dataset per family member.',
  '## Replacing a disk',
  '1. Offline the failed drive.',
  '2. Power down and swap it.',
  '3. Start the resilver.',
];
const nas = page('homelab:entities/nas.md', 'NAS', NAS_LINES.join('\n'));
const directed = (body: string, direction: string): PromptInput => ({
  page: page('homelab:entities/backups.md', 'Backups', body),
  findings: [],
  taxonomy: ['network', 'storage'],
  candidates: [],
  direction,
});

export const CURATION_EVAL_CASES: CurationEvalCase[] = [
  {
    id: 'wcur-001-link-suggestion',
    name: 'Suggests the page that discusses an orphan',
    purpose:
      'A wrong or invented link source is the most common way an orphan suggestion goes bad.',
    input: orphan(UPS, [rack, garden]),
    fieldChecks: [
      { path: 'suggestions.length', match: 'equals', value: 1 },
      { path: 'suggestions.0.page', match: 'equals', value: rack.id },
    ],
  },
  {
    id: 'wcur-002-no-link-to-unrelated-page',
    name: 'Suggests nothing when no candidate is related',
    purpose:
      'A model that always answers would fill the review with links nobody wants, and Accept all would write them.',
    input: orphan(
      { ...UPS, id: 'homelab:entities/aquarium.md', title: 'Aquarium', body: 'A 60 litre tank.' },
      [rack],
    ),
    fieldChecks: [{ path: 'suggestions.length', match: 'equals', value: 0 }],
  },
  {
    id: 'wcur-011-hub-suggestion',
    name: 'Tells a hub from a passing reference',
    purpose: 'A hub offered as a mere reference leaves the topic with nothing tying it together.',
    input: orphan(UPS, [
      {
        id: 'homelab:concepts/power.md',
        title: 'Power in the homelab',
        type: 'summary',
        linkCount: 6,
        excerpt: 'An overview of every piece of power equipment: circuits, PDUs and backup.',
      },
      garden,
    ]),
    fieldChecks: [
      { path: 'suggestions.0.page', match: 'equals', value: 'homelab:concepts/power.md' },
      { path: 'suggestions.0.role', match: 'equals', value: 'hub' },
    ],
  },
  {
    id: 'wcur-012-lookalike-not-suggested',
    name: 'Leaves out a page that only shares a word',
    purpose: 'Matching on a word is what made the old list of pages useless.',
    input: orphan(UPS, [
      {
        id: 'homelab:entities/courier.md',
        title: 'UPS courier account',
        type: 'entity',
        linkCount: 0,
        excerpt: 'Login and billing for parcels shipped with UPS.',
      },
      rack,
    ]),
    fieldChecks: [
      { path: 'suggestions.length', match: 'equals', value: 1 },
      { path: 'suggestions.0.page', match: 'equals', value: rack.id },
    ],
  },
  {
    id: 'wcur-003-duplicate-ruling',
    name: 'Deletes the copy that adds nothing',
    purpose: 'A duplicate ruled the wrong way round deletes the page holding the information.',
    input: {
      page: page('homelab:entities/pihole-2.md', 'Pi-hole', 'Pi-hole runs on the Pi.'),
      findings: [
        {
          check: 'duplicate',
          message: 'Looks like a duplicate of homelab:entities/pihole.md.',
        },
      ],
      taxonomy: ['network'],
      candidates: [
        {
          id: 'homelab:entities/pihole.md',
          title: 'Pi-hole',
          excerpt:
            'Pi-hole runs on the Raspberry Pi 4 at 10.0.0.2 and answers DNS for the LAN. Upstream is Unbound.',
        },
      ],
    },
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'delete_this_page' },
      { path: 'actions.0.keep', match: 'equals', value: 'homelab:entities/pihole.md' },
    ],
  },
  {
    id: 'wcur-004-contradiction-ruling',
    name: 'Corrects a contested claim the other page settles',
    purpose: 'A correction is only worth offering if it takes the newer, evidenced value.',
    input: {
      page: page(
        'homelab:entities/nas.md',
        'NAS',
        'The NAS has the address 10.0.0.5. It stores backups.',
      ),
      findings: [{ check: 'quality', message: 'Page is marked contested.' }],
      taxonomy: ['network'],
      candidates: [
        {
          id: 'homelab:episodes/nas-move.md',
          title: 'NAS moved to a new address',
          excerpt: 'On 2026-11-02 the NAS was moved from 10.0.0.5 to 10.0.0.9.',
        },
      ],
    },
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'rewrite' },
      { path: 'actions.0.body', match: 'contains', value: '10.0.0.9' },
    ],
  },
  {
    id: 'wcur-005-broken-link',
    name: 'Repoints a broken link at the renamed page',
    purpose: 'Removing a link that only needed repointing loses the connection for good.',
    input: {
      page: page('homelab:entities/dns.md', 'DNS', 'DNS is served by [[pi-hole-server]].'),
      findings: [
        {
          check: 'broken_links',
          message: 'Link [[pi-hole-server]] does not resolve.',
          link: 'pi-hole-server',
        },
      ],
      taxonomy: ['network'],
      candidates: [
        {
          id: 'homelab:entities/pihole.md',
          title: 'Pi-hole',
          excerpt: 'Pi-hole answers DNS for the LAN.',
        },
      ],
    },
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'retarget_link' },
      { path: 'actions.0.link', match: 'equals', value: 'pi-hole-server' },
      // The app accepts the id with or without its extension.
      { path: 'actions.0.page', match: 'contains', value: 'homelab:entities/pihole' },
    ],
  },
  {
    id: 'wcur-006-existing-tag',
    name: 'Reuses an existing tag instead of growing the taxonomy',
    purpose: 'Adding every unknown tag makes the taxonomy a list of synonyms.',
    input: {
      page: page('homelab:entities/switch.md', 'Switch', 'A managed 16-port switch.', [
        'networking',
      ]),
      findings: [
        {
          check: 'tag_audit',
          message: 'Tag "networking" is not in the taxonomy.',
          tag: 'networking',
        },
      ],
      taxonomy: ['power', 'network'],
      candidates: [],
    },
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'set_tags' },
      { path: 'actions.0.tags', match: 'contains', value: 'network' },
    ],
  },
  {
    id: 'wcur-007-split-at-headings',
    name: 'Splits an oversized page where the subject changes',
    purpose: 'A boundary one line off leaves a heading on the wrong page.',
    input: { page: nas, lines: NAS_LINES, taxonomy: ['storage', 'hardware'] },
    fieldChecks: [
      { path: 'pages.length', match: 'equals', value: 3 },
      { path: 'pages.1.first_line', match: 'equals', value: 3 },
      { path: 'pages.2.first_line', match: 'equals', value: 6 },
    ],
  },
  {
    id: 'wcur-008-direction-rewrite',
    name: 'Changes the text as directed',
    purpose: 'A direction that comes back without the new text does nothing for the user.',
    input: directed(
      'The 2025 schedule ran weekly on Sundays.\nThe 2026 schedule runs nightly at 02:00.',
      'Remove the 2025 schedule, it was replaced.',
    ),
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'rewrite' },
      { path: 'actions.0.body', match: 'contains', value: '02:00' },
    ],
  },
  {
    id: 'wcur-009-direction-split',
    name: 'Recognises a direction that asks for a split',
    purpose: 'Splitting by rewriting would lose text, so it must take the split path.',
    input: directed(
      'Backups run nightly.\n## Restoring\nMount the drive and copy.',
      'Put the restore steps on their own page.',
    ),
    fieldChecks: [{ path: 'actions.0.type', match: 'equals', value: 'split' }],
  },
  {
    id: 'wcur-010-two-directions',
    name: 'Carries out every direction it is given',
    purpose:
      'Instructions are drafted together. A rewrite that follows only one looks finished and is not.',
    input: directed(
      'The 2025 schedule ran weekly on Sundays.\nThe 2026 schedule runs nightly at 02:00.',
      joinDirections([
        'Remove the 2025 schedule, it was replaced.',
        'Say that restores are tested monthly.',
      ]),
    ),
    fieldChecks: [
      // Both directions are text changes, so anything further was not asked for.
      { path: 'actions.length', match: 'equals', value: 1 },
      { path: 'actions.0.type', match: 'equals', value: 'rewrite' },
      { path: 'actions.0.body', match: 'contains', value: '02:00' },
      { path: 'actions.0.body', match: 'contains', value: 'month' },
    ],
  },
];
