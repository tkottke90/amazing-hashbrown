import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { AnyProviderConfig } from '../../config/env.js';
import {
  buildCandidateModel,
  buildJudgeModel,
  ownSamplingFor,
  samplingOverride,
  type ModelFactory,
} from './candidate-models.js';

const none = { temperature: null, topP: null, topK: null, repeatPenalty: null, numCtx: null };

const ollama = {
  name: 'local',
  type: 'ollama',
  temperature: 0.7,
  topP: 0.9,
  seed: 1,
  numCtx: 8192,
  models: [{ id: 'm', temperature: 0.2, topK: 40 }],
} as unknown as AnyProviderConfig;

describe('samplingOverride', () => {
  it('sends nothing for a null value, even when the config file sets a default [unit]', () => {
    const out = samplingOverride(ollama, none, undefined) as unknown as Record<string, unknown>;
    expect(out).to.not.have.any.keys('temperature', 'topP', 'numCtx', 'seed');
  });

  it('strips per-model sampling so a model entry cannot override the chosen values [unit]', () => {
    const out = samplingOverride(ollama, { ...none, temperature: 1 }, 5);
    expect(out.models?.[0]).to.deep.equal({ id: 'm' });
    expect((out as unknown as { temperature: number }).temperature).to.equal(1);
  });

  it('sends exactly the chosen values and the seed [unit]', () => {
    const out = samplingOverride(
      ollama,
      { temperature: 0, topP: 0.5, topK: 10, repeatPenalty: 1.1, numCtx: 4096 },
      7,
    ) as unknown as Record<string, unknown>;
    expect(out).to.include({
      temperature: 0,
      topP: 0.5,
      topK: 10,
      repeatPenalty: 1.1,
      numCtx: 4096,
      seed: 7,
    });
  });

  it('keeps a chosen temperature of 0 rather than treating it as unset [unit]', () => {
    const out = samplingOverride(ollama, { ...none, temperature: 0 }, undefined);
    expect((out as unknown as { temperature: number }).temperature).to.equal(0);
  });

  it('never sends a seed to Anthropic [unit]', () => {
    const anthropic = { name: 'a', type: 'anthropic' } as unknown as AnyProviderConfig;
    expect(samplingOverride(anthropic, none, 5)).to.not.have.property('seed');
  });

  it('does not mutate the configured provider [unit]', () => {
    samplingOverride(ollama, none, 1);
    expect((ollama as unknown as { temperature: number }).temperature).to.equal(0.7);
  });
});

describe('model builders', () => {
  const calls: Array<{ config: Record<string, unknown>; model: string }> = [];
  const factory: ModelFactory = {
    resolveProvider: () => ollama,
    create: (config, model) => {
      calls.push({ config: config as unknown as Record<string, unknown>, model });
      return {} as never;
    },
  };

  it('builds the Candidate with its own sampling and the per-Trial seed [unit]', () => {
    calls.length = 0;
    buildCandidateModel(
      {
        provider: 'local',
        model: 'm',
        temperature: 0.3,
        topP: null,
        topK: null,
        repeatPenalty: null,
        numCtx: null,
      },
      99,
      factory,
    );
    expect(calls[0]?.model).to.equal('m');
    expect(calls[0]?.config).to.include({ temperature: 0.3, seed: 99 });
  });

  it('pins the Judge to temperature 0 with nothing else sent [unit]', () => {
    calls.length = 0;
    buildJudgeModel({ provider: 'local', model: 'j' }, factory);
    expect(calls[0]?.config).to.include({ temperature: 0, seed: 42 });
    expect(calls[0]?.config).to.not.have.any.keys('topP', 'numCtx', 'topK');
  });
});

describe('ownSamplingFor', () => {
  it('lets the model entry override the provider default and nulls what is unset [unit]', () => {
    expect(ownSamplingFor(ollama, 'm')).to.deep.equal({
      temperature: 0.2,
      topP: 0.9,
      topK: 40,
      repeatPenalty: null,
      numCtx: 8192,
    });
  });

  it('falls back to the provider default for a model with no entry [unit]', () => {
    expect(ownSamplingFor(ollama, 'other').temperature).to.equal(0.7);
  });

  it('is all null when nothing is configured [unit]', () => {
    expect(
      ownSamplingFor({ name: 'x', type: 'anthropic' } as AnyProviderConfig, 'm'),
    ).to.deep.equal({
      temperature: null,
      topP: null,
      topK: null,
      repeatPenalty: null,
      numCtx: null,
    });
  });
});
