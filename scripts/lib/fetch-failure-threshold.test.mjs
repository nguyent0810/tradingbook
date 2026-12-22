import { describe, expect, it } from "vitest";
import { evaluateFetchFailures } from "./fetch-failure-threshold.mjs";

describe("evaluateFetchFailures", () => {
  it("one dead symbol as the only stale target no longer fails the run (BCR, Dec 2026)", () => {
    const r = evaluateFetchFailures({ failed: 1, targets: 1, universe: 420 });
    expect(r.ok).toBe(true);
    expect(r.allowed).toBe(21);
  });

  it("tolerates a few symbols even without a known universe", () => {
    expect(evaluateFetchFailures({ failed: 1, targets: 1 }).ok).toBe(true);
    expect(evaluateFetchFailures({ failed: 3, targets: 3 }).ok).toBe(true);
    expect(evaluateFetchFailures({ failed: 4, targets: 40 }).ok).toBe(false);
  });

  it("a full-universe fetch keeps the 5% rule", () => {
    expect(evaluateFetchFailures({ failed: 21, targets: 420, universe: 420 }).ok).toBe(true);
    expect(evaluateFetchFailures({ failed: 22, targets: 420, universe: 420 }).ok).toBe(false);
  });

  it("a dead feed fails even when the count fits the universe allowance", () => {
    // 15 stale targets, none fetched: 15 <= 21 allowed, but nothing came back.
    const r = evaluateFetchFailures({ failed: 15, targets: 15, universe: 420 });
    expect(r.ok).toBe(false);
    expect(r.message).toContain("feed looks down");
  });

  it("splits the universe allowance across shards", () => {
    const r = evaluateFetchFailures({ failed: 11, targets: 100, universe: 420, shards: 2 });
    expect(r.basis).toBe(210);
    expect(r.allowed).toBe(10);
    expect(r.ok).toBe(false);
  });

  it("zero failures always pass, including an empty target list", () => {
    expect(evaluateFetchFailures({ failed: 0, targets: 0 }).ok).toBe(true);
    expect(evaluateFetchFailures({ failed: 0, targets: 420, universe: 420 }).ok).toBe(true);
  });
});
