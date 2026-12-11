/* ─────────────────────────────────────────────────────────────────
   Détection des doublons à l'import

   Empreinte d'une transaction : date ISO + montant en centimes +
   libellé normalisé. Elle sert à ne pas réimporter un mouvement déjà
   présent quand on importe deux relevés qui se chevauchent, ou deux
   fois le même fichier.

   La comparaison se fait par COMPTAGE et non par simple appartenance :
   deux cafés identiques le même jour sont deux vraies dépenses. Si la
   base contient déjà une fois « CAFE 3,50 € le 01/03 » et que le fichier
   en contient deux, on n'écarte qu'une occurrence et on importe l'autre.
   ───────────────────────────────────────────────────────────────── */

import { toIsoDate } from "./dates";

/** Libellé comparable : minuscules, sans accents ni ponctuation, espaces réduits. */
export function normalizeLabel(lbl) {
  return String(lbl || "")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Empreinte « AAAA-MM-JJ|centimes|libellé normalisé ». */
export function txFingerprint(t) {
  const date  = toIsoDate(t?.d) || String(t?.d || "");
  const cents = Math.round((Number(t?.amt) || 0) * 100);
  return `${date}|${cents}|${normalizeLabel(t?.lbl)}`;
}

/**
 * Sépare les transactions entrantes entre nouvelles et doublons de celles
 * déjà présentes.
 * @param {Array} existing transactions déjà en base
 * @param {Array} incoming transactions à importer
 * @returns {{ fresh: Array, duplicates: Array }}
 */
export function splitDuplicates(existing, incoming) {
  const available = new Map();
  for (const t of existing || []) {
    const fp = txFingerprint(t);
    available.set(fp, (available.get(fp) || 0) + 1);
  }
  const fresh = [], duplicates = [];
  for (const t of incoming || []) {
    const fp = txFingerprint(t);
    const n = available.get(fp) || 0;
    if (n > 0) {
      available.set(fp, n - 1); // cette occurrence existante est « consommée »
      duplicates.push(t);
    } else {
      fresh.push(t);
    }
  }
  return { fresh, duplicates };
}
