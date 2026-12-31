// The prompt that picks which pages should link to an orphan.

export interface OrphanPromptInput {
  page: { id: string; title: string; type: string; body: string };
  candidates: {
    id: string;
    title: string;
    type: string;
    linkCount: number;
    excerpt: string;
  }[];
}

export const ORPHAN_SCHEMA = {
  title: 'curation_orphan_links',
  type: 'object',
  properties: {
    reason: { type: 'string' },
    suggestions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          page: { type: 'string' },
          role: { type: 'string', enum: ['hub', 'related'] },
          why: { type: 'string' },
          best: { type: 'boolean' },
        },
        required: ['page', 'role', 'why', 'best'],
      },
    },
  },
  required: ['reason', 'suggestions'],
};

export function buildOrphanPrompt({ page, candidates }: OrphanPromptInput): string {
  return [
    'You are finding the pages that should link to one wiki page, because nothing links to it yet. A person reviews every suggestion before anything changes.',
    [
      'Rules:',
      '- Each suggestion is a candidate page that would link TO the page.',
      '- role "hub": a page that ties a topic together and should list this one, such as an overview or an index of similar things.',
      '- role "related": a page whose own subject should send the reader here.',
      '- Give at most three of each role. In each role, set best to true on the strongest one only.',
      '- Use only the candidate ids below. Never invent one.',
      '- Sharing a word is not enough. Leave a candidate out unless its reader would want this page. An empty list is a good answer.',
      '- why is one short sentence about that candidate. If you suggest nothing, say why in reason.',
    ].join('\n'),
    `## Page ${page.id}\nTitle: ${page.title}\nType: ${page.type}\n\n${page.body.trim() || '(empty)'}`,
    `## Candidate pages\n${
      candidates
        .map(
          (c) =>
            `### ${c.id}\nTitle: ${c.title}\nType: ${c.type}\nLinks to ${c.linkCount} pages\n${c.excerpt.trim()}`,
        )
        .join('\n\n') || 'none'
    }`,
  ].join('\n\n');
}
