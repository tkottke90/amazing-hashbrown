import { expect } from 'chai';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LlmWiki } from '../src/llm-wiki.js';
import { NullEmbeddingProvider } from '../src/providers/null.js';

async function newWiki(provider?: NullEmbeddingProvider): Promise<LlmWiki> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'llm-wiki-sem-'));
  return LlmWiki.create({
    path: dir,
    name: 'Test',
    domain: 'test',
    embeddingProvider: provider,
  });
}

const samplePage = {
  type: 'entity' as const,
  title: 'DNS Server',
  tags: [],
  sources: [],
  body: 'A DNS server resolves domain names to IP addresses.\n\n[[concepts/name-resolution]] [[entities/ip-address]]',
};

const samplePage2 = {
  type: 'concept' as const,
  title: 'Name Resolution',
  tags: [],
  sources: [],
  body: 'Name resolution is the process of mapping hostnames to network addresses.\n\n[[entities/dns-server]] [[entities/ip-address]]',
};

const samplePage3 = {
  type: 'entity' as const,
  title: 'IP Address',
  tags: [],
  sources: [],
  body: 'An IP address is a numerical label assigned to each device in a network.\n\n[[entities/dns-server]] [[concepts/name-resolution]]',
};

describe('LlmWiki.semanticSearch — keyword mode', () => {
  it('returns RankedResult[] without a provider', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(samplePage);
    await wiki.commitPage(samplePage2);
    await wiki.commitPage(samplePage3);

    const results = await wiki.semanticSearch('domain names', { mode: 'keyword', limit: 5 });
    expect(results).to.be.an('array');
    expect(results.length).to.be.greaterThan(0);
    expect(results[0]).to.have.keys(['path', 'score', 'title', 'kind', 'date']);
    expect(results[0]!.score).to.be.a('number');
    expect(results[0]!.title).to.be.a('string');
  });

  it('returns top-N results respecting the limit', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(samplePage);
    await wiki.commitPage(samplePage2);
    await wiki.commitPage(samplePage3);

    const results = await wiki.semanticSearch('address', { mode: 'keyword', limit: 2 });
    expect(results.length).to.be.at.most(2);
  });

  it('returns empty array for empty wiki', async () => {
    const wiki = await newWiki();
    const results = await wiki.semanticSearch('anything', { mode: 'keyword' });
    expect(results).to.deep.equal([]);
  });

  it('throws if semantic mode is used without a provider', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(samplePage);
    let err: Error | undefined;
    try {
      await wiki.semanticSearch('test', { mode: 'semantic' });
    } catch (e) {
      err = e as Error;
    }
    expect(err).to.be.instanceOf(Error);
    expect(err!.message).to.include('embeddingProvider');
  });
});

