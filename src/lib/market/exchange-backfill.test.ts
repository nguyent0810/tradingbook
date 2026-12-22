import { describe, expect, it } from "vitest";
import { planExchangeBackfill, type ListingRow } from "./exchange-backfill";

const LISTING: ListingRow[] = [
  { symbol: "FPT", exchange: "HSX", type: "STOCK" },
  { symbol: "ACV", exchange: "UPCOM", type: "STOCK" },
  { symbol: "CEO", exchange: "HNX", type: "STOCK" },
  { symbol: "BCR", exchange: "DELISTED", type: "STOCK" },
  { symbol: "CFPT2501", exchange: "HSX", type: "CW" },
  { symbol: "VNM", exchange: "HSX", type: "STOCK" },
  { symbol: "SHB", exchange: "HSX", type: "STOCK" },
];

describe("planExchangeBackfill", () => {
  it("fills only empty boards, mapping HSX to HOSE", () => {
    const plan = planExchangeBackfill(
      [
        { symbol: "FPT", exchange: null },
        { symbol: "ACV", exchange: "" },
        { symbol: "VNM", exchange: "HOSE" },
      ],
      LISTING
    );
    expect(plan.fill).toEqual({ HOSE: ["FPT"], HNX: [], UPCOM: ["ACV"] });
    expect(plan.alreadySet).toBe(1);
    expect(plan.mismatched).toEqual([]);
  });

  it("leaves HNX symbols empty unless asked", () => {
    const stored = [{ symbol: "CEO", exchange: null }];
    expect(planExchangeBackfill(stored, LISTING).skippedHnx).toEqual(["CEO"]);
    expect(planExchangeBackfill(stored, LISTING).fill.HNX).toEqual([]);
    expect(planExchangeBackfill(stored, LISTING, { includeHnx: true }).fill.HNX).toEqual(["CEO"]);
  });

  it("never guesses a board for delisted, missing or non-share symbols", () => {
    const plan = planExchangeBackfill(
      [
        { symbol: "BCR", exchange: null },
        { symbol: "ZZZ", exchange: null },
        { symbol: "CFPT2501", exchange: null },
      ],
      LISTING
    );
    expect(plan.noBoard).toEqual(["BCR", "ZZZ", "CFPT2501"]);
    expect(plan.fill).toEqual({ HOSE: [], HNX: [], UPCOM: [] });
  });

  it("reports a stored board that disagrees with the listing without changing it", () => {
    const plan = planExchangeBackfill([{ symbol: "SHB", exchange: "HNX" }], LISTING);
    expect(plan.mismatched).toEqual([{ symbol: "SHB", stored: "HNX", listed: "HOSE" }]);
    expect(plan.fill).toEqual({ HOSE: [], HNX: [], UPCOM: [] });
  });

  it("treats a padded stored board as set, and reports it verbatim when it disagrees", () => {
    const plan = planExchangeBackfill(
      [
        { symbol: "FPT", exchange: " HOSE " },
        { symbol: "SHB", exchange: " HNX " },
        { symbol: "ACV", exchange: " " },
      ],
      LISTING
    );
    expect(plan.alreadySet).toBe(3);
    expect(plan.mismatched).toEqual([
      { symbol: "SHB", stored: " HNX ", listed: "HOSE" },
      { symbol: "ACV", stored: " ", listed: "UPCOM" },
    ]);
    expect(plan.fill).toEqual({ HOSE: [], HNX: [], UPCOM: [] });
  });
});
