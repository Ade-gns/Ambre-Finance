/* ─────────────────────────────────────────────────────────────────
   Table SQLite « transactions » (mode Tauri)

   Remplace l'ancien blob JSON unique stocké sous la clé « transactions »
   de la table clé/valeur. Une ligne par transaction, avec des index sur
   la date et la catégorie (requêtes de l'assistant et du mobile à venir)
   ainsi que sur l'empreinte anti-doublon.

   L'app garde son API synchrone (cache en mémoire dans db.js) : ce module
   reçoit le tableau complet à chaque écriture et n'envoie à SQLite que la
   différence avec ce qui est déjà stocké (lignes ajoutées, modifiées,
   supprimées), par lots.

   Aucune perte : les champs sans colonne dédiée (dow, conf, tpl…) sont
   rangés dans la colonne JSON `extra`, le type de l'id (nombre ou texte)
   est conservé, et `pos` restitue l'ordre exact du tableau.

   `database` est un objet { execute(sql, params), select(sql, params) } :
   l'instance de @tauri-apps/plugin-sql en production, un adaptateur
   node:sqlite dans les tests.
   ───────────────────────────────────────────────────────────────── */

import { toIsoDate, txMonthKey } from "./dates";
import { txFingerprint } from "./dedupe";

/** Version du schéma SQL, suivie par PRAGMA user_version. */
export const TX_TABLE_VERSION = 1;

export const TX_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS transactions (
     id    TEXT PRIMARY KEY NOT NULL,
     pos   INTEGER NOT NULL,
     date  TEXT,
     month TEXT,
     label TEXT,
     sub   TEXT,
     cat   TEXT,
     amt   REAL,
     acc   TEXT,
     mode  TEXT,
     tags  TEXT,
     fp    TEXT NOT NULL,
     extra TEXT NOT NULL DEFAULT '{}'
   )`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_date ON transactions(date)`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_cat  ON transactions(cat)`,
  `CREATE INDEX IF NOT EXISTS idx_transactions_fp   ON transactions(fp)`,
];

// Champs de la transaction qui ont leur propre colonne.
const COLUMNS = { d: "date", lbl: "label", sub: "sub", cat: "cat", amt: "amt", acc: "acc", mode: "mode", tags: "tags" };
const ROW_FIELDS = ["id", "pos", "date", "month", "label", "sub", "cat", "amt", "acc", "mode", "tags", "fp", "extra"];
// 13 paramètres par ligne : 50 lignes = 650 paramètres, sous la limite
// historique de 999 de SQLite.
const CHUNK = 50;

const toSql = v => (v === undefined ? null : v);

/**
 * Transaction → ligne SQL. `key` est l'id de ligne unique (voir rowKeys).
 * L'id d'origine est rangé dans extra.__id dès qu'il ne se déduit pas de
 * la clé (id numérique, absent ou en double).
 */
export function txToRow(t, pos, key) {
  const extra = {};
  for (const [k, v] of Object.entries(t || {})) {
    if (k === "id" || k in COLUMNS) continue;
    extra[k] = v;
  }
  if (!t || t.id === undefined || t.id === null) extra.__noId = true;
  else if (typeof t.id !== "string" || t.id !== key) extra.__id = t.id;

  const iso = toIsoDate(t?.d);
  return {
    id:    key,
    pos,
    date:  toSql(t?.d),
    month: iso ? txMonthKey(iso) : null,
    label: toSql(t?.lbl),
    sub:   toSql(t?.sub),
    cat:   toSql(t?.cat),
    amt:   toSql(t?.amt),
    acc:   toSql(t?.acc),
    mode:  toSql(t?.mode),
    tags:  t?.tags === undefined ? null : JSON.stringify(t.tags),
    fp:    txFingerprint(t || {}),
    extra: JSON.stringify(extra),
  };
}

/** Ligne SQL → transaction (inverse exact de txToRow). */
export function rowToTx(row) {
  let extra;
  try { extra = JSON.parse(row.extra || "{}") || {}; } catch { extra = {}; }
  const { __id, __noId, ...rest } = extra;
  const t = {};
  if (!__noId) t.id = __id !== undefined ? __id : row.id;
  for (const [field, col] of Object.entries(COLUMNS)) {
    const v = row[col];
    if (v === null || v === undefined) continue;
    if (field === "tags") {
      try { t.tags = JSON.parse(v); } catch { t.tags = v; }
    } else {
      t[field] = v;
    }
  }
  return Object.assign(t, rest);
}

/** Clés de ligne uniques, stables d'une écriture à l'autre, même si des ids se répètent. */
export function rowKeys(txs) {
  const seen = new Map();
  return txs.map((t, i) => {
    if (!t || t.id === undefined || t.id === null) return `__pos:${i}`;
    const base = String(t.id);
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return n === 0 ? base : `${base}#${n}`;
  });
}

