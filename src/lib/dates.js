/* ─────────────────────────────────────────────────────────────────
   Dates des transactions

   Format de stockage : ISO « AAAA-MM-JJ » pour les dates, « AAAA-MM »
   pour les clés de mois. Ces deux formats se trient correctement en
   comparaison de chaînes, ce qui n'était pas le cas de « jj/mm/aaaa » et
   « MM/AAAA » (01/2026 passait avant 12/2025).

   Les parseurs d'import continuent de produire « jj/mm/aaaa » : la
   conversion se fait à l'entrée du stockage (normalizeTransaction). Les
   fonctions de lecture ci-dessous acceptent encore l'ancien format, pour
   les données pas encore migrées et les vieilles sauvegardes.

   Module sans dépendance : db.js l'utilise pour la migration, store.js
   le réexporte pour les écrans.
   ───────────────────────────────────────────────────────────────── */

export const MONTHS_FR   = ["","Janv.","Févr.","Mars","Avril","Mai","Juin","Juil.","Août","Sept.","Oct.","Nov.","Déc."];
export const MONTHS_FULL = ["","Janvier","Février","Mars","Avril","Mai","Juin","Juillet","Août","Septembre","Octobre","Novembre","Décembre"];
const DOW_FR = ["Dim","Lun","Mar","Mer","Jeu","Ven","Sam"];

const pad2 = n => String(n).padStart(2, "0");

const ISO_RE    = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T\s])/;
const LEGACY_RE = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/;

/* Vérifie qu'un triplet forme une date réelle (rejette le 31/02). */
function validYmd(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

/* Décompose une date stockée (ISO ou ancien « jj/mm/aa[aa] ») en
 * { y, m, d } numériques, ou null si elle n'est pas complète et valide. */
function splitDate(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  let y, m, d;
  let match = s.match(ISO_RE);
  if (match) {
    [y, m, d] = [+match[1], +match[2], +match[3]];
  } else if ((match = s.match(LEGACY_RE))) {
    d = +match[1]; m = +match[2];
    y = match[3].length === 2 ? 2000 + +match[3] : +match[3];
  } else {
    return null;
  }
  return validYmd(y, m, d) ? { y, m, d } : null;
}

/**
 * Convertit une date de transaction en « AAAA-MM-JJ ».
 * Accepte l'ISO (éventuellement suivi d'une heure), « jj/mm/aaaa » et
 * « jj/mm/aa ». Retourne null si la date est absente, incomplète (sans
 * année) ou invalide : l'appelant décide alors de garder la valeur brute.
 */
export function toIsoDate(raw) {
  const p = splitDate(raw);
  return p ? `${p.y}-${pad2(p.m)}-${pad2(p.d)}` : null;
}

/** Date locale (minuit) d'une transaction, ou null. */
export function parseTxDate(raw) {
  const p = splitDate(raw);
  if (p) return new Date(p.y, p.m - 1, p.d);
  // Ancien cas toléré : « jj/mm » sans année → année courante.
  const m = typeof raw === "string" && raw.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m && validYmd(new Date().getFullYear(), +m[2], +m[1])) {
    return new Date(new Date().getFullYear(), +m[2] - 1, +m[1]);
  }
  return null;
}

/** Clé de mois « AAAA-MM » d'une transaction, ou null. */
export function txMonthKey(raw) {
  const iso = toIsoDate(raw);
  return iso ? iso.slice(0, 7) : null;
}

/** Jour du mois (1-31) d'une transaction, ou null. */
export function txDay(raw) {
  const p = splitDate(raw);
  return p ? p.d : null;
}

/** Clé de mois « AAAA-MM » d'un objet Date (par défaut : aujourd'hui). */
export function monthKeyOf(date = new Date()) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

/** Décompose une clé de mois en { y, m } — accepte aussi l'ancien « MM/AAAA ». */
export function parseMonthKey(key) {
  if (typeof key !== "string") return null;
  let m = key.match(/^(\d{4})-(\d{2})$/);
  if (m) return { y: +m[1], m: +m[2] };
  m = key.match(/^(\d{1,2})\/(\d{4})$/);
  if (m) return { y: +m[2], m: +m[1] };
  return null;
}

/** Décale une clé de mois de `delta` mois (négatif = vers le passé). */
export function shiftMonthKey(key, delta) {
  const p = parseMonthKey(key);
  if (!p) return null;
  return monthKeyOf(new Date(p.y, p.m - 1 + delta, 1));
}

/** « Mars 2026 » */
export function monthKeyLabel(key) {
  if (!key) return "—";
  const p = parseMonthKey(key);
  return p && MONTHS_FULL[p.m] ? `${MONTHS_FULL[p.m]} ${p.y}` : key;
}

/** « Mars » (abrégé) */
export function monthKeyShort(key) {
  if (!key) return "—";
  const p = parseMonthKey(key);
  return (p && MONTHS_FR[p.m]) || key;
}

/** Affichage « jj/mm/aaaa » — la valeur brute si la date n'est pas reconnue. */
export function fmtTxDate(raw) {
  const p = splitDate(raw);
  return p ? `${pad2(p.d)}/${pad2(p.m)}/${p.y}` : (raw || "");
}

/** Affichage court « jj/mm ». */
export function fmtTxDayMonth(raw) {
  const p = splitDate(raw);
  return p ? `${pad2(p.d)}/${pad2(p.m)}` : (typeof raw === "string" ? raw.slice(0, 5) : "");
}

/** Jour de la semaine abrégé (« Lun »). */
export function txDow(raw) {
  const date = parseTxDate(raw);
  return date ? DOW_FR[date.getDay()] : "";
}

/** Comparateur chronologique (plus ancien d'abord) ; dates illisibles en tête. */
export function compareTxDate(a, b) {
  return (toIsoDate(a) || "").localeCompare(toIsoDate(b) || "");
}

/** Clés de mois distinctes des transactions, la plus récente en premier. */
export function txMonths(transactions) {
  const keys = new Set((transactions || []).map(t => txMonthKey(t?.d)).filter(Boolean));
  return [...keys].sort((a, b) => b.localeCompare(a));
}

/** Clé du mois le plus récent présent dans les transactions, ou null. */
export function latestMonthKey(transactions) {
  return txMonths(transactions)[0] || null;
}
