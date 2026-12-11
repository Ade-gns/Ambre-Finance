import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/* Mock minimal de window.localStorage, suffisant pour exercer le chemin
 * "mode navigateur" de db.js (isTauri est calculé à l'import du module à
 * partir de `"__TAURI__" in window` — absent ici, donc toujours false). */
function makeLocalStorageMock() {
  const store = new Map();
  return {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
    key: i => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  };
}

/* Simule un redémarrage de l'app : un nouveau module db.js repart avec un
 * cache en mémoire vide et relit le localStorage (partagé, lui, entre les
 * "démarrages" puisqu'il vit sur le mock attaché à `window`). */
async function freshDb() {
  vi.resetModules();
  return await import("./db.js");
}

describe("db.js — sortie du mode exemple", () => {
  const originalWindow = globalThis.window;

  beforeEach(() => {
    globalThis.window = { localStorage: makeLocalStorageMock() };
  });

  afterEach(() => {
    globalThis.window = originalWindow;
  });

  it("purge les transactions d'exemple non modifiées au redémarrage (comportement voulu)", async () => {
    const db1 = await freshDb();
    await db1.initDB();
    db1.dbSet("sampleMode", "1");
    db1.dbSet("transactions", [{ id: 1, lbl: "Café" }]);

    const db2 = await freshDb();
    await db2.initDB();

    expect(db2.dbGet("sampleMode", null)).toBeNull();
    expect(db2.dbGet("transactions", [])).toEqual([]);
  });

  it("conserve les transactions si une vraie donnée a été ajoutée en mode exemple", async () => {
    const db1 = await freshDb();
    await db1.initDB();
    db1.dbSet("sampleMode", "1");
    db1.dbSet("transactions", [{ id: 1, lbl: "Café (exemple)" }]);

    // L'utilisateur ajoute une vraie transaction par-dessus l'exemple, puis
    // sort du mode exemple — c'est ce que fait désormais le setter retourné
    // par useTransactions() dans store.js à chaque écriture réelle.
    db1.dbSet("transactions", [
      { id: 1, lbl: "Café (exemple)" },
      { id: 2, lbl: "Vraie transaction" },
    ]);
    db1.clearSampleMode();

    // Redémarrage simulé
    const db2 = await freshDb();
    await db2.initDB();

    const txs = db2.dbGet("transactions", []);
    expect(db2.dbGet("sampleMode", null)).toBeNull();
    expect(txs).toHaveLength(2);
    expect(txs.some(t => t.lbl === "Vraie transaction")).toBe(true);
    expect(txs.some(t => t.lbl === "Café (exemple)")).toBe(true);
  });

  it("clearSampleMode() ne fait rien si le mode exemple n'est pas actif", async () => {
    const db1 = await freshDb();
    await db1.initDB();
    db1.dbSet("transactions", [{ id: 1, lbl: "Réel" }]);

    expect(() => db1.clearSampleMode()).not.toThrow();
    expect(db1.dbGet("transactions", [])).toHaveLength(1);
  });
});

describe("db.js — migration des dates au démarrage", () => {
  const originalWindow = globalThis.window;
  beforeEach(() => { globalThis.window = { localStorage: makeLocalStorageMock() }; });
  afterEach(() => { globalThis.window = originalWindow; });

  it("convertit les dates jj/mm/aaaa d'une base existante en ISO, sans rien perdre", async () => {
    const legacy = [
      { id: "a", d: "31/12/2025", lbl: "Loyer", amt: -800, cat: "loy" },
      { id: "b", d: "15/01/2026", lbl: "Salaire", amt: 2000, cat: "inc" },
    ];
    window.localStorage.setItem("ambre_transactions", JSON.stringify(legacy));
    window.localStorage.setItem("ambre_alerts", JSON.stringify([{ id: "income_01/2026" }]));

    const db1 = await freshDb();
    await db1.initDB();
    const txs = db1.dbGet("transactions", []);
    expect(txs.map(t => t.d)).toEqual(["2025-12-31", "2026-01-15"]);
    expect(txs[0]).toMatchObject({ id: "a", lbl: "Loyer", amt: -800, cat: "loy" });
    expect(db1.dbGet("alerts", [])[0].id).toBe("income_2026-01");

    // Persisté : un second démarrage relit le format migré
    const db2 = await freshDb();
    await db2.initDB();
    expect(db2.dbGet("transactions", []).map(t => t.d)).toEqual(["2025-12-31", "2026-01-15"]);
    expect(db2.dbGet("schemaVersion", 0)).toBe(1);
  });
});

/* ─── Mode SQLite (Tauri) — exercé avec node:sqlite ───────────── */
import { hasNodeSqlite, openTestDatabase } from "./__fixtures__/nodeSqlite";

const LEGACY_TXS = [
  { id: 1, d: "31/12/2025", dow: "Mer", lbl: "Loyer", sub: "", cat: "loy", amt: -800, acc: "Principal", mode: "Virement", tags: [] },
  { id: "1718-0", d: "15/01/2026", lbl: "Salaire", cat: "inc", amt: 2560.5, acc: "Principal", mode: "Virement", tags: ["fixe"], conf: 100 },
];

