import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import type { EarlyEntryEvaluationResult, EarlyEntryTradeState } from "@/lib/scanner/early-entry/types";
import { getManagerDna } from "@/lib/paper-lab/dna/manager-configs";
import { neutralManagerState } from "@/lib/paper-lab/dna/manager-state";
import { evaluateManager, ENGINE_VERSION } from "@/lib/paper-lab/dna/evaluate-manager";
import { paperLabMarketGates } from "@/lib/paper-lab/dna/market-gates";

interface Knobs {
  gate1?: "PASS" | "WARNING" | "FAIL";
  trend?: string;
  quality?: "A" | "B" | "INVALID" | null;
  rs20?: number;
  rs50?: number;
  dual?: boolean;
  aboveMa50?: boolean;
  volRatio?: number;
  ma20?: number | null;
  existing?: boolean;
  openPositions?: number;
  nav?: number;
  cash?: number;
  earlyEntry?: MarketContextBundle["earlyEntry"];
}

/** Minimal but type-complete EarlyEntryEvaluationResult stub for the "devils_advocate" gate tests. */
function makeEarlyEntry(
  proposedTradeState: EarlyEntryTradeState,
  riskRewardRatio: number
): EarlyEntryEvaluationResult {
  return {
    earlyReversalScore: 60,
    proposedTradeState,
    entryType: "Early Reclaim",
    reasonCodes: [],
    transitionReasonCodes: [],
    invalidLevel: 18,
    invalidLevelReason: "swing_low",
    stopDistancePct: 4,
    targetPrice: 24,
    targetReason: "prior_60d_high",
    estimatedRewardPct: 10,
    estimatedRiskReward: riskRewardRatio,
    suggestedPilotSizePct: 25,
    sizingNote: null,
    whyNotPilotYet: null,
    rrRejectionReason: null,
    distFromMa20Pct: 2,
    metrics: {
      sessionDate: "2026-07-08",
      close: 20,
      ma20: 19,
      ma50: 18,
      volume: 1_500_000,
      volumeMa20: 1_000_000,
      volumeRatio: 1.5,
      rs20SpreadPct: 5,
      rs20Delta3d: 1,
      bodyPct: 0.02,
      atr14: 0.5,
      closeNearHighPct: 0.8,
      distFromMa20Pct: 2,
      distFromMa50Pct: 8,
      stopLevel: 18,
      stopDistancePct: 4,
      rewardTarget: 24,
      targetPrice: 24,
      targetReason: "prior_60d_high",
      invalidLevelReason: "swing_low",
      riskRewardRatio,
      estimatedRewardPct: 10,
      priorCompression: true,
      reclaimMa20: true,
      reclaimMa50: false,
    },
    extensionRiskScore: 10,
    riskRewardScore: 80,
  };
}

function makeBundle(k: Knobs = {}): MarketContextBundle {
  const close = 20;
  return {
    symbol: "TST",
    price: { closeKVnd: close, openKVnd: close, highKVnd: 20.5, lowKVnd: 19.5, prevCloseKVnd: 20, changePct: 0, barsAvailable: 200 },
    volume: { volume: 1_000_000, volMa20: 500_000, volRatioMa20: k.volRatio ?? 2, avgValueVnd20: 1e10 },
    technicals: { ma20: k.ma20 === undefined ? 19 : k.ma20, ma50: 18, atr14KVnd: 0.5, range20dHigh: 21, range20dLow: 18 },
    relativeStrength: {
      returns: [
        { lookbackSessions: 20, rsSpreadPct: k.rs20 ?? 5 },
        { lookbackSessions: 50, rsSpreadPct: k.rs50 ?? 6 },
      ],
      dualUptrendMa50: k.dual ?? true,
      stockAboveMa50: k.aboveMa50 ?? true,
    },
    earlyEntry: k.earlyEntry ?? null,
    gate2Setup:
      k.quality === null
        ? null
        : { quality: k.quality ?? "A", breakoutLevel: 20, pullbackZoneLow: 18.5, pullbackZoneHigh: 20.5, stopLevel: 18.5, close },
    marketRegime: {
      gate1Level: k.gate1 ?? "PASS",
      reasons: [],
      regimeDimensions: { trendRegime: k.trend ?? "StrongBull" },
      regimeConfidence: 0.8,
    },
    agentMemoryRecall: null,
    existingPosition: k.existing
      ? { positionId: "p1", quantity: 100, entryPriceKVnd: 20, stopLossKVnd: 18, takeProfitKVnd: 24, unrealizedPnlVnd: 0, holdingDays: 3, status: "OPEN" }
      : null,
    portfolioState: { agentId: "a", cashVnd: k.cash ?? 500_000_000, navVnd: k.nav ?? 500_000_000, exposurePct: 0, openPositionCount: k.openPositions ?? 0, sectorExposure: {} },
  } as unknown as MarketContextBundle;
}

