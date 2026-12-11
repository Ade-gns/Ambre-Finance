import { runMigrations } from "./migrations";

const PREFIX = "ambre_";
const DB_PATH = "sqlite:ambre.db";
const cache = new Map();
let db = null;
const isTauri = typeof window !== "undefined" && "__TAURI__" in window;

export async function initDB() {
  if (!isTauri) {
    _warmCacheFromLocalStorage();
    _cleanSampleIfNeeded();
    _dedupeTransactionIds();
    _migrate();
    return;
  }

  const { default: Database } = await import("@tauri-apps/plugin-sql");
  db = await Database.load(DB_PATH);
  await db.execute(`CREATE TABLE IF NOT EXISTS store (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)`);

  const [{ n }] = await db.select(`SELECT count(*) as n FROM store`);
  if (n === 0) await _migrateFromLocalStorage(db);

  const rows = await db.select(`SELECT key, value FROM store`);
  for (const row of rows) {
    try { cache.set(row.key, JSON.parse(row.value)); }
    catch { cache.set(row.key, row.value); }
  }

  await _cleanSampleIfNeededAsync();
  _dedupeTransactionIds();
  _migrate();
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
  const txs = cache.get("transactions");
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
    cache.set("transactions", fixed);
    dbSet("transactions", fixed);
  }
}

export function dbGet(key, defaultValue) {
  return cache.has(key) ? cache.get(key) : defaultValue;
}

export function dbSet(key, value) {
  cache.set(key, value);
  _persist(key, value).catch(err => console.error("[ambre/db] persist failed:", key, err));
}

/* Retire le flag sampleMode sans jamais toucher aux transactions, dès qu'une
 * vraie écriture a lieu par-dessus les données d'exemple (ajout manuel, import,
 * édition, suppression, restauration de sauvegarde...). Sans ça, _cleanSampleIfNeeded(Async)
 * supprimerait toute la clé "transactions" — y compris les vraies données — au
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
  if (isTauri && db) {
    db.execute(`DELETE FROM store WHERE key = 'sampleMode'`)
      .catch(err => console.error("[ambre/db] clearSampleMode failed:", err));
  }
}

/* Supprime les données exemple en mode navigateur (synchrone). */
function _cleanSampleIfNeeded() {
  if (cache.get("sampleMode") !== "1") return;
  cache.delete("sampleMode");
  cache.delete("transactions");
  window.localStorage.removeItem(PREFIX + "sampleMode");
  window.localStorage.removeItem(PREFIX + "transactions");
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
  cache.delete("transactions");
  if (db) {
    await db.execute(`DELETE FROM store WHERE key IN ('sampleMode', 'transactions')`);
  }
  if (typeof window !== "undefined") {
    window.localStorage.removeItem("ambre.sampleMode");
    window.localStorage.removeItem(PREFIX + "transactions");
  }
}

async function _persist(key, value) {
  const s = JSON.stringify(value);
  if (!isTauri || !db) { window.localStorage.setItem(PREFIX + key, s); return; }
  await db.execute(
    `INSERT INTO store (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, s]
  );
}

async function _migrateFromLocalStorage(database) {
  const KEYS = ["transactions", "categories", "importHistory", "alerts",
    "stg.theme", "stg.lang", "stg.homeScreen", "stg.backupOn", "stg.backupFreq",
    "stg.montantFmt", "stg.dateFmt", "stg.premierJour", "stg.verrouiller",
    "stg.lancer", "stg.tz", "stg.channels", "stg.accent", "stg.taille",
    "stg.densite", "stg.reduire", "dash.chartPeriod"];
  for (const key of KEYS) {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (raw !== null)
      await database.execute(`INSERT OR IGNORE INTO store (key, value) VALUES (?, ?)`, [key, raw]);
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
