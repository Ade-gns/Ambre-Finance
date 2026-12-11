/* ─────────────────────────────────────────────────────────────────
   Couche de stockage

   API synchrone pour les écrans (dbGet / dbSet) au-dessus d'un cache en
   mémoire, chargé une fois par initDB() puis persisté en arrière-plan :

   · mode Tauri   — SQLite via @tauri-apps/plugin-sql :
                    · table « transactions » (une ligne par transaction,
                      voir txTable.js) ;
                    · table clé/valeur « store » pour tout le reste
                      (catégories, règles, réglages…).
   · mode navigateur — localStorage (clés préfixées « ambre_ »), inchangé.

   Si SQLite est indisponible au démarrage, on retombe sur le mode
   navigateur plutôt que d'empêcher l'app de s'ouvrir.
   ───────────────────────────────────────────────────────────────── */

import { isTauri } from "@tauri-apps/api/core";
import { runMigrations } from "./migrations";
import { createTxTable, TX_TABLE_VERSION } from "./txTable";

const PREFIX = "ambre_";
const DB_PATH = "sqlite:ambre.db";
const TX_KEY = "transactions";
// Ancien blob JSON des transactions, conservé intact après sa copie dans la
// table (filet de sécurité : jamais relu par l'app, jamais supprimé).
const LEGACY_TX_BACKUP_KEY = "transactions.bak";

const cache = new Map();
let db = null;        // connexion SQLite (null en mode navigateur)
let txTable = null;   // table des transactions (null en mode navigateur)
let writes = Promise.resolve(); // écritures clé/valeur, dans l'ordre des appels

/**
 * Charge les données en mémoire et migre au besoin.
 * @param {{ database?: { execute: Function, select: Function } }} [options]
 *   `database` : connexion SQL à utiliser à la place du plugin Tauri (tests).
 */
export async function initDB(options = {}) {
  const useSql = !!options.database || _isTauri();
  if (useSql) {
    try {
      await _initSql(options.database);
    } catch (err) {
      console.error("[ambre/db] SQLite indisponible, repli sur le localStorage :", err);
      db = null; txTable = null; cache.clear();
    }
  }

  if (!db) {
    _warmCacheFromLocalStorage();
    _cleanSampleIfNeeded();
  } else {
    await _cleanSampleIfNeededAsync();
  }
  _dedupeTransactionIds();
  _migrate();
}

function _isTauri() {
  // `window.__TAURI__` n'existe qu'avec l'option withGlobalTauri (désactivée
  // ici) : l'ancien test renvoyait donc toujours false, et l'app tournait en
  // réalité sur le localStorage de la webview. isTauri() est le test officiel.
  try { return isTauri(); } catch { return false; }
}

