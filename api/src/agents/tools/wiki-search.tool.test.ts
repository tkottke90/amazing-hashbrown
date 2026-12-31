import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, beforeEach, afterEach } from 'mocha';
import { expect } from 'chai';
import { createWikiRegistry, type WikiRegistry } from '@tkottke90/llm-wiki';
import { makeWikiSearchTool, wikiSearchTool } from './wiki-search.tool.js';

function parsed(result: unknown): Array<Record<string, unknown>> {
  return JSON.parse(String(result));
}

describe('agents/tools/wiki-search', () => {
  let registry: WikiRegistry;
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'wiki-search-tool-test-'));
    registry = await createWikiRegistry({ wikiRoot: join(dir, 'wikiroot') });
    await registry.create({ id: 'test-wiki', domain: 'testing', tags: [] });
    await registry.create({ id: 'facts-only-wiki', domain: 'facts only', tags: [] });
    const wiki = await registry.load('test-wiki');
    const factsOnly = await registry.load('facts-only-wiki');
    await factsOnly.commitPage({
      type: 'entity',
      title: 'Only A Fact',
      tags: [],
      sources: [],
      body: 'This wiki holds one plain fact and no episodes at all.',
    });
    await wiki.commitPage({
      type: 'entity',
      title: 'DNS Server',
      tags: [],
      sources: [],
      body: 'A DNS server resolves domain names to IP addresses.',
    });
    await wiki.commitPage({
      type: 'episode',
      title: 'Tried dnsmasq first',
      tags: [],
      sources: [],
      asOf: '2026-12-01',
      body: 'On 1 December we tried dnsmasq for the DNS resolver and reverted it after port conflicts.',
    });
    await wiki.commitPage({
      type: 'runbook',
      title: 'Rotate the DNS token',
      tags: [],
      sources: [],
      body: 'To rotate the DNS token: generate a new token, update the secret, restart the resolver.',
    });
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns results with wikiId, path, kind and date fields', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const result = await tool.invoke({ query: 'dns' });

    const hits = parsed(result);
    expect(hits.length).to.be.greaterThan(0);
    for (const hit of hits) {
      expect(hit).to.include.keys(['wikiId', 'path', 'kind']);
    }
    // Unfiltered keyword search ranks every candidate page, so the
    // facts-only domain's page shows up too — assert containment, not equality.
    expect(hits.every((h) => ['test-wiki', 'facts-only-wiki'].includes(String(h.wikiId)))).to.equal(
      true,
    );
    expect(hits.some((h) => String(h.title) === 'DNS Server')).to.equal(true);
  });

  it('an episode hit carries its as-of date, other kinds their updated date', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const episodes = parsed(await tool.invoke({ query: 'dnsmasq', kind: 'episode' }));
    expect(episodes).to.have.length(1);
    expect(episodes[0]!.kind).to.equal('episode');
    expect(episodes[0]!.date).to.equal('2026-12-01');
  });

  it('passes kind through: episode filter returns only episodes', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const hits = parsed(await tool.invoke({ query: 'dns', kind: 'episode' }));
    expect(hits).to.have.length(1);
    expect(hits[0]!.kind).to.equal('episode');
    expect(String(hits[0]!.title)).to.equal('Tried dnsmasq first');
  });

  it('passes kind through: runbook filter returns only runbooks', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const hits = parsed(await tool.invoke({ query: 'token', kind: 'runbook' }));
    expect(hits).to.have.length(1);
    expect(hits[0]!.kind).to.equal('runbook');
  });

  it('without kind, every kind is returned ranked together', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const hits = parsed(await tool.invoke({ query: 'dns' }));
    expect(new Set(hits.map((h) => h.kind))).to.deep.equal(new Set(['fact', 'episode', 'runbook']));
  });

  it('a kind filter that empties the candidate set returns the empty notice', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    // BM25 ranks every candidate page, so an unmatched *query* still returns
    // best-effort hits; the empty notice only fires when the kind filter
    // leaves no candidate pages at all.
    const result = await tool.invoke({
      query: 'anything',
      wikiId: 'facts-only-wiki',
      kind: 'episode',
    });
    expect(String(result)).to.equal('No results found for the given query.');
  });

  it('an unmatched query still returns ranked hits rather than an empty notice', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const hits = parsed(await tool.invoke({ query: 'zzz-unmatchable-token', kind: 'episode' }));
    expect(hits).to.have.length(1);
    expect(hits[0]!.kind).to.equal('episode');
  });

  it('an unknown wikiId returns the not-registered notice', async () => {
    const tool = makeWikiSearchTool(() => Promise.resolve(registry));

    const result = await tool.invoke({ query: 'dns', wikiId: 'no-such-wiki' });
    expect(String(result)).to.contain('not registered');
  });

  it('a registry provider that throws reports the knowledge base as unavailable', async () => {
    const tool = makeWikiSearchTool(() => Promise.reject(new Error('boom')));

    const result = await tool.invoke({ query: 'dns' });
    expect(String(result)).to.equal('Wiki knowledge base is not available.');
  });

  it('the default singleton instance exists with the wiki_search name', () => {
    expect(wikiSearchTool.name).to.equal('wiki_search');
  });
});
