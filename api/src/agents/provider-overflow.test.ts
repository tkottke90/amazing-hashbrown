import { describe, it } from 'mocha';
import { expect } from 'chai';
import { APIError as AnthropicAPIError } from '@anthropic-ai/sdk';
import { APIError as OpenAIAPIError } from 'openai';
import { parseProviderOverflow, isProviderOverflow } from './provider-overflow.js';
import { ContextBudgetExceededError } from './summary-boundary.js';
import { classifyChatError } from './error-classification.js';
import { PipeEventsError } from './stream-handler.js';

// The exact body llama.cpp's server (and so Lemonade) returns — the failing
// thread in #520. The OpenAI SDK copies body.code (a number here) onto .code
// and body.type onto .type, and keeps the whole body on .error.
const LLAMA_BODY = {
  code: 400,
  message:
    'request (92440 tokens) exceeds the available context size (75008 tokens), try increasing it',
  type: 'exceed_context_size_error',
  n_prompt_tokens: 92440,
  n_ctx: 75008,
};

function llamaCppError(): OpenAIAPIError {
  return new OpenAIAPIError(400, LLAMA_BODY, LLAMA_BODY.message, new Headers());
}

describe('agents/provider-overflow (#520)', () => {
  describe('parseProviderOverflow', () => {
    it('detects a llama.cpp/Lemonade exceed_context_size_error and reads both token counts [unit]', () => {
      expect(parseProviderOverflow(llamaCppError())).to.deep.equal({
        promptTokens: 92440,
        contextSize: 75008,
      });
    });

    it('falls back to parsing counts out of the message when the body extras are absent [unit]', () => {
      const err = new OpenAIAPIError(
        400,
        { type: 'exceed_context_size_error', message: LLAMA_BODY.message },
        LLAMA_BODY.message,
        new Headers(),
      );
      expect(parseProviderOverflow(err)).to.deep.equal({
        promptTokens: 92440,
        contextSize: 75008,
      });
    });

    it('detects OpenAI context_length_exceeded with no counts [unit]', () => {
      const err = new OpenAIAPIError(
        400,
        { code: 'context_length_exceeded' },
        "This model's maximum context length is 8192 tokens.",
        new Headers(),
      );
      expect(parseProviderOverflow(err)).to.deep.equal({});
    });

    it('detects an Anthropic "prompt is too long" 400 and parses its counts [unit]', () => {
      const err = new AnthropicAPIError(
        400,
        {
          type: 'invalid_request_error',
          message: 'prompt is too long: 205,726 tokens > 200,000 maximum',
        },
        'prompt is too long: 205,726 tokens > 200,000 maximum',
        new Headers(),
        'invalid_request_error',
      );
      expect(parseProviderOverflow(err)).to.deep.equal({
        promptTokens: 205726,
        contextSize: 200000,
      });
    });

    it('unwraps a PipeEventsError to the source error [unit]', () => {
      const wrapped = new PipeEventsError(llamaCppError());
      expect(parseProviderOverflow(wrapped)?.promptTokens).to.equal(92440);
    });

    it('is NOT triggered by ContextBudgetExceededError — the two are distinct [unit]', () => {
      const err = new ContextBudgetExceededError(
        'exceeds the available context size even after truncation',
      );
      expect(parseProviderOverflow(err)).to.equal(null);
      expect(isProviderOverflow(err)).to.equal(false);
    });

    it('ignores a same-worded message on a non-400 status (e.g. a 500) [unit]', () => {
      const err = new OpenAIAPIError(500, undefined, LLAMA_BODY.message, new Headers());
      expect(parseProviderOverflow(err)).to.equal(null);
    });

    it('ignores unrelated 400s, plain errors, and non-Error values [unit]', () => {
      const bad = new OpenAIAPIError(400, { code: 'invalid_value' }, 'bad param', new Headers());
      expect(parseProviderOverflow(bad)).to.equal(null);
      expect(parseProviderOverflow(new Error('boom'))).to.equal(null);
      expect(parseProviderOverflow('context length exceeded')).to.equal(null);
      expect(parseProviderOverflow(undefined)).to.equal(null);
    });
  });

  describe('classifyChatError', () => {
    it('classifies a llama.cpp overflow on an openai-compatible provider as context_length (was unknown) [unit]', () => {
      const classified = classifyChatError(llamaCppError(), 'openai-compatible');
      expect(classified.category).to.equal('context_length');
    });
  });
});
