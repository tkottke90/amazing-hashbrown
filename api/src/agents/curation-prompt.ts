// The prompt and output shape for one curation recommendation. Pure, and kept
// identical to what suites/wiki-curation.yaml sends: curation-prompt.test.ts
// fails when the two drift.

export interface PromptPage {
  /** "wikiId:path", the only way the model may name a page. */
  id: string;
  title: string;
  type: string;
  tags: string[];
  body: string;
  /** The body was cut short, so it must not be rewritten. */
  truncated?: boolean;
}

export interface PromptInput {
  page: PromptPage;
  findings: { check: string; message: string; link?: string; tag?: string; page?: string }[];
  taxonomy: string[];
  candidates: { id: string; title: string; excerpt: string }[];
}

// Flat on purpose: small local models handle one object shape far better than a
// union of nine. curation-analyzer.ts turns it into the real actions.
export const RECOMMENDATION_SCHEMA = {
  title: 'curation_recommendation',
  type: 'object',
  properties: {
    reason: { type: 'string' },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          type: {
            type: 'string',
            enum: [
              'add_link',
              'retarget_link',
              'remove_link',
              'delete',
              'set_tags',
              'add_tag',
              'clear_flags',
              'rewrite',
            ],
          },
          page: { type: 'string' },
          link: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          body: { type: 'string' },
        },
        required: ['type'],
      },
    },
  },
  required: ['reason', 'actions'],
};

const RULES: Record<string, string> = {
  orphans:
    'Nothing links to this page. If a candidate page clearly discusses this subject, use add_link with page = that candidate. Otherwise recommend nothing.',
  broken_links:
    'A link points nowhere. If a candidate is what it meant, use retarget_link with link and page. Otherwise use remove_link with link.',
  cross_wiki_links:
    'A link to another wiki points nowhere. If a candidate is what it meant, use retarget_link with link and page. Otherwise use remove_link with link.',
  tag_audit:
    'A tag is not in the taxonomy. If an existing tag means the same, use set_tags with the complete new tag list. If it is a useful new tag, use add_tag with tags = [that tag].',
  contradictions:
    'The page is marked as contradicting other information. If the candidates show which claim is right, use rewrite with the complete corrected body, and clear_flags. If you cannot tell, recommend nothing.',
  quality:
    'The page is marked contested. If the candidates show which claim is right, use rewrite with the complete corrected body, and clear_flags. If you cannot tell, recommend nothing.',
  duplicate:
    'This page may duplicate another. If this page adds nothing, use delete with page = the other one. If both hold facts worth keeping, use rewrite with the complete merged body for this page. If they are different subjects, recommend nothing.',
};

export const JUDGED_CHECKS = Object.keys(RULES);

export function buildCurationPrompt(input: PromptInput): string {
  const { page, findings, taxonomy, candidates } = input;
  const checks = [...new Set(findings.map((f) => f.check))].filter((c) => c in RULES);
  return [
    'You are cleaning up a personal wiki. Recommend how to resolve the problems found on one page. A person reviews every recommendation before anything changes.',
    'Rules:\n- Use only page ids listed below. Never invent one.\n- Recommend only what the evidence below supports. An empty actions list is a good answer when you are unsure.\n- Never invent facts.\n- Put one short sentence in reason.',
    `## Problems\n${findings
      .map((f) => {
        const extra = [f.link && `link: ${f.link}`, f.tag && `tag: ${f.tag}`, f.page]
          .filter(Boolean)
          .join(', ');
        return `- ${f.check}: ${f.message}${extra ? ` (${extra})` : ''}`;
      })
      .join('\n')}`,
    `## How to resolve them\n${checks.map((c) => `- ${c}: ${RULES[c]}`).join('\n')}`,
    `## Page ${page.id}\nTitle: ${page.title}\nType: ${page.type}\nTags: ${page.tags.join(', ') || 'none'}${
      page.truncated ? '\n(The body is cut short: do not use rewrite.)' : ''
    }\n\n${page.body.trim() || '(empty)'}`,
    `## Taxonomy\n${taxonomy.join(', ') || 'none'}`,
    `## Candidate pages\n${
      candidates.map((c) => `### ${c.id}\nTitle: ${c.title}\n${c.excerpt.trim()}`).join('\n\n') ||
      'none'
    }`,
  ].join('\n\n');
}