const state = neutralManagerState("a", 500_000_000);
const SESSION = "2026-07-08";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function evalFor(slug: string, k: Knobs = {}) {
  const dna = getManagerDna(slug)!;
  return evaluateManager({ bundle: makeBundle(k), dna, state, sessionDate: SESSION });
}

describe("evaluateManager BUY cases (3 archetypes)", () => {
  it("Breakout Hunter buys a confirmed A breakout", () => {
    const d = evalFor("aggressive_investor");
    expect(d.action).toBe("BUY");
    expect(d.reason_codes).toContain("BRK_A_VOL_CONFIRM");
    expect(d.entry_price).toBe(20);
    expect(d.stop_loss).toBe(18.5);
    expect(d.take_profit).toBeGreaterThan(20);
    expect(d.quantity && d.quantity % 100).toBe(0);
  });

  it("RS Rotator buys a leader above MA50 with strong RS", () => {
    const d = evalFor("momentum_investor", { rs50: 8 });
    expect(d.action).toBe("BUY");
    expect(d.reason_codes).toContain("RS_LEADER_ENTRY");
  });

  it("Trend Rider buys a dual-uptrend name in a bull regime", () => {
    const d = evalFor("trend_follower");
    expect(d.action).toBe("BUY");
    expect(d.reason_codes).toContain("TR_BULL_ENTRY");
  });
});

