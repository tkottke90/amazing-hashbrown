import { describe, it } from 'mocha';
import { expect } from 'chai';
import { AgentCache } from './agent-cache.js';

describe('agents/agent-cache', () => {
  it('builds once per key [unit]', async () => {
    const cache = new AgentCache<number>();
    let builds = 0;
    await cache.getOrBuild('a', async () => ++builds);
    expect(await cache.getOrBuild('a', async () => ++builds)).to.equal(1);
  });

  it('does not cache a build that was invalidated while in flight [unit]', async () => {
    const cache = new AgentCache<string>();
    let release!: (v: string) => void;
    const pending = cache.getOrBuild('a', () => new Promise((r) => (release = r)));
    cache.clear();
    release('stale');
    expect(await pending).to.equal('stale');
    expect(await cache.getOrBuild('a', async () => 'fresh')).to.equal('fresh');
  });

  it('deletes only the matching keys [unit]', async () => {
    const cache = new AgentCache<string>();
    await cache.getOrBuild('ws1:x', async () => 'one');
    await cache.getOrBuild('ws2:x', async () => 'two');
    cache.deleteWhere((k) => k.startsWith('ws1:'));
    expect(await cache.getOrBuild('ws1:x', async () => 'rebuilt')).to.equal('rebuilt');
    expect(await cache.getOrBuild('ws2:x', async () => 'rebuilt')).to.equal('two');
  });
});
