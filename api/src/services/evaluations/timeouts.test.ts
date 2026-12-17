import { describe, it } from 'mocha';
import { expect } from 'chai';
import type { AnyProviderConfig } from '../../config/env.js';
import { isLocalProvider, timeoutFor } from './timeouts.js';

const p = (o: Record<string, unknown>): AnyProviderConfig =>
  ({ name: 'x', ...o }) as AnyProviderConfig;
const cfg = { hostedTimeoutMs: 120_000, localTimeoutMs: 300_000 };

describe('isLocalProvider', () => {
  it('treats an Ollama provider with no base URL as local [unit]', () => {
    expect(isLocalProvider(p({ type: 'ollama' }))).to.equal(true);
  });

  it('treats loopback and private-network hosts as local [unit]', () => {
    for (const baseUrl of [
      'http://localhost:11434',
      'http://127.0.0.1:8000/v1',
      'http://192.168.1.20:8000',
      'http://10.0.0.5',
      'http://172.20.1.1',
      'http://box.local:8000',
    ]) {
      expect(isLocalProvider(p({ type: 'openai-compatible', baseUrl })), baseUrl).to.equal(true);
    }
  });

  it('treats public hosts as hosted, including 172.x outside the private range [unit]', () => {
    expect(
      isLocalProvider(p({ type: 'openai-compatible', baseUrl: 'https://api.example.com/v1' })),
    ).to.equal(false);
    expect(isLocalProvider(p({ type: 'openai', baseUrl: 'http://172.32.0.1' }))).to.equal(false);
  });

  it('treats Anthropic and Azure as hosted regardless of URL [unit]', () => {
    expect(isLocalProvider(p({ type: 'anthropic', baseUrl: 'http://localhost' }))).to.equal(false);
    expect(isLocalProvider(p({ type: 'azure-openai' }))).to.equal(false);
  });

  it('treats an unparseable base URL as hosted [unit]', () => {
    expect(isLocalProvider(p({ type: 'openai', baseUrl: 'not a url' }))).to.equal(false);
  });
});

describe('timeoutFor', () => {
  it('gives local providers the longer timeout [unit]', () => {
    expect(timeoutFor(p({ type: 'ollama' }), cfg)).to.equal(300_000);
    expect(timeoutFor(p({ type: 'anthropic' }), cfg)).to.equal(120_000);
  });
});
