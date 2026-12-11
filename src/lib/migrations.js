/* ─────────────────────────────────────────────────────────────────
   Migrations des données stockées

   Fonctions pures : elles prennent une valeur stockée et renvoient la
   valeur migrée, sans jamais rien supprimer. db.js les applique une fois
   au démarrage (version suivie par la clé « schemaVersion ») ; la
   restauration d'une sauvegarde les réapplique, car un vieux fichier
   .json peut dater d'avant la migration.
   ───────────────────────────────────────────────────────────────── */

import { toIsoDate, txDow } from "./dates";

/** Version courante du format des données (clé « schemaVersion »). */
export const SCHEMA_VERSION = 1;

/**
 * v1 — dates de transactions « jj/mm/aaaa » → « AAAA-MM-JJ ».
 * Idempotent : une date déjà ISO est laissée telle quelle. Une date
 * illisible n'est pas perdue : elle est conservée brute et comptée.
 * @returns {{ txs: Array, converted: number, unreadable: number }}
 */
export function migrateTransactionDates(txs) {
  if (!Array.isArray(txs)) return { txs, converted: 0, unreadable: 0 };
  let converted = 0, unreadable = 0;
  const out = txs.map(t => {
    if (!t || typeof t !== "object") return t;
    const iso = toIsoDate(t.d);
    if (!iso) { if (t.d) unreadable++; return t; }
    if (iso === t.d) return t;
    converted++;
    return { ...t, d: iso, dow: t.dow || txDow(iso) };
  });
  return { txs: out, converted, unreadable };
}

/**
 * v1 — les identifiants des alertes calculées embarquaient la clé de mois
 * « MM/AAAA » (budget_loi_05/2026_warn, income_05/2026). On les réécrit en
 * « AAAA-MM » pour que les alertes déjà vues (ou archivées) ne soient pas
 * recréées en double avec le nouveau format de clé.
 */
export function migrateAlertIds(alerts) {
  if (!Array.isArray(alerts)) return alerts;
  return alerts.map(a => {
    if (!a || typeof a.id !== "string") return a;
    const id = a.id.replace(/(^|_)(\d{2})\/(\d{4})(?=_|$)/g, "$1$3-$2");
    return id === a.id ? a : { ...a, id };
  });
}

/**
 * Applique toutes les migrations manquantes à un ensemble clé → valeur.
 * `get(key)` lit une valeur, `set(key, value)` en écrit une. Renvoie un
 * rapport (utile aux logs et aux tests).
 */
export function runMigrations(get, set) {
  const from = Number(get("schemaVersion")) || 0;
  const report = { from, to: SCHEMA_VERSION, converted: 0, unreadable: 0 };
  if (from >= SCHEMA_VERSION) return report;

  if (from < 1) {
    const txs = get("transactions");
    if (Array.isArray(txs)) {
      const r = migrateTransactionDates(txs);
      report.converted = r.converted;
      report.unreadable = r.unreadable;
      if (r.converted > 0) set("transactions", r.txs);
    }
    const alerts = get("alerts");
    if (Array.isArray(alerts)) {
      const migrated = migrateAlertIds(alerts);
      if (migrated.some((a, i) => a !== alerts[i])) set("alerts", migrated);
    }
  }

  set("schemaVersion", SCHEMA_VERSION);
  return report;
}
