import { describe, it, expect } from "vitest";
import { defaultMonthLabel, monthLabelToKey, txInMonthLabel } from "./txHelpers";

describe("mois par défaut de l'écran Transactions", () => {
  it("prend le mois le plus récent, même à cheval sur deux années (régression)", () => {
    // Avant : tri texte sur « jj/mm/aaaa » → « 31/12/2025 » passait devant
    // « 15/01/2026 » et l'écran s'ouvrait sur décembre 2025.
    const txs = [{ d: "2025-12-31" }, { d: "2026-01-15" }, { d: "2025-11-02" }];
    expect(defaultMonthLabel(txs)).toBe("Janvier 2026");
  });

  it("retombe sur la valeur de repli sans transaction", () => {
    expect(defaultMonthLabel([], "")).toBe("");
  });
});

describe("filtre par mois affiché", () => {
  it("monthLabelToKey", () => {
    expect(monthLabelToKey("Mars 2026")).toBe("2026-03");
    expect(monthLabelToKey("Décembre 2025")).toBe("2025-12");
    expect(monthLabelToKey("")).toBeNull();
  });

  it("txInMonthLabel compare mois ET année", () => {
    expect(txInMonthLabel({ d: "2026-03-10" }, "Mars 2026")).toBe(true);
    expect(txInMonthLabel({ d: "2025-03-10" }, "Mars 2026")).toBe(false);
    expect(txInMonthLabel({ d: "2026-03-10" }, "")).toBe(true); // pas de filtre
  });
});
