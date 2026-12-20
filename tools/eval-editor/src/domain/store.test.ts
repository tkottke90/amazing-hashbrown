import { expect } from 'chai';
import { createStore } from './store.js';
import { evalToYaml, capabilitiesToYaml } from './serialize.js';
import { createMemoryFs } from '../test-support/memory-fs.js';
import { makeCapability, makeEval } from '../test-support/fixtures.js';
import { TestTypes } from '../test-support/tags.js';

const DATA = '/data';

describe('store', () => {
  describe('ensureDataDir', () => {
    it(`creates the folders and an empty capabilities file on first start ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs();
      await createStore(fs, DATA).ensureDataDir();
      expect(fs.dirs.has('/data/evals')).to.equal(true);
      expect(fs.dirs.has('/data/reports')).to.equal(true);
      expect(fs.files.get('/data/capabilities.yaml')).to.contain('capabilities: []');
    });

    it(`does not overwrite an existing capabilities file ${TestTypes.UNIT}`, async () => {
      const original = capabilitiesToYaml([makeCapability()]);
      const fs = createMemoryFs({ '/data/capabilities.yaml': original });
      await createStore(fs, DATA).ensureDataDir();
      expect(fs.files.get('/data/capabilities.yaml')).to.equal(original);
    });
  });

  describe('capabilities', () => {
    it(`round-trips through save and load ${TestTypes.UNIT}`, async () => {
      const store = createStore(createMemoryFs(), DATA);
      await store.ensureDataDir();
      const caps = [
        makeCapability(),
        makeCapability({ id: 'other', name: 'Other', required: false }),
      ];
      await store.saveCapabilities(caps);
      expect(await store.loadCapabilities()).to.deep.equal(caps);
    });

    it(`explains an invalid capabilities file instead of returning partial data ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({ '/data/capabilities.yaml': 'capabilities:\n  - id: Bad Id\n' });
      let message = '';
      try {
        await createStore(fs, DATA).loadCapabilities();
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).to.contain('capabilities.yaml');
    });
  });

  describe('evals', () => {
    it(`lists valid evals and reports a malformed file without stopping ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({
        '/data/evals/good-one.yaml': evalToYaml(makeEval({ id: 'good-one' })),
        '/data/evals/broken.yaml': 'id: broken\nname: [unclosed',
        '/data/evals/also-good.yaml': evalToYaml(makeEval({ id: 'also-good' })),
      });
      const entries = await createStore(fs, DATA).listEvals();
      expect(entries.map((e) => `${e.state}:${e.id}`)).to.deep.equal([
        'ok:also-good',
        'invalid:broken',
        'ok:good-one',
      ]);
    });

    it(`flags a file whose id does not match its file name ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({ '/data/evals/one.yaml': evalToYaml(makeEval({ id: 'two' })) });
      const [entry] = await createStore(fs, DATA).listEvals();
      expect(entry?.state).to.equal('invalid');
      if (entry?.state === 'invalid') expect(entry.message).to.contain('file name');
    });

    it(`ignores files that are not YAML, such as leftover temp files ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({ '/data/evals/.one.yaml.tmp': 'junk' });
      await createStore(fs, DATA).ensureDataDir();
      expect(await createStore(fs, DATA).listEvals()).to.deep.equal([]);
    });

    it(`returns an empty list when nothing has been saved yet ${TestTypes.UNIT}`, async () => {
      expect(await createStore(createMemoryFs(), DATA).listEvals()).to.deep.equal([]);
    });

    it(`reads back an eval that was written ${TestTypes.UNIT}`, async () => {
      const store = createStore(createMemoryFs(), DATA);
      await store.ensureDataDir();
      await store.writeEval(makeEval());
      const file = await store.readEval('nested-args-wiki-create');
      expect(file.state === 'ok' && file.eval).to.deep.equal(makeEval());
    });

    it(`reports a missing eval as missing ${TestTypes.UNIT}`, async () => {
      expect((await createStore(createMemoryFs(), DATA).readEval('nope')).state).to.equal(
        'missing',
      );
    });

    it(`gives the raw content of an invalid eval so it can be fixed in the form ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({ '/data/evals/odd.yaml': 'id: odd\nname: Odd\n' });
      const file = await createStore(fs, DATA).readEval('odd');
      expect(file.state).to.equal('invalid');
      if (file.state === 'invalid') expect(file.raw).to.deep.include({ id: 'odd', name: 'Odd' });
    });

    it(`replaces an existing eval atomically: a failed rename keeps the old file and leaves no temp file ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs();
      const store = createStore(fs, DATA);
      await store.ensureDataDir();
      await store.writeEval(makeEval());
      const before = fs.files.get('/data/evals/nested-args-wiki-create.yaml');
      fs.failNext('rename');
      let failed = false;
      try {
        await store.writeEval(makeEval({ name: 'Changed' }));
      } catch {
        failed = true;
      }
      expect(failed).to.equal(true);
      expect(fs.files.get('/data/evals/nested-args-wiki-create.yaml')).to.equal(before);
      expect([...fs.files.keys()].filter((k) => k.endsWith('.tmp'))).to.deep.equal([]);
    });

    it(`refuses to write an eval that does not validate ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs();
      let failed = false;
      try {
        await createStore(fs, DATA).writeEval(makeEval({ purpose: '' }));
      } catch {
        failed = true;
      }
      expect(failed).to.equal(true);
      expect(fs.files.size).to.equal(0);
    });

    it(`deletes an eval file ${TestTypes.UNIT}`, async () => {
      const store = createStore(createMemoryFs(), DATA);
      await store.ensureDataDir();
      await store.writeEval(makeEval());
      await store.deleteEval('nested-args-wiki-create');
      expect((await store.readEval('nested-args-wiki-create')).state).to.equal('missing');
    });

    it(`treats deleting a missing eval as a no-op ${TestTypes.UNIT}`, async () => {
      const store = createStore(createMemoryFs(), DATA);
      await store.deleteEval('never-existed');
    });
  });

  describe('path safety', () => {
    for (const bad of ['../capabilities', 'a/b', '..', '', 'UP PER']) {
      it(`rejects the id ${JSON.stringify(bad)} before touching the filesystem ${TestTypes.UNIT}`, async () => {
        const fs = createMemoryFs();
        const store = createStore(fs, DATA);
        for (const action of [() => store.readEval(bad), () => store.deleteEval(bad)]) {
          let failed = false;
          try {
            await action();
          } catch {
            failed = true;
          }
          expect(failed, 'expected rejection').to.equal(true);
        }
        expect(fs.calls).to.deep.equal([]);
      });
    }
  });

  describe('reports and validation (written by the runner, read-only here)', () => {
    const report = (runId: string, startedAt: string) =>
      `runId: ${runId}\nmodel: m\nstartedAt: ${startedAt}\nresults: []\n`;

    it(`lists reports newest first and skips unreadable ones ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({
        '/data/reports/old.yaml': report('old', '2026-01-01T00:00:00Z'),
        '/data/reports/new.yaml': report('new', '2026-02-01T00:00:00Z'),
        '/data/reports/bad.yaml': 'not: a report',
      });
      const reports = await createStore(fs, DATA).listReports();
      expect(reports.map((r) => r.runId)).to.deep.equal(['new', 'old']);
    });

    it(`writes a report that listReports reads back ${TestTypes.UNIT}`, async () => {
      const store = createStore(createMemoryFs(), DATA);
      const report = { runId: 'run-1', model: 'm', startedAt: 's', results: [] };
      await store.writeReport(report);
      expect(await store.listReports()).to.deep.equal([report]);
    });

    it(`refuses a run id that would escape the reports folder ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs();
      let thrown = false;
      try {
        await createStore(fs, DATA).writeReport({
          runId: '../evil',
          model: 'm',
          startedAt: 's',
          results: [],
        });
      } catch {
        thrown = true;
      }
      expect(thrown).to.equal(true);
      expect(fs.files.size).to.equal(0);
    });

    it(`leaves the previous report and no temp file when the rename fails ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs();
      const store = createStore(fs, DATA);
      await store.writeReport({ runId: 'r', model: 'old', startedAt: 's', results: [] });
      const before = fs.files.get('/data/reports/r.yaml');
      fs.failNext('rename');
      let thrown = false;
      try {
        await store.writeReport({ runId: 'r', model: 'new', startedAt: 's', results: [] });
      } catch {
        thrown = true;
      }
      expect(thrown).to.equal(true);
      expect(fs.files.get('/data/reports/r.yaml')).to.equal(before);
      expect([...fs.files.keys()].filter((k) => k.endsWith('.tmp'))).to.deep.equal([]);
    });

    it(`returns no reports when the folder does not exist ${TestTypes.UNIT}`, async () => {
      expect(await createStore(createMemoryFs(), DATA).listReports()).to.deep.equal([]);
    });

    it(`reads an empty ledger when validation.yaml is absent ${TestTypes.UNIT}`, async () => {
      expect(await createStore(createMemoryFs(), DATA).readValidation()).to.deep.equal({
        evals: {},
      });
    });

    it(`reads the validation ledger when present ${TestTypes.UNIT}`, async () => {
      const fs = createMemoryFs({
        '/data/validation.yaml':
          'evals:\n  one:\n    status: valid\n    hash: abc\n    checkedAt: "2026-01-01"\n',
      });
      const ledger = await createStore(fs, DATA).readValidation();
      expect(ledger.evals['one']?.status).to.equal('valid');
    });
  });
});
