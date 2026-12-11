/* Adaptateur de test : expose une base node:sqlite avec la même interface
 * que @tauri-apps/plugin-sql ({ execute, select }), pour exercer le vrai
 * SQL de db.js / txTable.js sans Tauri. Les nombres sont liés comme le fait
 * le plugin (f64) et les lignes renvoyées en objets simples.
 *
 * node:sqlite est intégré à Node ≥ 22.13 ; null si indisponible. */

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}

export const hasNodeSqlite = !!DatabaseSync;

export function openTestDatabase(path = ":memory:") {
  const raw = new DatabaseSync(path);
  const calls = [];
  const db = {
    raw,
    calls,
    async execute(sql, params = []) {
      calls.push(sql);
      const r = raw.prepare(sql).run(...params);
      return { rowsAffected: Number(r.changes), lastInsertId: Number(r.lastInsertRowid) };
    },
    async select(sql, params = []) {
      calls.push(sql);
      return raw.prepare(sql).all(...params).map(row => ({ ...row }));
    },
  };
  return db;
}
