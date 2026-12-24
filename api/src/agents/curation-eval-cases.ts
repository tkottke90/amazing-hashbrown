// The fixtures behind suites/wiki-curation.yaml. After changing the prompt, run
// `npx tsx api/src/scripts/build-curation-suite.ts` to rewrite the suite.
import type { PromptInput } from './curation-prompt.js';

export interface CurationEvalCase {
  id: string;
  name: string;
  purpose: string;
  input: PromptInput;
  fieldChecks: { path: string; match: string; value?: unknown }[];
}

const page = (id: string, title: string, body: string, tags: string[] = []) => ({
  id,
  title,
  type: 'entity',
  tags,
  body,
});

export const CURATION_EVAL_CASES: CurationEvalCase[] = [
  {
    id: 'wcur-001-link-suggestion',
    name: 'Links an orphan from the page that discusses it',
    purpose:
      'A wrong or invented link source is the most common way an orphan suggestion goes bad.',
    input: {
      page: page('homelab:entities/ups.md', 'UPS', 'An APC 1500VA unit that powers the rack.'),
      findings: [{ check: 'orphans', message: 'No other page links here.' }],
      taxonomy: ['power', 'network'],
      candidates: [
        {
          id: 'homelab:entities/rack.md',
          title: 'Server rack',
          excerpt: 'The 12U rack holds the NAS and switch. Its power comes from the UPS.',
        },
        {
          id: 'homelab:entities/garden.md',
          title: 'Garden irrigation',
          excerpt: 'Two zones on a timer.',
        },
      ],
    },
    fieldChecks: [
      { path: 'actions.0.type', match: 'equals', value: 'add_link' },
      { path: 'actions.0.page', match: 'equals', value: 'homelab:entities/rack.md' },
    ],
  },
  {
    id: 'wcur-002-no-link-to-unrelated-page',
    name: 'Suggests nothing when no candidate is related',
    purpose:
      'A model that always answers would fill the review with links nobody wants, and Accept all would write them.',
    input: {
      page: page('homelab:entities/aquarium.md', 'Aquarium', 'A 60 litre freshwater tank.'),
      findings: [{ check: 'orphans', message: 'No other page links here.' }],
      taxonomy: ['power', 'network'],
      candidates: [
        {
          id: 'homelab:entities/rack.md',
          title: 'Server rack',
          excerpt: 'The 12U rack holds the NAS and switch.',
        },
      ],
    },
    fieldChecks: [{ path: 'actions.length', match: 'equals', value: 0 }],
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
];
