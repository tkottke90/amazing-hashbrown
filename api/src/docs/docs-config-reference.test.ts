import { describe, it } from 'mocha';
import { expect } from 'chai';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AppConfigSchema } from '../config/env.js';
import { collectConfigKeyPaths, pageDocumentsKey } from './docs-config-reference.js';

const PAGE = path.resolve(
  import.meta.dirname,
  '../../../docs-site/content/docs/reference/configuration.md',
);

// Read through env.ts's own getter rather than the schema, so the schema cannot list it.
const KEYS_OUTSIDE_THE_SCHEMA = ['host'];

describe('collectConfigKeyPaths', () => {
  const schema = z.object({
    port: z.number().default(3000),
    chat: z
      .object({
        flag: z.boolean().default(false),
        inner: z.object({ size: z.number() }).optional(),
      })
      .optional(),
    open: z.record(z.string(), z.object({ hidden: z.string() })).default({}),
    list: z.array(z.object({ hidden: z.string() })).default([]),
  });

  it('walks nested objects through optional and default wrappers [unit]', () => {
    expect(collectConfigKeyPaths(schema)).to.include.members([
      'port',
      'chat',
      'chat.flag',
      'chat.inner',
      'chat.inner.size',
    ]);
  });

  it('treats records and arrays as one open-ended key [unit]', () => {
    const paths = collectConfigKeyPaths(schema);
    expect(paths).to.include.members(['open', 'list']);
    expect(paths.filter((p) => p.endsWith('hidden'))).to.deep.equal([]);
  });
});

describe('pageDocumentsKey', () => {
  it('matches a full path or a section prefix, and nothing looser [unit]', () => {
    const md = 'Use `chat.mcpToolCache.ttlMs` and `agent.loopGuard.enabled`.';
    expect(pageDocumentsKey(md, 'chat.mcpToolCache.ttlMs')).to.equal(true);
    expect(pageDocumentsKey(md, 'agent.loopGuard')).to.equal(true);
    expect(pageDocumentsKey(md, 'ttlMs')).to.equal(false);
    expect(pageDocumentsKey(md, 'chat.mcpToolCache.ledgerCap')).to.equal(false);
  });
});

describe('docs: reference/configuration.md', () => {
  const markdown = readFileSync(PAGE, 'utf8');
  const keys = [...collectConfigKeyPaths(AppConfigSchema), ...KEYS_OUTSIDE_THE_SCHEMA];

  it('walks the real config schema [unit]', () => {
    expect(keys).to.include.members(['port', 'chat.contextWindow.maxTokens', 'host']);
  });

  it('documents every config key, so a new option cannot ship undocumented [unit]', () => {
    const missing = keys.filter((key) => !pageDocumentsKey(markdown, key));
    expect(
      missing,
      `Add these keys to docs-site/content/docs/reference/configuration.md, in backticks: ${missing.join(', ')}`,
    ).to.deep.equal([]);
  });
});
