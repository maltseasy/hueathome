import { DatabaseSync } from 'node:sqlite';

/** Steps closer together than this, from the same place, are one entry: a drag is one change. */
const MERGE_MS = 3000;
/** A step of a drag switches nothing off and starts no effect: a switch-off and the switch-on after it are two.
 *  Nor is it what a sensor saw: a door opened and closed at once did both. */
const step = (set) => set?.on !== false && set?.effect === undefined && set?.occupied === undefined;

/**
 * What happened to each device, kept for good in `history.db` (about 90 bytes an entry): each command and where it came from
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

  return {
    /** Keeps one thing that happened to a device: `{set, error}` says what. */
    record(device, what, by, { set, error } = {}) {
      const at = Date.now();
      const before = last.get(device);
      const was = before && JSON.parse(before.detail);
      // A failure is kept as it was, and apart from what came after it.
      const steps = was && step(was.set) && step(set) && was.error === error;
      if (steps && before.what === what && before.by === by && at - before.at < MERGE_MS) {
        const merged = { set: { ...was.set, ...set }, error };
        update.run(at, JSON.stringify(merged), before.id);
      } else insert.run(at, device, what, by, JSON.stringify({ set, error }));
    },
    /** The latest first: of one device, or of all of them. A lamp's `parts` come along, less their `away`
     *  and `back`: a part stops and starts answering only with its lamp, which is said once. */
    list({ device, parts = [], limit = 50 }) {
      const theirs = `WHERE device = ? OR
        (device IN (SELECT value FROM json_each(?)) AND what NOT IN ('away', 'back'))`;
      const rows = device
        ? db
            .prepare(`SELECT * FROM events ${theirs} ORDER BY id DESC LIMIT ?`)
            .all(device, JSON.stringify(parts), limit)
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
