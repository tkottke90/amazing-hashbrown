import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { CAPABILITY_IDS } from '../../../src/user/catalog-values.js';
import {
  classifyFailure,
  dominantFailure,
  headlineSentence,
  leverSentence,
  passConsistency,
  weakestCapability,
} from '../../../src/user/rule-sentence.js';
import type { Report } from '../../../src/user/report.js';
import type { CapabilityAssessment, CapabilityAssessments } from '../../../src/user/verdict.js';

const a = (
  verdict: CapabilityAssessment['verdict'],
  passRate: number | null,
): CapabilityAssessment => ({
  verdict,
  passRate,
  errored: 0,
  trials: 10,
});

function report(
  rates: Partial<Record<(typeof CAPABILITY_IDS)[number], CapabilityAssessment>>,
  recommendation: Report['recommendation'],
): Report {
  const capabilities = Object.fromEntries(
    CAPABILITY_IDS.map((id) => [id, rates[id] ?? a('works_well', 1)]),
  ) as CapabilityAssessments;
  return { capabilities, recommendation } as Report;
}

describe('classifyFailure', () => {
  it('flags a prose question first, even if a tool was expected [unit]', () => {
    assert.equal(
      classifyFailure({ expectedTool: 'ask_user', toolCallNames: [], proseQuestion: true }),
      'prose_question',
    );
  });

  it('flags no tool call when a tool was expected and none was made [unit]', () => {
    assert.equal(
      classifyFailure({ expectedTool: 'wiki_search', toolCallNames: [], proseQuestion: false }),
      'no_tool_call',
    );
  });

  it('flags wrong tool or args when some other tool was called [unit]', () => {
    assert.equal(
      classifyFailure({ expectedTool: 'wiki_search', toolCallNames: ['x'], proseQuestion: false }),
      'wrong_tool_or_args',
    );
  });

  it('is other when no tool was expected [unit]', () => {
    assert.equal(
      classifyFailure({ expectedTool: null, toolCallNames: [], proseQuestion: false }),
      'other',
    );
  });
});

describe('passConsistency', () => {
  it('tells fails-every-time from fails-sometimes [unit]', () => {
    assert.equal(passConsistency(0, 4), 'never');
    assert.equal(passConsistency(2, 4), 'sometimes');
    assert.equal(passConsistency(4, 4), 'always');
  });

  it('is null with nothing scored [unit]', () => {
    assert.equal(passConsistency(0, 0), null);
  });
});

describe('dominantFailure', () => {
  it('picks the most common mode [unit]', () => {
    assert.equal(dominantFailure(['no_tool_call', 'other', 'no_tool_call']), 'no_tool_call');
  });

  it('breaks ties toward the more actionable mode [unit]', () => {
    assert.equal(dominantFailure(['other', 'prose_question']), 'prose_question');
  });

  it('is null for no failures [unit]', () => {
    assert.equal(dominantFailure([]), null);
  });
});

describe('weakestCapability', () => {
  it('returns the lowest Pass Rate [unit]', () => {
    assert.equal(
      weakestCapability(report({ chains_tools: a('unreliable', 0.6) }, 'sub_agent')),
      'chains_tools',
    );
  });

  it('skips Capabilities with no Pass Rate [unit]', () => {
    assert.equal(
      weakestCapability(
        report({ calls_tools: a('not_assessed', null), writes_well: a('unreliable', 0.7) }, null),
      ),
      'writes_well',
    );
  });

  it('is null for a Report without Capabilities [unit]', () => {
    assert.equal(weakestCapability({ capabilities: null } as Report), null);
  });
});

describe('headlineSentence', () => {
  it('says how many Capabilities are unassessed when there is no Recommendation [unit]', () => {
    const s = headlineSentence(report({ calls_tools: a('not_assessed', null) }, null));
    assert.match(s, /1 of 4 capabilities is not assessed/);
  });

  it('names the weakest Capability for a Sub-Agent Recommendation [unit]', () => {
    const s = headlineSentence(report({ chains_tools: a('unreliable', 0.6) }, 'sub_agent'));
    assert.match(s, /sub-agent/);
    assert.match(s, /chains tools/i);
  });

  it('is deterministic [unit]', () => {
    const r = report({}, 'full_agent');
    assert.equal(headlineSentence(r), headlineSentence(r));
  });
});

describe('leverSentence', () => {
  it('suggests lowering temperature when results vary between Trials [unit]', () => {
    assert.match(
      leverSentence({
        capability: 'calls_tools',
        dominant: 'no_tool_call',
        consistency: 'sometimes',
      }),
      /vary/,
    );
  });

  it('says it fails every time when it never passes [unit]', () => {
    assert.match(
      leverSentence({ capability: 'calls_tools', dominant: 'no_tool_call', consistency: 'never' }),
      /fails every time/,
    );
  });

  it('points at ask-user for prose questions [unit]', () => {
    assert.match(
      leverSentence({
        capability: 'calls_tools',
        dominant: 'prose_question',
        consistency: 'never',
      }),
      /ask-user/,
    );
  });
});
