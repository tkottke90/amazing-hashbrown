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
  findings: { check: string; message: string; link?: string; tag?: string }[];
  taxonomy: string[];
  candidates: { id: string; title: string; excerpt: string }[];
  /** What the user asked for. It replaces the findings' own rules. */
  direction?: string;
}

export interface SplitInput {
  page: PromptPage;
  /** The page body, one entry per line. */
  lines: string[];
  taxonomy: string[];
  direction?: string;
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
              'delete_this_page',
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
          keep: { type: 'string' },
        },
        // All required: with only `type` required, models left out the fields
        // that carry the answer, or split one action across two objects.
        required: ['type', 'page', 'link', 'tags', 'body', 'keep'],
      },
    },
  },
  required: ['reason', 'actions'],
};

// Each rule names the fields to fill. Leaving them to be inferred from the
// schema is what made models put the right answer in the wrong field.
const REWRITE =
  'use {"type":"rewrite","body":"<the complete new text of this page>"} and {"type":"clear_flags"}. The body is required. If you cannot tell which claim is right, recommend nothing.';

const BROKEN =
  'If a candidate is what it meant, use {"type":"retarget_link","link":"<the link text>","page":"<id of that candidate>"}. Otherwise use {"type":"remove_link","link":"<the link text>"}.';

const RULES: Record<string, string> = {
  orphans:
    'Nothing links to this page. If a candidate page clearly discusses this subject, use {"type":"add_link","page":"<id of the candidate that should link to this page>"}. Otherwise recommend nothing.',
  broken_links: `A link points nowhere. ${BROKEN}`,
  cross_wiki_links: `A link to another wiki points nowhere. ${BROKEN}`,
  tag_audit:
    'A tag is not in the taxonomy. If an existing tag means the same, use {"type":"set_tags","tags":[<every tag the page should have>]}. If it is a useful new tag, use {"type":"add_tag","tags":["<that tag>"]}.',
  contradictions: `The page is marked as contradicting other information. If the candidates show which claim is right, ${REWRITE}`,
  quality: `The page is marked contested. If the candidates show which claim is right, ${REWRITE}`,
  duplicate:
    'This page may duplicate another. If this page holds nothing the other lacks, use {"type":"delete_this_page","keep":"<id of the other page, which stays>"}. If this page has facts the other lacks, use {"type":"rewrite","body":"<the complete merged text>"}. If they are different subjects, recommend nothing.',
};

/** Findings answered by the recommendation prompt. */
const RULED_CHECKS = Object.keys(RULES);
/** Findings a model is asked about. An oversized page gets the split prompt. */
export const JUDGED_CHECKS = [...RULED_CHECKS, 'page_size'];

const items = RECOMMENDATION_SCHEMA.properties.actions.items;

// The user accepts a draft whole, so an unasked extra cannot be turned down alone.
const ONLY_AS_DIRECTED =
  'Use only the actions the direction needs. Change nothing it does not ask for, even if the page could be better.';

/** Several instructions reach the model as one numbered direction. */
export const joinDirections = (texts: string[]) =>
  texts.length === 1 ? texts[0]! : texts.map((text, i) => `${i + 1}. ${text}`).join('\n');

/** A direction may also ask for a split, which is then worked out separately. */
export const DIRECTION_SCHEMA = {
  ...RECOMMENDATION_SCHEMA,
  title: 'curation_direction',
  properties: {
    ...RECOMMENDATION_SCHEMA.properties,
    actions: {
      type: 'array',
      items: {
        ...items,
        properties: {
          ...items.properties,
          type: { type: 'string', enum: [...items.properties.type.enum, 'split'] },
        },
      },
    },
  },
};

const DIRECTED = [
  '- {"type":"rewrite","body":"<the complete new text of this page>"} to change the text.',
  '- {"type":"set_tags","tags":[<every tag the page should have>]} to change tags.',
  '- {"type":"add_link","page":"<id of another page that should link to this one>"}',
  '- {"type":"retarget_link","link":"<the link text>","page":"<id of the new target>"}',
  '- {"type":"remove_link","link":"<the link text>"}',
  '- {"type":"delete_this_page","keep":"<id of the page to point links at, or empty>"}',
  '- {"type":"split"} to divide this page, or to move part of it to a new page. No new page id is needed: titles and boundaries are chosen in the next step.',
].join('\n');

export const SPLIT_SCHEMA = {
  title: 'curation_split',
  type: 'object',
  properties: {
    reason: { type: 'string' },
    pages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          first_line: { type: 'integer' },
          title: { type: 'string' },
          type: {
            type: 'string',
            enum: ['entity', 'concept', 'comparison', 'query', 'summary', 'episode', 'runbook'],
          },
          tags: { type: 'array', items: { type: 'string' } },
        },
        required: ['first_line', 'title', 'type', 'tags'],
      },
    },
  },
  required: ['reason', 'pages'],
};

// Enough to see what a line is about; the text itself is never rewritten here.
const OUTLINE_LINE = 160;

export function buildSplitPrompt(input: SplitInput): string {
  const { page, lines, taxonomy, direction } = input;
  return [
    'You are dividing one oversized wiki page into smaller pages. You only choose where each new page starts: the text is moved, never rewritten.',
    'Rules:\n- List the pages in order, each with the number of its first line.\n- The first page starts at line 1.\n- A page runs until the next one starts.\n- Start a page where the subject changes, usually at a heading.\n- Use only tags from the taxonomy.\n- Put one short sentence in reason.',
    ...(direction ? [`## Direction from the user\n${direction}`] : []),
    `## Page ${page.id}\nTitle: ${page.title}\nType: ${page.type}\nTags: ${page.tags.join(', ') || 'none'}`,
    `## Taxonomy\n${taxonomy.join(', ') || 'none'}`,
    `## Lines\n${lines.map((line, i) => `${i + 1}: ${line.slice(0, OUTLINE_LINE)}`).join('\n')}`,
  ].join('\n\n');
}

export function buildCurationPrompt(input: PromptInput): string {
  const { page, findings, taxonomy, candidates } = input;
  const checks = [...new Set(findings.map((f) => f.check))].filter((c) => c in RULES);
  const { direction } = input;
  return [
    'You are cleaning up a personal wiki. Recommend how to resolve the problems found on one page. A person reviews every recommendation before anything changes.',
    'Rules:\n- Use only page ids listed below. Never invent one.\n- Recommend only what the evidence below supports. An empty actions list is a good answer when you are unsure.\n- Never invent facts.\n- Put one short sentence in reason.\n- In each action, fill the fields its rule shows. Set every other field to an empty string or list.',
    ...(direction
      ? [
          `## Direction from the user\n${direction}`,
          `## Actions you can use to carry it out\n${DIRECTED}`,
          ONLY_AS_DIRECTED,
        ]
      : [
          `## Problems\n${findings
            .map((f) => {
              const extra = [f.link && `link: ${f.link}`, f.tag && `tag: ${f.tag}`]
                .filter(Boolean)
                .join(', ');
              return `- ${f.check}: ${f.message}${extra ? ` (${extra})` : ''}`;
            })
            .join('\n')}`,
          `## How to resolve them\n${checks.map((c) => `- ${c}: ${RULES[c]}`).join('\n')}`,
        ]),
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
