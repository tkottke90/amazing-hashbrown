import { expect } from 'chai';
import { createThreadCache } from './thread-cache.js';
import { emptyCache, upsertEntries } from './threads.js';
import { createMemoryFs } from '../test-support/memory-fs.js';
import { TestTypes } from '../test-support/tags.js';

const PATH = '/cache/threads.js';

const sample = () =>
  upsertEntries(emptyCache(), [
    {
      id: 't-1',
      source: 'prod.example.com',
      title: 'A title',
      updatedAt: 'u',
      fetchedAt: 'f',
      provider: null,
      model: 'm',
      review: { status: 'pending' },
      flags: [],
    },
  ]);

describe('createThreadCache', () => {
  it(`loads an empty cache when the file does not exist ${TestTypes.UNIT}`, async () => {
    const result = await createThreadCache(createMemoryFs(), PATH).load();
    expect(result).to.deep.equal({ cache: emptyCache(), recovered: false });
  });

  it(`round-trips what it saves ${TestTypes.UNIT}`, async () => {
    const cache = createThreadCache(createMemoryFs(), PATH);
    await cache.save(sample());
    expect((await cache.load()).cache).to.deep.equal(sample());
  });

  it(`writes a JS module the tool can also import by hand ${TestTypes.UNIT}`, async () => {
    const fs = createMemoryFs();
    await createThreadCache(fs, PATH).save(sample());
    expect(fs.files.get(PATH)).to.match(/^export default \{/);
  });

  it(`saves atomically: a failed rename keeps the previous file and leaves no temp file ${TestTypes.UNIT}`, async () => {
    const fs = createMemoryFs();
    const cache = createThreadCache(fs, PATH);
    await cache.save(sample());
    const before = fs.files.get(PATH);
    fs.failNext('rename');
    let thrown = false;
    try {
      await cache.save(emptyCache());
    } catch {
      thrown = true;
    }
    expect(thrown).to.equal(true);
    expect(fs.files.get(PATH)).to.equal(before);
    expect([...fs.files.keys()].filter((k) => k.endsWith('.tmp'))).to.deep.equal([]);
  });

  it(`sets a corrupt file aside and starts empty instead of crashing ${TestTypes.UNIT}`, async () => {
    const fs = createMemoryFs({ [PATH]: 'export default {not json' });
    const result = await createThreadCache(fs, PATH).load();
    expect(result.recovered).to.equal(true);
    expect(result.cache).to.deep.equal(emptyCache());
    expect(fs.files.get(`${PATH}.bad`)).to.equal('export default {not json');
    expect(fs.files.has(PATH)).to.equal(false);
  });

  it(`treats a different cache version as unreadable ${TestTypes.UNIT}`, async () => {
    const fs = createMemoryFs({
      [PATH]: 'export default {"version":2,"sources":{},"threads":{}};',
    });
    const result = await createThreadCache(fs, PATH).load();
    expect(result.recovered).to.equal(true);
  });

  it(`never writes message text, only index fields ${TestTypes.UNIT}`, async () => {
    const fs = createMemoryFs();
    await createThreadCache(fs, PATH).save(sample());
    expect(
      Object.keys(
        JSON.parse((fs.files.get(PATH) ?? '').replace(/^export default /, '').replace(/;\s*$/, ''))
          .threads['t-1'],
      ).sort(),
    ).to.deep.equal([
      'fetchedAt',
      'flags',
      'id',
      'model',
      'provider',
      'review',
      'source',
      'title',
      'updatedAt',
    ]);
  });
});