describe.skipIf(!hasNodeSqlite)("db.js — table SQLite transactions", () => {
  const originalWindow = globalThis.window;
  beforeEach(() => { globalThis.window = { localStorage: makeLocalStorageMock() }; });
  afterEach(() => { globalThis.window = originalWindow; });

  async function storeKeys(sql) {
    return (await sql.select(`SELECT key FROM store ORDER BY key`)).map(r => r.key);
  }

  it("migre l'ancien blob JSON de la table store vers la table, sans rien perdre", async () => {
    const sql = openTestDatabase();
    await sql.execute(`CREATE TABLE store (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL)`);
    await sql.execute(`INSERT INTO store VALUES ('transactions', ?), ('categories', '[]')`, [JSON.stringify(LEGACY_TXS)]);

    const db1 = await freshDb();
    await db1.initDB({ database: sql });
    await db1.dbFlush();

    const txs = db1.dbGet("transactions", []);
    expect(txs.map(t => t.d)).toEqual(["2025-12-31", "2026-01-15"]);           // dates migrées
    expect(txs[1]).toMatchObject({ id: "1718-0", amt: 2560.5, tags: ["fixe"], conf: 100 });

    const rows = await sql.select(`SELECT id, date, month, cat FROM transactions ORDER BY pos`);
    expect(rows).toEqual([
      { id: "1", date: "2025-12-31", month: "2025-12", cat: "loy" },
      { id: "1718-0", date: "2026-01-15", month: "2026-01", cat: "inc" },
    ]);
    // Le blob n'est plus la source, mais il est conservé intact en sauvegarde.
    expect(await storeKeys(sql)).toEqual(["categories", "schemaVersion", "transactions.bak"]);
    const [{ value }] = await sql.select(`SELECT value FROM store WHERE key = 'transactions.bak'`);
    expect(JSON.parse(value)).toEqual(LEGACY_TXS);
    expect((await sql.select("PRAGMA user_version"))[0].user_version).toBe(1);

    // Redémarrage : relu depuis la table, à l'identique (id numérique compris).
    const db2 = await freshDb();
    await db2.initDB({ database: sql });
    expect(db2.dbGet("transactions", [])).toEqual(txs);
    expect(db2.dbGet("transactions", [])[0].id).toBe(1);
  });

  it("reprend les données du localStorage à la première ouverture de la base", async () => {
    window.localStorage.setItem("ambre_transactions", JSON.stringify(LEGACY_TXS));
    window.localStorage.setItem("ambre_autoRules", JSON.stringify([{ id: 1, pattern: "loyer", catId: "loy" }]));
    window.localStorage.setItem("ambre_stg.firstName", JSON.stringify("Ade"));
    window.localStorage.setItem("autre_app", "ne pas copier");

    const sql = openTestDatabase();
    const db1 = await freshDb();
    await db1.initDB({ database: sql });
    await db1.dbFlush();

    expect(db1.dbGet("transactions", [])).toHaveLength(2);
    expect(db1.dbGet("autoRules", [])).toHaveLength(1);
    expect(db1.dbGet("stg.firstName", "")).toBe("Ade");
    expect(await storeKeys(sql)).not.toContain("autre_app");
    const [{ n }] = await sql.select(`SELECT count(*) AS n FROM transactions`);
    expect(n).toBe(2);
    // Le localStorage n'est jamais vidé (filet de sécurité).
    expect(window.localStorage.getItem("ambre_transactions")).not.toBeNull();
  });

  it("persiste ajouts, modifications et suppressions dans la table", async () => {
    const sql = openTestDatabase();
    const db1 = await freshDb();
    await db1.initDB({ database: sql });

    db1.dbSet("transactions", [{ id: "a", d: "2026-03-01", lbl: "A", amt: -1 }, { id: "b", d: "2026-03-02", lbl: "B", amt: -2 }]);
    db1.dbSet("transactions", [{ id: "b", d: "2026-03-02", lbl: "B", amt: -2, cat: "loi" }]);
    await db1.dbFlush();

    expect(await sql.select(`SELECT id, cat FROM transactions`)).toEqual([{ id: "b", cat: "loi" }]);
    expect(await storeKeys(sql)).not.toContain("transactions");
  });

  it("purge la table quand on quitte des données d'exemple non modifiées", async () => {
    const sql = openTestDatabase();
    const db1 = await freshDb();
    await db1.initDB({ database: sql });
    db1.dbSet("sampleMode", "1");
    db1.dbSet("transactions", [{ id: 1, d: "2026-05-01", lbl: "Exemple", amt: -5 }]);
    await db1.dbFlush();

    const db2 = await freshDb();
    await db2.initDB({ database: sql });
    await db2.dbFlush();
    expect(db2.dbGet("transactions", [])).toEqual([]);
    expect(await sql.select(`SELECT id FROM transactions`)).toEqual([]);
  });

  it("retombe sur le localStorage si SQLite est indisponible", async () => {
    window.localStorage.setItem("ambre_transactions", JSON.stringify([{ id: 1, d: "2026-01-01", lbl: "X", amt: -1 }]));
    const broken = { execute: async () => { throw new Error("permission refusée"); }, select: async () => [] };
    const errors = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => errors.push(a));

    const db1 = await freshDb();
    await db1.initDB({ database: broken });
    spy.mockRestore();

    expect(db1.dbGet("transactions", [])).toHaveLength(1);
    expect(errors.length).toBeGreaterThan(0);
  });
});