export function createTxTable(database) {
  // Dernier état écrit avec succès : clé de ligne → ligne sérialisée.
  let persisted = new Map();
  // Les écritures passent l'une après l'autre, dans l'ordre des appels.
  let queue = Promise.resolve();

  async function ensureSchema() {
    for (const sql of TX_SCHEMA) await database.execute(sql);
  }

  async function getVersion() {
    const rows = await database.select("PRAGMA user_version");
    return Number(rows?.[0]?.user_version) || 0;
  }

  async function setVersion(v) {
    await database.execute(`PRAGMA user_version = ${Number(v) | 0}`);
  }

  async function count() {
    const [{ n }] = await database.select("SELECT count(*) AS n FROM transactions");
    return Number(n) || 0;
  }

  async function loadAll() {
    const rows = await database.select(`SELECT ${ROW_FIELDS.join(", ")} FROM transactions ORDER BY pos, id`);
    persisted = new Map(rows.map(r => [r.id, serialize(r)]));
    return rows.map(rowToTx);
  }

  function serialize(row) {
    return JSON.stringify(ROW_FIELDS.map(f => (row[f] === undefined ? null : row[f])));
  }

  async function writeDiff(txs) {
    const list = Array.isArray(txs) ? txs : [];
    const keys = rowKeys(list);
    const next = new Map();
    const changed = [];
    list.forEach((t, i) => {
      const row = txToRow(t, i, keys[i]);
      const s = serialize(row);
      next.set(row.id, s);
      if (persisted.get(row.id) !== s) changed.push(row);
    });
    const removed = [...persisted.keys()].filter(k => !next.has(k));

    for (let i = 0; i < removed.length; i += CHUNK) {
      const part = removed.slice(i, i + CHUNK);
      await database.execute(
        `DELETE FROM transactions WHERE id IN (${part.map(() => "?").join(", ")})`, part);
      part.forEach(k => persisted.delete(k));
    }

    const placeholders = `(${ROW_FIELDS.map(() => "?").join(", ")})`;
    const updates = ROW_FIELDS.filter(f => f !== "id").map(f => `${f} = excluded.${f}`).join(", ");
    for (let i = 0; i < changed.length; i += CHUNK) {
      const part = changed.slice(i, i + CHUNK);
      await database.execute(
        `INSERT INTO transactions (${ROW_FIELDS.join(", ")}) VALUES ${part.map(() => placeholders).join(", ")}
         ON CONFLICT(id) DO UPDATE SET ${updates}`,
        part.flatMap(r => ROW_FIELDS.map(f => r[f])));
      // N'enregistre comme « écrit » qu'après succès : un lot en échec sera
      // retenté à la prochaine écriture.
      part.forEach(r => persisted.set(r.id, serialize(r)));
    }
    return { written: changed.length, removed: removed.length };
  }

  /** Met la table en phase avec le tableau, après les écritures déjà en file. */
  function sync(txs) {
    const run = queue.then(() => writeDiff(txs));
    queue = run.catch(() => {});
    return run;
  }

  /** Attend la fin des écritures en cours (tests, fermeture). */
  function flush() { return queue; }

  return { ensureSchema, getVersion, setVersion, count, loadAll, sync, flush };
}
