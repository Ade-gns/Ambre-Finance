import { describe, it, expect } from "vitest";
import { normalizeLabel, txFingerprint, splitDuplicates } from "./dedupe";
import { normalizeTransaction } from "./store";

describe("normalizeLabel", () => {
  it("ignore casse, accents, ponctuation et espaces multiples", () => {
    expect(normalizeLabel("  CB  Boulangerie-Pâtisserie.  ")).toBe("cb boulangerie patisserie");
    expect(normalizeLabel("cb boulangerie patisserie")).toBe("cb boulangerie patisserie");
    expect(normalizeLabel(undefined)).toBe("");
  });
});

describe("txFingerprint", () => {
  it("est identique quel que soit le format de date (parseur ou base)", () => {
    const fromParser = { d: "05/03/2026", amt: -8.7, lbl: "BOULANGERIE PICHON" };
    const stored     = { d: "2026-03-05", amt: -8.70, lbl: "Boulangerie  Pichon", id: "x", cat: "alim" };
    expect(txFingerprint(fromParser)).toBe(txFingerprint(stored));
    expect(txFingerprint(stored)).toBe("2026-03-05|-870|boulangerie pichon");
  });

  it("n'est pas sensible aux erreurs d'arrondi des flottants", () => {
    expect(txFingerprint({ d: "2026-03-05", amt: 0.1 + 0.2, lbl: "x" }))
      .toBe(txFingerprint({ d: "2026-03-05", amt: 0.3, lbl: "x" }));
  });

  it("distingue date, montant, signe et libellé", () => {
    const base = { d: "2026-03-05", amt: -10, lbl: "Café" };
    const fp = txFingerprint(base);
    expect(txFingerprint({ ...base, d: "2026-03-06" })).not.toBe(fp);
    expect(txFingerprint({ ...base, amt: -10.01 })).not.toBe(fp);
    expect(txFingerprint({ ...base, amt: 10 })).not.toBe(fp);
    expect(txFingerprint({ ...base, lbl: "Thé" })).not.toBe(fp);
  });
});

describe("splitDuplicates", () => {
  const existing = [
    { id: 1, d: "2026-03-01", amt: -3.5, lbl: "CAFE DU COIN" },
    { id: 2, d: "2026-03-02", amt: -50, lbl: "CARREFOUR" },
  ];

  it("écarte un relevé réimporté à l'identique", () => {
    const again = existing.map(({ d, amt, lbl }) => ({ d, amt, lbl }));
    const { fresh, duplicates } = splitDuplicates(existing, again);
    expect(fresh).toHaveLength(0);
    expect(duplicates).toHaveLength(2);
  });

  it("n'ajoute que les mouvements manquants d'un relevé qui chevauche", () => {
    const overlap = [
      { d: "02/03/2026", amt: -50, lbl: "Carrefour" },     // déjà là (autre casse, date jj/mm/aaaa)
      { d: "03/03/2026", amt: -12, lbl: "Pharmacie" },     // nouveau
    ];
    const { fresh, duplicates } = splitDuplicates(existing, overlap);
    expect(fresh.map(t => t.lbl)).toEqual(["Pharmacie"]);
    expect(duplicates.map(t => t.lbl)).toEqual(["Carrefour"]);
  });

  it("garde deux achats identiques le même jour (comptage, pas simple présence)", () => {
    const twoCoffees = [
      { d: "2026-03-01", amt: -3.5, lbl: "CAFE DU COIN" },
      { d: "2026-03-01", amt: -3.5, lbl: "CAFE DU COIN" },
    ];
    // Un seul existe déjà → on en écarte un, on importe l'autre.
    const { fresh, duplicates } = splitDuplicates(existing, twoCoffees);
    expect(fresh).toHaveLength(1);
    expect(duplicates).toHaveLength(1);
    // Base vide → les deux sont importés.
    expect(splitDuplicates([], twoCoffees).fresh).toHaveLength(2);
  });

  it("fonctionne après normalisation (chemin réel de l'import)", () => {
    const incoming = [{ d: "01/03/2026", amt: -3.5, lbl: "Café du coin" }].map(t => normalizeTransaction(t));
    expect(splitDuplicates(existing, incoming).duplicates).toHaveLength(1);
  });
});