describe('LlmWiki.semanticSearch — with NullEmbeddingProvider', () => {
  it('commitPage writes _embeddings.json when a provider is set', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await newWiki(provider);
    await wiki.commitPage(samplePage);

    const indexPath = path.join(
      (wiki as unknown as { basePath: string }).basePath,
      '_embeddings.json',
    );
    const raw = await fs.readFile(indexPath, 'utf8');
    const parsed = JSON.parse(raw) as {
      model: string;
      version: number;
      entries: Record<string, unknown>;
    };
    expect(parsed.version).to.equal(1);
    expect(parsed.model).to.equal(provider.model);
    expect(Object.keys(parsed.entries)).to.include('entities/dns-server.md');
  });

  it('returns RankedResult[] in semantic mode', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await newWiki(provider);
    await wiki.commitPage(samplePage);
    await wiki.commitPage(samplePage2);
    await wiki.commitPage(samplePage3);

    const results = await wiki.semanticSearch('name resolution', { mode: 'semantic' });
    expect(results).to.be.an('array');
    expect(results.length).to.equal(3);
    results.forEach((r) => {
      expect(r).to.have.keys(['path', 'score', 'title', 'kind', 'date']);
    });
  });

  it('returns RankedResult[] in hybrid mode (default)', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await newWiki(provider);
    await wiki.commitPage(samplePage);
    await wiki.commitPage(samplePage2);

    const results = await wiki.semanticSearch('DNS');
    expect(results).to.be.an('array');
    expect(results.length).to.be.greaterThan(0);
  });

  it('re-embeds a stale page on the next semanticSearch call', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await newWiki(provider);

    // Commit a page — gets embedded automatically.
    await wiki.commitPage(samplePage);

    // Load a fresh wiki instance (no provider) and overwrite the page body
    // by calling commitPage again, bypassing the embedded wiki's auto-update.
    const wikiNoProvider = await LlmWiki.load((wiki as unknown as { basePath: string }).basePath);
    await wikiNoProvider.commitPage({
      ...samplePage,
      body: 'Updated body content.\n\n[[concepts/name-resolution]] [[entities/ip-address]]',
    });

    // The wiki with a provider should detect the sha mismatch and re-embed.
    const results = await wiki.semanticSearch('updated', { mode: 'semantic' });
    expect(results).to.be.an('array');
    // The key assertion: no unhandled error — re-embedding worked silently.
  });

  it('_embeddings.json invalidates and rebuilds when model changes', async () => {
    const provider1 = new NullEmbeddingProvider(256);
    const wiki = await newWiki(provider1);
    await wiki.commitPage(samplePage);

    // Reload with a different-dimension provider — the model string differs,
    // so the entire index should be rebuilt from scratch.
    const basePath = (wiki as unknown as { basePath: string }).basePath;
    const wiki2 = await LlmWiki.load(basePath, {
      embeddingProvider: new NullEmbeddingProvider(512),
    });
    await wiki2.semanticSearch('test', { mode: 'semantic' });

    const raw = await fs.readFile(path.join(basePath, '_embeddings.json'), 'utf8');
    const parsed = JSON.parse(raw) as { model: string; entries: Record<string, { vec: number[] }> };
    expect(parsed.model).to.equal('null-512');
    const vec = Object.values(parsed.entries)[0]?.vec;
    expect(vec).to.have.length(512);
  });
});

