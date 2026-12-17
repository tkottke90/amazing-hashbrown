import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { warmUp } from './warm-up.js';

describe('warmUp', () => {
  it('makes exactly one call and reports success [unit]', async () => {
    let calls = 0;
    const model = { invoke: async () => void calls++ } as unknown as BaseChatModel;
    expect(await warmUp(model)).to.equal(true);
    expect(calls).to.equal(1);
  });

  it('swallows a failure and reports it instead of throwing [unit]', async () => {
    const model = {
      invoke: async () => {
        throw new Error('cold');
      },
    } as unknown as BaseChatModel;
    expect(await warmUp(model)).to.equal(false);
  });
});
