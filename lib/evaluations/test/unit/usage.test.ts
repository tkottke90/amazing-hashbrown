import { strict as assert } from 'node:assert';
import { describe, it } from 'mocha';
import { extractUsage } from '../../src/usage.js';

describe('extractUsage', () => {
  it('reads input and output tokens from usage_metadata [unit]', () => {
    assert.deepEqual(
      extractUsage({ content: 'x', usage_metadata: { input_tokens: 12, output_tokens: 5 } }),
      { inputTokens: 12, outputTokens: 5 },
    );
  });

  it('returns undefined when the provider reported no usage, never zero [unit]', () => {
    assert.equal(extractUsage({ content: 'x' }), undefined);
  });

  it('returns undefined when only one of the two counts is present [unit]', () => {
    assert.equal(extractUsage({ usage_metadata: { input_tokens: 3 } }), undefined);
  });

  it('returns undefined for a non-object response [unit]', () => {
    assert.equal(extractUsage('plain string'), undefined);
    assert.equal(extractUsage(null), undefined);
  });
});
