import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  buildAgentSessionView,
  isFreeUniverseEnabled,
  loadFreeUniverseSession,
  marketBarCoverage,
  scannerViewFor,
} from "@/lib/paper-lab/free-universe/free-universe-session";
import { runPaperLabDailyJob } from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const SESSION = day("2026-06-30");

/** The 120 weekdays ending on the session. */
const DATES: Date[] = (() => {
  const out: Date[] = [];
  const cursor = new Date(SESSION);
  while (out.length < 120) {
    if (cursor.getUTCDay() !== 0 && cursor.getUTCDay() !== 6) out.unshift(new Date(cursor));
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  return out;
})();

type Row = Record<string, unknown>;

/** A stock rising `step` a day to `endClose`, with `volume` shares a day. */
function stock(symbol: string, endClose: number, step: number, o: { floor?: string; type?: string; volume?: number } = {}): Row[] {
  return DATES.map((date, i) => {
    const close = endClose - (DATES.length - 1 - i) * step;
    return {
      // The reference price of an ordinary day: the previous close.
      basicPrice: i === 0 ? close : close - step,
      symbol, date, floor: o.floor ?? "HOSE", type: o.type ?? "STOCK",
      open: close, high: close + 0.2, low: close - 0.2, close,
      adOpen: close, adHigh: close + 0.2, adLow: close - 0.2, adClose: close,
      nmVolume: o.volume ?? 1_000_000,
      ceilingPrice: Math.round(close * 107) / 100, floorPrice: Math.round(close * 93) / 100,
    };
  });
}

type FakeOptions = {
  market: Row[];
  positions?: Row[];
  gate1?: "PASS" | "WARNING" | "FAIL" | null;
  trend?: string | null;
  active?: string[];
  memoryCalls?: string[];
};

function fakePrisma(o: FakeOptions): PrismaClient {
  const inRange = (d: Date, w: { gte?: Date; lt?: Date } | Date) =>
    w instanceof Date ? d.getTime() === w.getTime() : (!w.gte || d >= w.gte) && (!w.lt || d < w.lt);
  return {
    indexDailyBar: {
      findMany: async () =>
        // Newest first, as the query asks. A rising index: "dual uptrend" needs it above its MA50.
        DATES.map((date, i) => ({ date, open: 1200 + i, high: 1205 + i, low: 1195 + i, close: 1200 + i, volume: 1 })).reverse(),
    },
    marketDailyBar: {
      findMany: async (args: { where: { date: Date | { gte: Date; lt: Date }; type?: string } }) =>
        o.market
          .filter((r) => inRange(r.date as Date, args.where.date))
          .filter((r) => !args.where.type || r.type === args.where.type)
          .sort((a, b) => (a.date as Date).getTime() - (b.date as Date).getTime()),
      count: async (args: { where: { date: Date } }) =>
        o.market.filter((r) => (r.date as Date).getTime() === args.where.date.getTime()).length,
    },
    marketContextDaily: {
      findUnique: async () => (o.gate1 === null ? null : { gate1Level: o.gate1 ?? "FAIL", vnindexClose: 1200, foreignNetValue1d: null }),
    },
    marketRegimeSnapshot: {
      findUnique: async () =>
        o.trend === null
          ? null
          : {
              dimensionsJson: { trendRegime: o.trend ?? "StrongBull", volatilityRegime: "LowVol", breadthRegime: "RiskOn" },
              gate1Level: "FAIL",
              confidence: 0.7,
            },
    },
    dailyScanRun: { findFirst: async () => null, findMany: async () => [] },
    stockSymbol: { findMany: async () => (o.active ?? []).map((symbol) => ({ symbol })) },
    setupCandidate: { findMany: async () => [] },
    paperPosition: { findMany: async () => o.positions ?? [] },
    paperPortfolio: {
      findUniqueOrThrow: async () => ({
        id: "pf-1",
        cashVnd: BigInt(500_000_000),
        agent: { id: "agent-1" },
        positions: o.positions ?? [],
      }),
    },
    agentSetupMemory: {
      findUnique: async (args: { where: { agentId_setupSignature: { setupSignature: string } } }) => {
        o.memoryCalls?.push(args.where.agentId_setupSignature.setupSignature);
        return null;
      },
    },
  } as unknown as PrismaClient;
}

const AGENT = { id: "agent-1", slug: "trend_follower", portfolioId: "pf-1" };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the free universe switch", () => {
  it("is off unless PAPER_LAB_FREE_UNIVERSE is exactly true", () => {
    expect(isFreeUniverseEnabled()).toBe(false);
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "1");
    expect(isFreeUniverseEnabled()).toBe(false);
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    expect(isFreeUniverseEnabled()).toBe(true);
  });

  it("the daily job refuses to run it without the DNA engine, before reading anything", async () => {
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    // A client with no tables: any read would throw.
    const result = await runPaperLabDailyJob({} as PrismaClient);
    expect(result).toEqual({ ok: false, error: "PAPER_LAB_FREE_UNIVERSE=true needs PAPER_LAB_DNA_ENGINE=true" });
  });
});

