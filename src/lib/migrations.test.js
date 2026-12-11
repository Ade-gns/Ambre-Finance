import { describe, it, expect } from "vitest";
import { migrateTransactionDates, migrateAlertIds, runMigrations, SCHEMA_VERSION } from "./migrations";

describe("migrateTransactionDates", () => {
  const legacy = [
    { id: 1, d: "31/12/2025", lbl: "Loyer", amt: -800, cat: "loy", tags: ["fixe"], conf: 100 },
    { id: 2, d: "15/01/26",   lbl: "Café",  amt: -3.5 },
    { id: 3, d: "2026-02-01", lbl: "Déjà ISO", amt: -1 },
    { id: 4, d: "??",         lbl: "Illisible", amt: -2 },
  ];

  it("convertit les dates et ne perd aucune transaction ni aucun champ", () => {
    const { txs, converted, unreadable } = migrateTransactionDates(legacy);
    expect(txs).toHaveLength(legacy.length);
    expect(txs.map(t => t.d)).toEqual(["2025-12-31", "2026-01-15", "2026-02-01", "??"]);
    expect(converted).toBe(2);
    expect(unreadable).toBe(1);
    // Tous les autres champs sont conservés à l'identique
    expect(txs[0]).toMatchObject({ id: 1, lbl: "Loyer", amt: -800, cat: "loy", tags: ["fixe"], conf: 100 });
    expect(txs[3]).toBe(legacy[3]);
  });

  it("est idempotente", () => {
    const once = migrateTransactionDates(legacy).txs;
    const twice = migrateTransactionDates(once);
    expect(twice.txs).toEqual(once);
    expect(twice.converted).toBe(0);
  });

  it("ne modifie pas le tableau d'origine", () => {
    const copy = JSON.parse(JSON.stringify(legacy));
    migrateTransactionDates(legacy);
    expect(legacy).toEqual(copy);
  });

  it("tolère une valeur qui n'est pas un tableau", () => {
    expect(migrateTransactionDates(null).txs).toBeNull();
  });
});

describe("migrateAlertIds", () => {
  it("réécrit la clé de mois MM/AAAA embarquée dans l'id", () => {
    const out = migrateAlertIds([
      { id: "budget_loi_05/2026_warn", state: "read" },
      { id: "income_12/2025" },
      { id: "dup_1_2" },
      { id: 42 },
    ]);
    expect(out.map(a => a.id)).toEqual(["budget_loi_2026-05_warn", "income_2025-12", "dup_1_2", 42]);
    expect(out[0].state).toBe("read");
  });
});

describe("runMigrations", () => {
  function memStore(init) {
    const m = new Map(Object.entries(init));
    return { m, get: k => m.get(k), set: (k, v) => m.set(k, v) };
  }

  it("migre une base v0 et enregistre la version", () => {
    const s = memStore({
      transactions: [{ id: 1, d: "01/01/2026", amt: -5 }],
      alerts: [{ id: "income_01/2026" }],
    });
    const report = runMigrations(s.get, s.set);
    expect(report).toMatchObject({ from: 0, to: SCHEMA_VERSION, converted: 1 });
    expect(s.m.get("transactions")[0].d).toBe("2026-01-01");
    expect(s.m.get("alerts")[0].id).toBe("income_2026-01");
    expect(s.m.get("schemaVersion")).toBe(SCHEMA_VERSION);
  });

  it("ne refait rien quand la base est déjà à jour", () => {
    const txs = [{ id: 1, d: "01/01/2026" }];
    const s = memStore({ schemaVersion: SCHEMA_VERSION, transactions: txs });
    runMigrations(s.get, s.set);
    expect(s.m.get("transactions")).toBe(txs);
  });

  it("fonctionne sur une base vide (première installation)", () => {
    const s = memStore({});
    runMigrations(s.get, s.set);
    expect(s.m.get("schemaVersion")).toBe(SCHEMA_VERSION);
    expect(s.m.has("transactions")).toBe(false);
  });
});