describe("evaluateManager — devils_advocate (Early Bird) early-entry gate", () => {
  it("does not trigger when early-entry is null (flag off, or evaluator declined)", () => {
    const d = evalFor("devils_advocate", { earlyEntry: null });
    expect(d.action).toBe("HOLD");
  });

  it("triggers on PILOT_BUY with acceptable risk/reward", () => {
    const d = evalFor("devils_advocate", { earlyEntry: makeEarlyEntry("PILOT_BUY", 2.5) });
    expect(d.action).toBe("BUY");
    expect(d.stop_loss).toBe(18);
  });

  it("triggers on CONFIRMED_BUY with acceptable risk/reward (defense-in-depth scope covers both states)", () => {
    const d = evalFor("devils_advocate", { earlyEntry: makeEarlyEntry("CONFIRMED_BUY", 2.5) });
    expect(d.action).toBe("BUY");
    expect(d.stop_loss).toBe(18);
  });

  it("is blocked when risk/reward is below RR_ACCEPTABLE even with a valid trade state", () => {
    const d = evalFor("devils_advocate", { earlyEntry: makeEarlyEntry("PILOT_BUY", 1.0) });
    expect(d.action).toBe("HOLD");
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("evaluateManager HOLD / PASS cases", () => {
  it("holds (SKIP_REGIME_HALT) when the regime is disallowed and Gate 1 is a condition", () => {
    // Gate 1 is not a condition in Paper Lab by default (market-gates.test.ts);
    // the manager's own Gate 1 rule is kept and is what this pins.
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "true");
    const d = evalFor("aggressive_investor", { gate1: "FAIL" });
    expect(d.action).toBe("HOLD");
    expect(d.reason_codes).toContain("SKIP_REGIME_HALT");
    expect(d.quantity).toBeNull();
  });

  it("holds when a setup does not qualify", () => {
    const d = evalFor("aggressive_investor", { quality: null, volRatio: 1 });
    expect(d.action).toBe("HOLD");
    expect(d.reason_codes).toContain("SKIP_UNCONFIRMED");
  });

  it("holds an existing position with nothing to do (managed)", () => {
    const d = evalFor("aggressive_investor", { existing: true });
    expect(d.action).toBe("HOLD");
    expect(d.reason_codes).toEqual(["HOLD_MANAGED"]);
  });
});

describe("evaluateManager metadata & determinism", () => {
  it("stamps reproducibility metadata", () => {
    const d = evalFor("aggressive_investor");
    const m = d.metadata as unknown as Record<string, unknown>;
    expect(m.dnaVersion).toBe("fund-manager-dna@1.0.0");
    expect(m.engineVersion).toBe(ENGINE_VERSION);
    expect(m.ruleVersion).toBe("rules@1.0.0");
    expect(typeof m.inputSnapshotHash).toBe("string");
    expect(Array.isArray(m.firedRuleCodes)).toBe(true);
    expect(m.sizingBasis).toBeTruthy();
    expect(m.confidenceBasis).toBeTruthy();
    expect(m.psychologyState).toBeTruthy();
  });

  it("produces a deterministic, valid UUID decision_id with no randomness", () => {
    const a = evalFor("aggressive_investor");
    const b = evalFor("aggressive_investor");
    expect(a.decision_id).toMatch(UUID_RE);
    expect(a).toEqual(b); // identical output for identical input
  });

  it("does not emit the legacy constant 0.65 confidence", () => {
    const d = evalFor("aggressive_investor");
    expect(d.confidence).not.toBe(0.65);
    expect(d.confidence).toBeGreaterThan(0.65); // strong inputs → above legacy constant
  });
});

describe("the market as a condition in the free universe (market-gates.ts)", () => {
  beforeEach(() => {
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
  });

  it("Gate 1 does not block a new entry by default: FAIL and WARNING buy what PASS buys", () => {
    expect(process.env.PAPER_LAB_GATE1_BLOCKS_ENTRIES).toBeUndefined();
    // aggressive_investor allows PASS and WARNING and halts on FAIL;
    // risk_manager allows PASS only and halts on WARNING and FAIL.
    for (const gate1 of ["PASS", "WARNING", "FAIL"] as const) {
      expect(evalFor("aggressive_investor", { gate1 }).action).toBe("BUY");
      expect(evalFor("risk_manager", { gate1 }).action).toBe("BUY");
    }
  });

  it("the decision is the same whatever Gate 1 says; only the recorded level differs", () => {
    const pass = evalFor("aggressive_investor", { gate1: "PASS" });
    const fail = evalFor("aggressive_investor", { gate1: "FAIL" });
    expect(fail.quantity).toBe(pass.quantity);
    expect(fail.stop_loss).toBe(pass.stop_loss);
    expect(fail.take_profit).toBe(pass.take_profit);
  });

  it("with the flag on, each manager's own Gate 1 rule applies again", () => {
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "true");
    expect(evalFor("aggressive_investor", { gate1: "WARNING" }).action).toBe("BUY");
    expect(evalFor("aggressive_investor", { gate1: "FAIL" }).reason_codes).toContain("SKIP_REGIME_HALT");
    expect(evalFor("risk_manager", { gate1: "WARNING" }).reason_codes).toContain("SKIP_REGIME_HALT");
  });

  it("dual uptrend: VNINDEX below its MA50 does not block by default; with the flag on it does", () => {
    expect(process.env.PAPER_LAB_TREND_REGIME_GATES).toBeUndefined();
    // The stock is above its own MA50; the index is not (so "dual" is false).
    const indexBelow = { dual: false, aboveMa50: true };
    for (const slug of ["trend_follower", "value_investor"]) {
      expect([slug, evalFor(slug, indexBelow).action]).toEqual([slug, "BUY"]);
    }

    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    for (const slug of ["trend_follower", "value_investor"]) {
      expect([slug, evalFor(slug, indexBelow).action]).toEqual([slug, "HOLD"]);
      // With the index above its MA50 the rule is met as before.
      expect([slug, evalFor(slug, { dual: true, aboveMa50: true }).action]).toEqual([slug, "BUY"]);
    }
  });

  it("dual uptrend: the stock's own half always applies, whatever the flag", () => {
    const stockBelow = { dual: false, aboveMa50: false };
    for (const flag of [undefined, "true"]) {
      if (flag) vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", flag);
      for (const slug of ["trend_follower", "value_investor"]) {
        expect([flag, slug, evalFor(slug, stockBelow).action]).toEqual([flag, slug, "HOLD"]);
      }
    }
  });

  it("an avoided trend regime does not block a new entry by default; with the flag on it does", () => {
    expect(process.env.PAPER_LAB_TREND_REGIME_GATES).toBeUndefined();
    // aggressive_investor avoids StrongBear.
    expect(evalFor("aggressive_investor", { gate1: "PASS", trend: "StrongBear" }).action).toBe("BUY");

    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    const d = evalFor("aggressive_investor", { gate1: "PASS", trend: "StrongBear" });
    expect(d.action).toBe("HOLD");
    expect(d.reason_codes).toContain("SKIP_REGIME_HALT");
  });

  it("regime alignment is taken as given by default; with the flag on it is a confirmation that can be missing", () => {
    // trend_follower: regime alignment is its only confirmation. WeakBear is
    // not aligned; whether it is also an avoided regime does not matter here,
    // either way the flag decides between BUY and HOLD.
    expect(evalFor("trend_follower", { trend: "WeakBear" }).action).toBe("BUY");
    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    expect(evalFor("trend_follower", { trend: "WeakBear" }).action).toBe("HOLD");
    expect(evalFor("trend_follower", { trend: "StrongBull" }).action).toBe("BUY");
  });

  it("the trend regime does not close a held position by default; with the flag on it does", () => {
    // aggressive_investor exits at or below StrongBear.
    const off = evalFor("aggressive_investor", { existing: true, trend: "StrongBear" });
    expect(off.action).toBe("HOLD");
    expect(off.reason_codes).not.toContain("EXIT_REGIME");

    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    const on = evalFor("aggressive_investor", { existing: true, trend: "StrongBear" });
    expect(on.action).toBe("EXIT");
    expect(on.reason_codes).toContain("EXIT_REGIME");
  });

  it("the two flags are independent", () => {
    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    // Trend on, Gate 1 off: Gate 1 FAIL alone does not hold.
    expect(evalFor("aggressive_investor", { gate1: "FAIL", trend: "StrongBull" }).action).toBe("BUY");
    vi.unstubAllEnvs();
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "true");
    // Gate 1 on, trend off: an avoided regime alone does not hold.
    expect(evalFor("aggressive_investor", { gate1: "PASS", trend: "StrongBear" }).action).toBe("BUY");
  });

  it("only the exact value true turns a flag on", () => {
    for (const v of ["1", "TRUE", "yes", "false", ""]) {
      vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", v);
      vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", v);
      expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: false, trendRegimeGates: false });
    }
    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "true");
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: true, trendRegimeGates: true });
  });
});