describe("a session's whole-market bars", () => {
  it("counts as in only with a full session's rows", async () => {
    const few = fakePrisma({ market: stock("AAA", 30, 0.1) });
    expect(await marketBarCoverage(few, SESSION)).toMatchObject({ ok: false });
    const many = fakePrisma({
      market: Array.from({ length: 500 }, (_, i) => ({ symbol: `S${i}`, date: SESSION })),
    });
    expect(await marketBarCoverage(many, SESSION)).toEqual({
      ok: true,
      detail: "market_daily_bars has 500 rows on 2026-06-30 (at least 500 needed)",
    });
  });
});

describe("the session as every agent sees it", () => {
  const market = [
    ...stock("AAA", 30, 0.1),
    ...stock("UPC", 12, 0.05, { floor: "UPCOM", volume: 3_000 }),
    ...stock("ETF", 20, 0.02, { type: "ETF" }),
    // Listed three sessions ago: a bar on the session, almost no history.
    ...stock("NEW", 15, 0.1).slice(-3),
  ];

  it("screens every stock with a bar, whatever its floor, liquidity or the scanner's universe", async () => {
    const session = await loadFreeUniverseSession(fakePrisma({ market, active: ["AAA"] }), SESSION);

    expect([...session.screens.keys()].sort()).toEqual(["AAA", "NEW", "UPC"]);
    // An ETF is not offered to the agents but keeps its bar, for a position held in one.
    expect(session.bars.has("ETF")).toBe(true);
    expect(session.bars.get("AAA")).toEqual({
      open: 30, low: 29.8, high: 30.2, close: 30, ceilingKvnd: 32.1, floorKvnd: 27.9, matchedVolume: 1_000_000,
    });
    // Illiquid, not in the scanner's universe: screened all the same, and said so.
    const upc = session.screens.get("UPC")!;
    expect(upc.tradability.passed).toBe(false);
    expect(session.scannerUniverse.has("UPC")).toBe(false);
    expect(session.screens.get("NEW")!.view.price.barsAvailable).toBe(3);
  });

  it("says when no Gate 1 level was on record and WARNING was assumed", async () => {
    const session = await loadFreeUniverseSession(fakePrisma({ market, gate1: null }), SESSION);
    expect(session.market).toMatchObject({ gate1Level: "WARNING", gate1OnRecord: false });
    const recorded = await loadFreeUniverseSession(fakePrisma({ market, gate1: "FAIL" }), SESSION);
    expect(recorded.market).toMatchObject({ gate1Level: "FAIL", gate1OnRecord: true });
  });
});

