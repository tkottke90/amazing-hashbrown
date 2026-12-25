import { expect } from 'chai';
import Database from 'better-sqlite3';
import { CurationStore } from './curation-store.js';

describe('services/curation-store', () => {
  it('creates its tables on a database where another branch used versions 49 to 51 [unit]', () => {
    const db = new Database(':memory:');
    db.exec('CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT)');
    for (const version of [49, 50, 51]) {
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(version, 'earlier');
    }

    const store = new CurationStore(db);

    expect(store.getOpenRun(), 'curation_runs should exist and be empty').to.equal(null);
    db.close();
  });
});