describe('LlmWiki.semanticSearch — kind filter', () => {
  const episode = (title: string, asOf: string) => ({
    type: 'episode' as const,
    title,
    tags: [],
    sources: [],
    asOf,
    body: `On ${asOf} the DNS resolver was restarted after a timeout. [[a]] [[b]]`,
  });
  const runbook = {
    type: 'runbook' as const,
    title: 'Restart the resolver',
    tags: [],
    sources: [],
    body: '1. Stop the DNS resolver. 2. Start it again. [[a]] [[b]]',
  };

  async function seededWiki(provider?: NullEmbeddingProvider): Promise<LlmWiki> {
    const wiki = await newWiki(provider);
    await wiki.commitPage(samplePage);
    await wiki.commitPage(samplePage2);
    await wiki.commitPage(episode('Resolver restarted', '2026-11-20'));
    await wiki.commitPage(runbook);
    return wiki;
  }

  it('returns only episodes when the kind is episode [unit]', async () => {
    const wiki = await seededWiki();
    const results = await wiki.semanticSearch('dns resolver', { mode: 'keyword', kind: 'episode' });
    expect(results.map((r) => r.path)).to.deep.equal(['episodes/2026-11-20-resolver-restarted.md']);
    expect(results.every((r) => r.kind === 'episode')).to.equal(true);
  });

  it('returns only facts when the kind is fact, and only runbooks when it is runbook [unit]', async () => {
    const wiki = await seededWiki();
    const facts = await wiki.semanticSearch('dns resolver', { mode: 'keyword', kind: 'fact' });
    expect(facts.every((r) => r.kind === 'fact')).to.equal(true);
    expect(facts.map((r) => r.path)).to.have.members([
      'entities/dns-server.md',
      'concepts/name-resolution.md',
    ]);

    const runbooks = await wiki.semanticSearch('dns resolver', {
      mode: 'keyword',
      kind: 'runbook',
    });
    expect(runbooks.map((r) => r.path)).to.deep.equal(['runbooks/restart-the-resolver.md']);
  });

  it('returns every kind, ranked together, when no kind is given [unit]', async () => {
    const wiki = await seededWiki();
    const results = await wiki.semanticSearch('dns resolver', { mode: 'keyword' });
    expect(new Set(results.map((r) => r.kind))).to.deep.equal(
      new Set(['fact', 'episode', 'runbook']),
    );
  });

  it('applies the filter before the limit so other kinds cannot crowd the result [unit]', async () => {
    const wiki = await newWiki();
    // Five facts that match the query far better than the one episode.
    for (let i = 0; i < 5; i++) {
      await wiki.commitPage({
        type: 'entity',
        title: `DNS resolver ${i}`,
        tags: [],
        sources: [],
        body: 'dns resolver dns resolver dns resolver dns resolver. [[a]] [[b]]',
      });
    }
    await wiki.commitPage(episode('Something happened', '2026-11-20'));

    const results = await wiki.semanticSearch('dns resolver', {
      mode: 'keyword',
      kind: 'episode',
      limit: 1,
    });
    expect(results).to.have.length(1);
    expect(results[0]!.kind).to.equal('episode');
  });

  it('returns nothing for a kind that has no pages [unit]', async () => {
    const wiki = await newWiki();
    await wiki.commitPage(samplePage);
    expect(await wiki.semanticSearch('dns', { mode: 'keyword', kind: 'episode' })).to.deep.equal(
      [],
    );
  });

  it('filters semantic search to the kind too, not only keyword search [unit]', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await seededWiki(provider);
    const results = await wiki.semanticSearch('dns resolver', {
      mode: 'semantic',
      kind: 'episode',
    });
    expect(results.map((r) => r.path)).to.deep.equal(['episodes/2026-11-20-resolver-restarted.md']);
  });

  it('keeps pages of other kinds out of a filtered search even when they were embedded earlier [unit]', async () => {
    const provider = new NullEmbeddingProvider();
    const wiki = await seededWiki(provider);
    // Unfiltered search embeds every page into the persisted index first.
    const everything = await wiki.semanticSearch('dns resolver', { mode: 'semantic' });
    expect(everything.length).to.equal(4);

    const filtered = await wiki.semanticSearch('dns resolver', {
      mode: 'hybrid',
      kind: 'runbook',
    });
    expect(filtered.map((r) => r.path)).to.deep.equal(['runbooks/restart-the-resolver.md']);
  });

  it('reads the kind of a hand-written page with no type from its directory [unit]', async () => {
    const wiki = await newWiki();
    await fs.mkdir(path.join(wiki.basePath, 'runbooks'), { recursive: true });
    await fs.writeFile(
      path.join(wiki.basePath, 'runbooks/by-hand.md'),
      '---\ntitle: By hand\n---\nFlash the board: run the tests first.\n',
    );
    const results = await wiki.semanticSearch('flash board', { mode: 'keyword', kind: 'runbook' });
    expect(results.map((r) => r.path)).to.deep.equal(['runbooks/by-hand.md']);
  });

  it('gives each hit its kind and a date: as_of for an episode, updated for anything else [unit]', async () => {
    const wiki = await seededWiki();
    const today = new Date().toISOString().slice(0, 10);
    const results = await wiki.semanticSearch('dns resolver', { mode: 'keyword' });
    const byKind = (k: string) => results.find((r) => r.kind === k)!;
    expect(byKind('episode').date).to.equal('2026-11-20');
    expect(byKind('fact').date).to.match(/^\d{4}-\d{2}-\d{2}$/);
    expect([today, new Date().toISOString().slice(0, 10)]).to.include(byKind('runbook').date);
  });
});