describe("the bundles one agent decides on", () => {
  // Trend Rider: dual uptrend and above MA50. Rising stocks qualify, a falling one does not.
  const market = [
    ...stock("BIG", 30, 0.1, { volume: 5_000_000 }),
    ...stock("MID", 30, 0.1, { volume: 1_000_000 }),
    ...stock("DWN", 30, -0.1),
    ...stock("OLD", 40, -0.1),
  ];
  const heldPosition = {
    id: "pos-1", symbol: "OLD", quantity: 500, avgEntryKvnd: 42, stopLossKvnd: 39, takeProfitKvnd: 50,
    status: "OPEN", openedAt: day("2026-06-10"), riskAmountVnd: BigInt(1_500_000),
    initialRiskPerShareKvnd: 3, highWaterMarkKvnd: null, trailingStopKvnd: null,
    addsCount: 0, partialsCount: 0, maxFavorableExcursionKvnd: 0, maxAdverseExcursionKvnd: 0,
  };

  it("puts what the agent holds first, then its candidates in its own order", async () => {
    const prisma = fakePrisma({ market, positions: [heldPosition] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);

    // OLD is falling and would never qualify: it is shown because it is held.
    expect(view.bundles.map((b) => b.symbol)).toEqual(["OLD", "BIG", "MID"]);
    expect(view.qualifying).toBe(2);
    expect(view.ranked.get("BIG")).toMatchObject({ rank: 1, qualifying: 2 });
    expect(view.ranked.has("OLD")).toBe(false);
    expect(view.bundles[0]!.existingPosition).toMatchObject({ positionId: "pos-1", quantity: 500, holdingDays: 20 });
    expect(view.bundles[1]!.existingPosition).toBeNull();
  });

  it("does not show a qualifying stock the session could not have filled the agent's largest order in", async () => {
    // THN rises like the others, on 2,000 shares a day: 60 m matched, 6 m fillable,
    // against Trend Rider's largest order of 20% of 500 m.
    const prisma = fakePrisma({ market: [...market, ...stock("THN", 30, 0.1, { volume: 2_000 })] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);

    expect(view.bundles.map((b) => b.symbol)).toEqual(["BIG", "MID"]);
    expect(view).toMatchObject({ qualifying: 3, fillable: 2 });
  });

  it("reports how many stocks passed the rule even when none of them could be bought", async () => {
    const prisma = fakePrisma({ market: stock("THN", 30, 0.1, { volume: 2_000 }) });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);
    expect(view).toMatchObject({ bundles: [], qualifying: 1, fillable: 0 });
  });

  it("still shows a held stock whatever its trading", async () => {
    const thin = stock("THN", 30, 0.1, { volume: 2_000 });
    const prisma = fakePrisma({ market: [...market, ...thin], positions: [{ ...heldPosition, symbol: "THN" }] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);
    expect(view.bundles.map((b) => b.symbol)).toEqual(["THN", "BIG", "MID"]);
  });

  it("the NAV an agent is shown uses the estimate of a position that could not be adjusted, and is unchanged without one", async () => {
    const prisma = fakePrisma({ market, positions: [heldPosition] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const close = session.closeMarks.get("OLD")!;

    // No estimate (every position adjusted, and every call from before): cash + close x quantity.
    const plain = await buildAgentSessionView(prisma, session, AGENT);
    const navAtClose = 500_000_000 + Math.round(close * 1000 * 500);
    expect(plain.bundles[0]!.portfolioState.navVnd).toBe(navAtClose);
    expect((await buildAgentSessionView(prisma, session, AGENT, new Map())).bundles[0]!.portfolioState.navVnd).toBe(navAtClose);

    // OLD went through a 2-for-1 split that could not be put on the position:
    // it is worth close / 0.5, and that is the NAV every bundle of the agent carries.
    const estimate = new Map([["pos-1", { markKvnd: close / 0.5, valuation: "pre_adjustment_basis" as const }]]);
    const view = await buildAgentSessionView(prisma, session, AGENT, estimate);
    const navEstimated = 500_000_000 + Math.round((close / 0.5) * 1000 * 500);
    expect(view.bundles.map((b) => b.portfolioState.navVnd)).toEqual(view.bundles.map(() => navEstimated));
    expect(navEstimated - navAtClose).toBe(Math.round(close * 1000 * 500));
  });

  it("builds 2.2.0 bundles on the traded price, with tradability recorded and the regime of the session", async () => {
    const prisma = fakePrisma({ market, gate1: "FAIL", trend: "StrongBear" });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const [bundle] = (await buildAgentSessionView(prisma, session, AGENT)).bundles;

    expect(bundle).toMatchObject({
      schemaVersion: "2.2.0",
      sessionDate: "2026-06-30",
      symbol: "BIG",
      symbolMeta: { exchange: "HOSE" },
      price: { closeKVnd: 30 },
      marketRegime: { gate1Level: "FAIL", regimeDimensions: { trendRegime: "StrongBear" } },
      liquidity: { tradable: true },
      portfolioState: { agentId: "agent-1", cashVnd: 500_000_000, openPositionCount: 0 },
    });
  });

  it("reports a held symbol with no bar on the session instead of dropping it silently", async () => {
    const prisma = fakePrisma({ market, positions: [{ ...heldPosition, symbol: "GONE" }] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);
    expect(view.heldWithoutScreen).toEqual(["GONE"]);
    expect(view.bundles.map((b) => b.symbol)).toEqual(["BIG", "MID"]);
  });

  it("only the manager whose rules read the early-entry signal gets it in its bundles", async () => {
    vi.stubEnv("EARLY_ENTRY_V1_ENABLED", "true");
    const prisma = fakePrisma({ market, positions: [{ ...heldPosition, symbol: "BIG" }] });
    const session = await loadFreeUniverseSession(prisma, SESSION);

    // Early Bird holds BIG: its bundle carries the signal.
    const early = await buildAgentSessionView(prisma, session, { ...AGENT, slug: "devils_advocate" });
    expect(early.bundles.find((b) => b.symbol === "BIG")!.earlyEntry).not.toBeNull();
    // Trend Rider is shown the same symbol afterwards and does not get it,
    // although it has been computed by then.
    const trend = await buildAgentSessionView(prisma, session, AGENT);
    expect(trend.bundles.find((b) => b.symbol === "BIG")!.earlyEntry).toBeNull();
  });

  it("reads an agent's memory once per setup signature, not once per symbol", async () => {
    const memoryCalls: string[] = [];
    const prisma = fakePrisma({ market, memoryCalls });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);
    expect(view.bundles).toHaveLength(2);
    expect(memoryCalls).toHaveLength(new Set(memoryCalls).size);
  });

  it("stores with a buy what the scanner knew and where the symbol stood", async () => {
    vi.stubEnv("PAPER_LAB_FREE_UNIVERSE", "true");
    const prisma = fakePrisma({ market, gate1: "FAIL", trend: "WeakBear", active: ["MID"] });
    const session = await loadFreeUniverseSession(prisma, SESSION);
    const view = await buildAgentSessionView(prisma, session, AGENT);

    expect(scannerViewFor(session, "BIG", view.ranked.get("BIG"))).toMatchObject({
      inScannerUniverse: false,
      tradabilityPassed: true,
      gate1Level: "FAIL",
      gate1OnRecord: true,
      trendRegime: "WeakBear",
      marketGates: { gate1BlocksEntries: false, trendRegimeGates: false },
      floor: "HOSE",
      candidateRank: 1,
      qualifyingForAgent: 2,
      fillableForAgent: 2,
      rankKeys: [{ name: "avgValueVnd20" }],
      scanCandidateQuality: null,
    });
    // Where the index stood against its MA50 is on every row, as the screen computed it.
    const big = scannerViewFor(session, "BIG", view.ranked.get("BIG"))!;
    expect(big.indexAboveMa50).toBe(session.screens.get("BIG")!.view.relativeStrength!.indexAboveMa50);
    expect(typeof big.indexAboveMa50).toBe("boolean");
    expect(scannerViewFor(session, "MID", view.ranked.get("MID"))).toMatchObject({ inScannerUniverse: true, candidateRank: 2 });
    expect(scannerViewFor(session, "NOPE", undefined)).toBeNull();
  });
});
