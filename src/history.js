import { DatabaseSync } from 'node:sqlite';

const DAY_MS = 24 * 3600_000;
const KEEP_MS = 90 * DAY_MS;
/** Steps closer together than this, from the same place, are one entry: a drag is one change. */
const MERGE_MS = 3000;

/**
 * What happened to each device, kept for 90 days in `history.db`: each command and where it came from
 * (`by`), each change a device reported that no command here made (`changed`), and each time one stopped
 * (`away`) or started (`back`) answering. It is how to tell, later, why a light did what it did.
 */
export function createHistory({ dir }) {
  const db = new DatabaseSync(`${dir}/history.db`);
  db.exec(`CREATE TABLE IF NOT EXISTS events
    (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, device TEXT NOT NULL, what TEXT NOT NULL, by TEXT, detail TEXT);
    CREATE INDEX IF NOT EXISTS events_device ON events (device, id)`);
  const last = db.prepare('SELECT * FROM events WHERE device = ? ORDER BY id DESC LIMIT 1');
  const insert = db.prepare('INSERT INTO events (at, device, what, by, detail) VALUES (?, ?, ?, ?, ?)');
  const update = db.prepare('UPDATE events SET at = ?, detail = ? WHERE id = ?');
  const prune = db.prepare('DELETE FROM events WHERE at < ?');
  let pruned = 0;

  return {
    /** Keeps one thing that happened to a device: `{set, error}` says what. */
    record(device, what, by, { set, error } = {}) {
      const at = Date.now();
      if (at - pruned > DAY_MS) prune.run((pruned = at) - KEEP_MS);
      const before = last.get(device);
      if (before?.what === what && before.by === by && at - before.at < MERGE_MS) {
        const merged = { set: { ...JSON.parse(before.detail).set, ...set }, error };
        update.run(at, JSON.stringify(merged), before.id);
      } else insert.run(at, device, what, by, JSON.stringify({ set, error }));
    },
    /** The latest first: of one device, or of all of them. */
    list({ device, limit = 50 }) {
      const rows = device
        ? db.prepare('SELECT * FROM events WHERE device = ? ORDER BY id DESC LIMIT ?').all(device, limit)
        : db.prepare('SELECT * FROM events ORDER BY id DESC LIMIT ?').all(limit);
      return rows.map(({ at, device: id, what, by, detail }) => ({
        at: new Date(at).toISOString(),
        device: id,
        what,
        by,
        ...JSON.parse(detail),
      }));
    },
    close: () => db.close(),
  };
}
