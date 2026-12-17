import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { attachUsageCounter } from './usage-counter.js';

const finish = (model: BaseChatModel, input: number, output: number) => {
  const handler = (model.callbacks as Array<{ handleLLMEnd: (o: unknown) => void }>)[0]!;
  handler.handleLLMEnd({
    generations: [
      [{ message: { usage_metadata: { input_tokens: input, output_tokens: output } } }],
    ],
  });
};

describe('attachUsageCounter', () => {
  it('is undefined until a call reports usage, never zero [unit]', () => {
    expect(attachUsageCounter({} as BaseChatModel).read()).to.equal(undefined);
  });

  it('sums usage across calls and clears on reset [unit]', () => {
    const model = {} as BaseChatModel;
    const counter = attachUsageCounter(model);
    finish(model, 10, 5);
    finish(model, 3, 2);
    expect(counter.read()).to.deep.equal({ inputTokens: 13, outputTokens: 7 });
    counter.reset();
    expect(counter.read()).to.equal(undefined);
  });

  it('ignores a response with no usage metadata [unit]', () => {
    const model = {} as BaseChatModel;
    const counter = attachUsageCounter(model);
    (model.callbacks as Array<{ handleLLMEnd: (o: unknown) => void }>)[0]!.handleLLMEnd({
      generations: [[{ message: {} }]],
    });
    expect(counter.read()).to.equal(undefined);
  });

  it('keeps callbacks the model already had [unit]', () => {
    const existing = { handleLLMEnd: () => undefined };
    const model = { callbacks: [existing] } as unknown as BaseChatModel;
    attachUsageCounter(model);
    expect((model.callbacks as unknown[])[0]).to.equal(existing);
    expect(model.callbacks).to.have.length(2);
  });
});
