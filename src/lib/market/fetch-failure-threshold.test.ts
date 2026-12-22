import { describe, expect, it } from "vitest";
import {
  evaluateFetchFailures,
  missingSymbolsAllowance,
  sumManifestTotals,
  totalsFromManifest,
} from "./fetch-failure-threshold";

describe("evaluateFetchFailures", () => {
  it("BCR, Dec 2026: one symbol with no data as the only stale target passes", () => {
    expect(evaluateFetchFailures({ targets: 1, errored: 0, empty: 1 }).ok).toBe(true);
    expect(evaluateFetchFailures({ targets: 281, errored: 0, empty: 1 }).ok).toBe(true);
  });

  it("a dead feed with three stale targets fails: errors have no minimum allowance", () => {
    const r = evaluateFetchFailures({ targets: 3, errored: 3, empty: 0 });
    expect(r.ok).toBe(false);
    expect(r.erroredAllowed).toBe(0);
    expect(evaluateFetchFailures({ targets: 3, errored: 1, empty: 0 }).ok).toBe(false);
    expect(evaluateFetchFailures({ targets: 2, errored: 2, empty: 0 }).ok).toBe(false);
  });

  it("a mostly failed batch fails even when the count is small next to the universe", () => {
    // Old rule: universe 420 allowed 21, so 20 of 21 failing passed.
    expect(evaluateFetchFailures({ targets: 21, errored: 20, empty: 0 }).ok).toBe(false);
    expect(evaluateFetchFailures({ targets: 21, errored: 0, empty: 20 }).ok).toBe(false);
  });

  it("errored symbols are a share of the symbols to fetch", () => {
    expect(evaluateFetchFailures({ targets: 281, errored: 14, empty: 0 }).ok).toBe(true);
    expect(evaluateFetchFailures({ targets: 281, errored: 15, empty: 0 }).ok).toBe(false);
  });

  it("empty symbols have a small absolute allowance whatever the list size", () => {
    expect(evaluateFetchFailures({ targets: 281, errored: 0, empty: 3 }).ok).toBe(true);
    expect(evaluateFetchFailures({ targets: 281, errored: 0, empty: 4 }).ok).toBe(false);
    expect(evaluateFetchFailures({ targets: 3, errored: 0, empty: 3 }).ok).toBe(true);
  });

  it("two shards of three symbols that all errored fail once summed", () => {
    const sum = sumManifestTotals([
      { targets: 3, errored: 3, empty: 0 },
      { targets: 3, errored: 3, empty: 0 },
    ]);
    expect(sum).toEqual({ targets: 6, errored: 6, empty: 0 });
    expect(evaluateFetchFailures(sum).ok).toBe(false);
  });

  it("empties spread over shards are judged on their sum", () => {
    const sum = sumManifestTotals([
      { targets: 100, errored: 0, empty: 2 },
      { targets: 100, errored: 0, empty: 2 },
    ]);
    expect(evaluateFetchFailures(sum).ok).toBe(false);
  });

  it("nothing to fetch and nothing lost pass", () => {
    expect(evaluateFetchFailures({ targets: 0, errored: 0, empty: 0 }).ok).toBe(true);
    expect(evaluateFetchFailures({ targets: 281, errored: 0, empty: 0 }).message).toContain("all 281");
  });
});

describe("missingSymbolsAllowance", () => {
  it("is what an accepted full-universe run can leave missing", () => {
    expect(missingSymbolsAllowance(281)).toBe(3 + 14);
    expect(missingSymbolsAllowance(0)).toBe(3);
  });
});

describe("totalsFromManifest", () => {
  it("reads the fetcher's totals and rejects anything else", () => {
    expect(
      totalsFromManifest({ totals: { symbolsRequested: 281, symbolsErrored: 2, symbolsEmpty: 1, totalBars: 9 } })
    ).toEqual({ targets: 281, errored: 2, empty: 1 });
    expect(totalsFromManifest({ totals: { symbolsRequested: 281 } })).toBeNull();
    expect(totalsFromManifest({ totals: { symbolsRequested: -1, symbolsErrored: 0, symbolsEmpty: 0 } })).toBeNull();
    expect(totalsFromManifest(null)).toBeNull();
    expect(totalsFromManifest([])).toBeNull();
  });
});
