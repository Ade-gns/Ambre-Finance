import { describe, it, expect } from "vitest";
import {
  toIsoDate, parseTxDate, txMonthKey, txDay, monthKeyOf, parseMonthKey, shiftMonthKey,
  monthKeyLabel, monthKeyShort, fmtTxDate, fmtTxDayMonth, txDow, compareTxDate,
  txMonths, latestMonthKey,
} from "./dates";
import { computeMonthly, normalizeTransaction } from "./store";

describe("toIsoDate", () => {
  it("convertit jj/mm/aaaa et jj/mm/aa en AAAA-MM-JJ", () => {
    expect(toIsoDate("05/03/2026")).toBe("2026-03-05");
    expect(toIsoDate("05/03/26")).toBe("2026-03-05");
    expect(toIsoDate("5/3/2026")).toBe("2026-03-05");
  });

  it("laisse une date déjà ISO inchangée (idempotent) et ignore l'heure", () => {
    expect(toIsoDate("2026-03-05")).toBe("2026-03-05");
    expect(toIsoDate("2026-03-05T10:23:45")).toBe("2026-03-05");
    expect(toIsoDate(toIsoDate("31/12/2025"))).toBe("2025-12-31");
  });

  it("retourne null pour une date absente, incomplète ou impossible", () => {
    expect(toIsoDate("")).toBeNull();
    expect(toIsoDate(null)).toBeNull();
    expect(toIsoDate("05/03")).toBeNull();      // pas d'année : on ne devine pas
    expect(toIsoDate("31/02/2026")).toBeNull();  // 31 février
    expect(toIsoDate("2026-13-01")).toBeNull();
    expect(toIsoDate("n'importe quoi")).toBeNull();
  });
});

describe("lecture des dates (ISO et ancien format)", () => {
  it("parseTxDate lit l'ISO comme une date locale", () => {
    const d = parseTxDate("2026-01-31");
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 0, 31]);
  });

  it("txMonthKey donne AAAA-MM pour les deux formats", () => {
    expect(txMonthKey("2026-01-31")).toBe("2026-01");
    expect(txMonthKey("31/01/2026")).toBe("2026-01");
    expect(txMonthKey("")).toBeNull();
  });

  it("txDay, txDow", () => {
    expect(txDay("2026-03-09")).toBe(9);
    expect(txDow("2026-03-09")).toBe("Lun");
  });
});

describe("clés de mois", () => {
  it("monthKeyOf et shiftMonthKey traversent correctement l'année", () => {
    expect(monthKeyOf(new Date(2026, 0, 15))).toBe("2026-01");
    expect(shiftMonthKey("2026-01", -1)).toBe("2025-12");
    expect(shiftMonthKey("2025-12", 1)).toBe("2026-01");
    expect(shiftMonthKey("2026-05", -12)).toBe("2025-05");
  });

  it("parseMonthKey accepte encore l'ancien MM/AAAA", () => {
    expect(parseMonthKey("2026-03")).toEqual({ y: 2026, m: 3 });
    expect(parseMonthKey("03/2026")).toEqual({ y: 2026, m: 3 });
    expect(parseMonthKey("bof")).toBeNull();
  });

  it("libellés", () => {
    expect(monthKeyLabel("2026-01")).toBe("Janvier 2026");
    expect(monthKeyShort("2025-12")).toBe("Déc.");
  });
});

describe("affichage inchangé pour l'utilisateur", () => {
  it("fmtTxDate et fmtTxDayMonth restituent jj/mm/aaaa et jj/mm", () => {
    expect(fmtTxDate("2026-03-05")).toBe("05/03/2026");
    expect(fmtTxDayMonth("2026-03-05")).toBe("05/03");
  });

  it("une valeur illisible est affichée telle quelle plutôt que masquée", () => {
    expect(fmtTxDate("bientôt")).toBe("bientôt");
    expect(fmtTxDate(undefined)).toBe("");
  });
});

describe("tris chronologiques (régression 01/2026 avant 12/2025)", () => {
  const txs = [
    { d: "2026-01-10", amt: -10 },
    { d: "2025-12-20", amt: -20 },
    { d: "2025-11-05", amt: -30 },
    { d: "2026-02-01", amt: -40 },
  ];

  it("computeMonthly (graphiques Dashboard et Évolution) va du plus ancien au plus récent à travers l'année", () => {
    expect(computeMonthly(txs).map(m => m.key)).toEqual(["2025-11", "2025-12", "2026-01", "2026-02"]);
  });

  it("txMonths va du plus récent au plus ancien", () => {
    expect(txMonths(txs)).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
  });

  it("latestMonthKey (mois par défaut de Transactions) prend le vrai mois le plus récent", () => {
    // L'ancien code triait « jj/mm/aaaa » comme du texte : 31/12/2025 > 15/01/2026.
    expect(latestMonthKey([{ d: "2025-12-31" }, { d: "2026-01-15" }])).toBe("2026-01");
    expect(latestMonthKey([])).toBeNull();
  });

  it("compareTxDate trie chronologiquement, même avec d'anciennes dates non migrées", () => {
    const sorted = ["2026-01-15", "31/12/2025", "2025-06-01"].sort(compareTxDate);
    expect(sorted).toEqual(["2025-06-01", "31/12/2025", "2026-01-15"]);
  });
});

describe("normalizeTransaction stocke la date en ISO", () => {
  it("convertit la date issue des parseurs (jj/mm/aaaa)", () => {
    const t = normalizeTransaction({ d: "05/03/2026", lbl: "Café", amt: -3 });
    expect(t.d).toBe("2026-03-05");
    expect(t.dow).toBe("Jeu");
  });

  it("garde une date illisible telle quelle plutôt que de la perdre", () => {
    expect(normalizeTransaction({ d: "05/03", lbl: "x", amt: -1 }).d).toBe("05/03");
  });
});