async function _initSql(database) {
  if (database) {
    db = database;
  } else {
    const { default: Database } = await import("@tauri-apps/plugin-sql");
    db = await Database.load(DB_PATH);
  }
  await db.execute(`CREATE TABLE IF NOT EXISTS store (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)`);

  // Première ouverture de la base : on reprend tout ce que l'app avait
  // jusque-là dans le localStorage (c'est là qu'étaient réellement les données).
  const [{ n }] = await db.select(`SELECT count(*) AS n FROM store`);
  if (Number(n) === 0) await _copyLocalStorageToStore();

  const rows = await db.select(`SELECT key, value FROM store WHERE key <> ?`, [LEGACY_TX_BACKUP_KEY]);
  for (const row of rows) {
    try { cache.set(row.key, JSON.parse(row.value)); }
    catch { cache.set(row.key, row.value); }
  }

  txTable = createTxTable(db);
  await txTable.ensureSchema();
  const existing = await txTable.loadAll();

  if (await txTable.getVersion() < TX_TABLE_VERSION) {
    // Migration blob JSON → table. Idempotente : si elle est interrompue,
    // elle reprend au démarrage suivant (le blob n'est retiré qu'à la fin).
    const blob = cache.get(TX_KEY);
    if (Array.isArray(blob)) {
      await txTable.sync(blob);
      await db.execute(
        `INSERT INTO store (key, value) SELECT ?, value FROM store WHERE key = ?
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [LEGACY_TX_BACKUP_KEY, TX_KEY]);
      await db.execute(`DELETE FROM store WHERE key = ?`, [TX_KEY]);
      console.info(`[ambre/db] ${blob.length} transaction(s) copiées dans la table SQLite`);
    }
    await txTable.setVersion(TX_TABLE_VERSION);
    if (!Array.isArray(blob) && existing.length) cache.set(TX_KEY, existing);
  } else {
    cache.delete(TX_KEY);
    if (existing.length) cache.set(TX_KEY, existing);
  }
}

/* Met les données stockées au format courant (dates ISO…) : voir migrations.js. */
function _migrate() {
  const report = runMigrations(k => cache.get(k), (k, v) => dbSet(k, v));
  if (report.from < report.to && (report.converted || report.unreadable)) {
    console.info(`[ambre/db] migration v${report.from}→v${report.to} : ${report.converted} date(s) converties`
      + (report.unreadable ? `, ${report.unreadable} illisible(s) conservée(s) telles quelles` : ""));
  }
}

/* Répare les transactions dont l'id a collisionné (bug historique de
 * Date.now() + Math.random() perdant sa précision décimale) en réassignant
 * un id unique à toutes les occurrences sauf la première de chaque doublon. */
function _dedupeTransactionIds() {
  const txs = cache.get(TX_KEY);
  if (!Array.isArray(txs)) return;
  const seen = new Set();
  let bump = 0;
  let changed = false;
  const fixed = txs.map(t => {
    if (!t) return t;
    if (seen.has(t.id)) {
      changed = true;
      return { ...t, id: Date.now() + (++bump) };
    }
    seen.add(t.id);
    return t;
  });
  if (changed) {
    cache.set(TX_KEY, fixed);
    dbSet(TX_KEY, fixed);
  }
}

export function dbGet(key, defaultValue) {
  return cache.has(key) ? cache.get(key) : defaultValue;
}

export function dbSet(key, value) {
  cache.set(key, value);
  const fail = err => console.error("[ambre/db] persist failed:", key, err);
  if (!db) {
    // localStorage est synchrone : écrire tout de suite préserve l'ordre avec
    // les effacements directs (clearSampleMode, purge du mode exemple).
    try { window.localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch (err) { fail(err); }
    return;
  }
  if (key === TX_KEY && txTable) {
    txTable.sync(value).catch(fail);
    return;
  }
  // La file continue même après une erreur.
  writes = writes.then(() => _persist(key, value)).catch(fail);
}

/** Attend que toutes les écritures en cours soient terminées. */
export async function dbFlush() {
  await writes;
  if (txTable) await txTable.flush();
}

/* Retire le flag sampleMode sans jamais toucher aux transactions, dès qu'une
 * vraie écriture a lieu par-dessus les données d'exemple (ajout manuel, import,
 * édition, suppression, restauration de sauvegarde...). Sans ça, _cleanSampleIfNeeded(Async)
 * supprimerait toutes les transactions — y compris les vraies données — au
 * prochain démarrage, tant que l'utilisateur n'a pas explicitement quitté le
 * mode exemple. Voir useTransactions() dans store.js, seul point d'appel. */
export function clearSampleMode() {
  const legacy = typeof window !== "undefined" ? window.localStorage.getItem("ambre.sampleMode") : null;
  if (cache.get("sampleMode") !== "1" && legacy !== "1") return;
  cache.delete("sampleMode");
  if (typeof window !== "undefined") {
    window.localStorage.removeItem(PREFIX + "sampleMode");
    window.localStorage.removeItem("ambre.sampleMode");
  }
  if (db) {
    writes = writes
      .then(() => db.execute(`DELETE FROM store WHERE key = 'sampleMode'`))
      .catch(err => console.error("[ambre/db] clearSampleMode failed:", err));
  }
}

/* Supprime les données exemple en mode navigateur (synchrone). */
function _cleanSampleIfNeeded() {
  if (cache.get("sampleMode") !== "1") return;
  cache.delete("sampleMode");
  cache.delete(TX_KEY);
  window.localStorage.removeItem(PREFIX + "sampleMode");
  window.localStorage.removeItem(PREFIX + TX_KEY);
  // Compat : ancien flag sans préfixe
  window.localStorage.removeItem("ambre.sampleMode");
}

/* Supprime les données exemple en mode Tauri (asynchrone). */
async function _cleanSampleIfNeededAsync() {
  if (cache.get("sampleMode") !== "1") {
    // Compat : ancien flag localStorage sans préfixe
    const legacy = typeof window !== "undefined"
      ? window.localStorage.getItem("ambre.sampleMode") : null;
    if (legacy !== "1") return;
    window.localStorage.removeItem("ambre.sampleMode");
  }
  cache.delete("sampleMode");
  cache.delete(TX_KEY);
  await db.execute(`DELETE FROM store WHERE key IN ('sampleMode', ?)`, [TX_KEY]);
  await txTable.sync([]);
  if (typeof window !== "undefined") {
    window.localStorage.removeItem("ambre.sampleMode");
    window.localStorage.removeItem(PREFIX + TX_KEY);
  }
}

async function _persist(key, value) {
  const s = JSON.stringify(value);
  await db.execute(
    `INSERT INTO store (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, s]
  );
}

/* Copie toutes les clés « ambre_* » du localStorage dans la table store,
 * sans les effacer du localStorage. Les transactions y passent aussi sous
 * forme de blob : _initSql les déplace ensuite dans leur table. */
async function _copyLocalStorageToStore() {
  if (typeof window === "undefined" || !window.localStorage) return;
  const ls = window.localStorage;
  const keys = [];
  for (let i = 0; i < ls.length; i++) {
    const k = ls.key(i);
    if (k?.startsWith(PREFIX)) keys.push(k);
  }
  for (const lsKey of keys) {
    await db.execute(`INSERT OR IGNORE INTO store (key, value) VALUES (?, ?)`,
      [lsKey.slice(PREFIX.length), ls.getItem(lsKey)]);
  }
}

function _warmCacheFromLocalStorage() {
  for (let i = 0; i < window.localStorage.length; i++) {
    const lsKey = window.localStorage.key(i);
    if (lsKey?.startsWith(PREFIX)) {
      const key = lsKey.slice(PREFIX.length);
      try { cache.set(key, JSON.parse(window.localStorage.getItem(lsKey))); }
      catch { cache.set(key, window.localStorage.getItem(lsKey)); }
    }
  }
}
