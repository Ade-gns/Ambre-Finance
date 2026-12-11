import { describe, it, expect } from "vitest";
import { createTxTable, txToRow, rowToTx, rowKeys } from "./txTable";
import { hasNodeSqlite, openTestDatabase } from "./__fixtures__/nodeSqlite";

const SAMPLE = [
  { id: "1718000000000-0", d: "2026-03-05", dow: "Jeu", lbl: "Boulangerie", sub: "CB", cat: "alim",
    amt: -8.7, acc: "Principal", mode: "CB", tags: ["pain"], conf: "high" },
  { id: 42, d: "2026-02-28", lbl: "Salaire", cat: "inc", amt: 2560, acc: "Principal", mode: "Virement", tags: [] },
  { id: "x", d: "bientôt", lbl: "Date illisible gardée", amt: -1 },       // champs manquants
  { id: 42, d: "2026-01-01", lbl: "Id en double", amt: 0.1 + 0.2 },      // id dupliqué, flottant
  { d: "2026-01-02", lbl: "Sans id", amt: -3 },
];

describe("txToRow / rowToTx (sans base)", () => {
  it("aller-retour exact, champs inconnus et type de l'id compris", () => {
    const keys = rowKeys(SAMPLE);
    SAMPLE.forEach((t, i) => {
      expect(rowToTx(txToRow(t, i, keys[i]))).toEqual(t);
    });
  });

  it("remplit les colonnes indexées", () => {
    const row = txToRow(SAMPLE[0], 0, "k");
    expect(row).toMatchObject({ date: "2026-03-05", month: "2026-03", cat: "alim", fp: "2026-03-05|-870|boulangerie" });
  });

  it("rowKeys rend les ids en double uniques et stables", () => {
    expect(rowKeys(SAMPLE)).toEqual(["1718000000000-0", "42", "x", "42#1", "__pos:4"]);
  });
});

describe.skipIf(!hasNodeSqlite)("table SQLite transactions", () => {
  it("crée la table et les index date / catégorie / empreinte", async () => {
    const db = openTestDatabase();
    await createTxTable(db).ensureSchema();
    const idx = await db.select(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'transactions'`);
    expect(idx.map(r => r.name)).toEqual(expect.arrayContaining([
      "idx_transactions_date", "idx_transactions_cat", "idx_transactions_fp",
    ]));
  });

  it("relit à l'identique ce qui a été écrit, dans le même ordre", async () => {
    const db = openTestDatabase();
    const t1 = createTxTable(db);
    await t1.ensureSchema();
    await t1.sync(SAMPLE);

    const t2 = createTxTable(db); // « redémarrage »
    expect(await t2.loadAll()).toEqual(SAMPLE);
    expect(await t2.count()).toBe(SAMPLE.length);
  });

  it("n'écrit que la différence", async () => {
    const db = openTestDatabase();
    const table = createTxTable(db);
    await table.ensureSchema();
    const base = SAMPLE.slice(0, 3);
    expect(await table.sync(base)).toEqual({ written: 3, removed: 0 });

    // Rien n'a changé
    expect(await table.sync(base)).toEqual({ written: 0, removed: 0 });

    // Une catégorie modifiée
    const edited = base.map((t, i) => (i === 1 ? { ...t, cat: "epa" } : t));
    expect(await table.sync(edited)).toEqual({ written: 1, removed: 0 });

    // Une suppression
    expect(await table.sync(edited.slice(0, 2))).toEqual({ written: 0, removed: 1 });
    expect(await createTxTable(db).loadAll()).toEqual(edited.slice(0, 2));
  });

  it("gère des volumes au-delà d'un lot (import de plusieurs milliers de lignes)", async () => {
    const db = openTestDatabase();
    const table = createTxTable(db);
    await table.ensureSchema();
    const many = Array.from({ length: 1234 }, (_, i) => ({
      id: `id-${i}`, d: `2025-${String((i % 12) + 1).padStart(2, "0")}-15`, lbl: `Tx ${i}`, amt: -(i + 1) / 100, cat: "aut",
    }));
    await table.sync(many);
    expect(await createTxTable(db).loadAll()).toEqual(many);
    const [{ n }] = await db.select(`SELECT count(*) AS n FROM transactions WHERE month = '2025-03'`);
    expect(n).toBe(103);
  });

  it("enchaîne les écritures dans l'ordre des appels", async () => {
    const db = openTestDatabase();
    const table = createTxTable(db);
    await table.ensureSchema();
    table.sync(SAMPLE.slice(0, 1));
    table.sync(SAMPLE.slice(0, 2));
    table.sync([]);
    table.sync(SAMPLE.slice(1, 2));
    await table.flush();
    expect(await createTxTable(db).loadAll()).toEqual(SAMPLE.slice(1, 2));
  });

  it("suit la version du schéma via PRAGMA user_version", async () => {
    const db = openTestDatabase();
    const table = createTxTable(db);
    expect(await table.getVersion()).toBe(0);
    await table.setVersion(1);
    expect(await table.getVersion()).toBe(1);
  });
});