describe("the market as a condition with the scanner's universe: no flag set changes nothing", () => {
  it("with no flag set both rules apply, as the DNA is written", () => {
    expect(process.env.PAPER_LAB_FREE_UNIVERSE).toBeUndefined();
    expect(process.env.PAPER_LAB_GATE1_BLOCKS_ENTRIES).toBeUndefined();
    expect(process.env.PAPER_LAB_TREND_REGIME_GATES).toBeUndefined();
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: true, trendRegimeGates: true });
    // The manager's own Gate 1 rule and avoided regime hold, as before the flags existed.
    expect(evalFor("aggressive_investor", { gate1: "FAIL" }).action).toBe("HOLD");
    expect(evalFor("aggressive_investor", { gate1: "PASS", trend: "StrongBear" }).action).toBe("HOLD");
    expect(evalFor("aggressive_investor", { gate1: "PASS" }).action).toBe("BUY");
  });

  it("the free universe off in any spelling is the scanner's universe", () => {
    for (const v of ["false", "1", ""]) {
      vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", v);
      expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: true, trendRegimeGates: true });
    }
  });

  it("a flag set to true or false decides, in either universe", () => {
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "false");
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: false, trendRegimeGates: true });
    expect(evalFor("aggressive_investor", { gate1: "FAIL" }).action).toBe("BUY");
    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "false");
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: false, trendRegimeGates: false });

    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: false, trendRegimeGates: false });
    vi.stubEnv("PAPER_LAB_GATE1_BLOCKS_ENTRIES", "true");
    vi.stubEnv("PAPER_LAB_TREND_REGIME_GATES", "true");
    expect(paperLabMarketGates()).toEqual({ gate1BlocksEntries: true, trendRegimeGates: true });
  });
});
