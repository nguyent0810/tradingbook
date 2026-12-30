import type { PrismaClient } from "@/generated/prisma/client";
import { PAPER_CONTEXT_SCHEMA_VERSION, PAPER_INITIAL_CAPITAL_VND } from "@/lib/paper-lab/constants";
import {
  PAPER_BASE_RISK_PER_TRADE_PCT,
  PAPER_MAX_PER_TRADE_EXPOSURE_PCT,
  PAPER_MAX_PORTFOLIO_EXPOSURE_PCT,
} from "@/lib/paper-lab/constants";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import { evaluateBreakoutPullbackCandidate } from "@/lib/scanner/gate2/breakout-pullback";
import { computeRelativeStrengthDiagnostic } from "@/lib/scanner/gate2/relative-strength";
import { extractRs20SpreadPct } from "@/lib/scanner/gate2/rs-rank-term";
import type { Gate2BarInput } from "@/lib/scanner/gate2/types";
import {
  computeAtr14,
  computeMaAtIndex,
  volumeMa20AtIndex,
} from "@/lib/scanner/early-entry/bar-metrics";
import { evaluateEarlyEntrySession } from "@/lib/scanner/early-entry/evaluate-early-entry";
import { isEarlyEntryV1Enabled } from "@/lib/scanner/early-entry/feature-flag";
import { evaluateTradability } from "@/lib/scanner/tradability";
import type { TradabilityResult } from "@/lib/scanner/tradability-types";
import {
  isSmokeDailyScanRunNotes,
  isSmokeSetupCandidateRow,
} from "@/lib/scanner/production-smoke-markers";
import { computeDailyTradingDecision } from "@/lib/scanner/trading-decision";
import { computePortfolioState } from "@/lib/paper-lab/portfolio/portfolio-service";
import type { MarkOverrides } from "@/lib/paper-lab/portfolio/position-valuation";
import { classifyRegimeForSession } from "@/lib/lab/regime/classify-regime";
import { computeSetupSignature, loadAgentMemoryRecall } from "@/lib/lab/memory/build-memory";
import type { RegimeDimensions } from "@/lib/lab/types/regime";
import {
  composeUniverse,
  type ComposedUniverse,
} from "@/lib/paper-lab/context/session-universe";

/**
 * RS20 spread (pp) bucket threshold for agent-memory `setupSignature` recall.
 * Distinct from UI display thresholds (e.g. `rsStrengthLabelFromRs20`) —
 * this only groups setups for memory recall, not for scoring or copy.
 */
const RS_SIGNATURE_BUCKET_THRESHOLD_PP = 2;

export function classifyRsBucketForSignature(
  rs20SpreadPct: number | null
): "strong" | "weak" | "neutral" {
  if (rs20SpreadPct == null) return "neutral";
  if (rs20SpreadPct > RS_SIGNATURE_BUCKET_THRESHOLD_PP) return "strong";
  if (rs20SpreadPct < -RS_SIGNATURE_BUCKET_THRESHOLD_PP) return "weak";
  return "neutral";
}

function toGate2Bars(
  rows: { date: Date; open: number; high: number; low: number; close: number; volume: number }[]
): Gate2BarInput[] {
  return rows.map((r) => ({
    date: r.date,
    open: r.open,
    high: r.high,
    low: r.low,
    close: r.close,
    volume: r.volume,
  }));
}

/** Whole-calendar-day difference (UTC), floored at 0. */
export function utcDayDiff(later: Date, earlier: Date): number {
  const a = Date.UTC(later.getUTCFullYear(), later.getUTCMonth(), later.getUTCDate());
  const b = Date.UTC(earlier.getUTCFullYear(), earlier.getUTCMonth(), earlier.getUTCDate());
  return Math.max(0, Math.round((a - b) / 86_400_000));
}

/** Raw N-session high/low over the trailing window ending at `idx` (inclusive). */
export function rawRangeHighLow(
  bars: readonly Gate2BarInput[],
  idx: number,
  window: number
): { high: number | null; low: number | null } {
  if (idx < 0 || bars.length === 0) return { high: null, low: null };
  const from = Math.max(0, idx - (window - 1));
  const slice = bars.slice(from, idx + 1);
  if (slice.length === 0) return { high: null, low: null };
  let hi = slice[0]!.high;
  let lo = slice[0]!.low;
  for (const b of slice) {
    if (b.high > hi) hi = b.high;
    if (b.low < lo) lo = b.low;
  }
  return { high: hi, low: lo };
}

/**
 * Tradability of a symbol as it stood at the close of `sessionDate`.
 *
 * Only bars up to the session are read. The scanner's single-symbol helper
 * reads every bar the symbol has: for a session processed after a later one
 * has bars, it reported STALE_DATA (latest bar is not the session) and averaged
 * liquidity over days that had not happened yet.
 */
export async function evaluateTradabilityAsOf(
  prisma: PrismaClient,
  symbolId: string,
  sessionDate: Date
): Promise<TradabilityResult> {
  const rows = await prisma.stockDailyBar.findMany({
    where: { symbolId, date: { lte: sessionDate } },
    orderBy: { date: "asc" },
    select: { date: true, close: true, volume: true },
  });
  return evaluateTradability(rows, sessionDate);
}

export type SessionScanRun = {
  id: string;
  /** Session the scan evaluated, or null on rows older than that column. */
  session: string | null;
  /** True when the scan is not the session's own (an earlier one stands in). */
  borrowed: boolean;
  candidateCountA: number;
  candidateCountB: number;
};

const iso = (d: Date) => d.toISOString().slice(0, 10);

const SCAN_PAGE = 10;
/** How far back the search for a real scan goes before giving up. */
const SCAN_SEARCH_LIMIT = 200;

/**
 * The first scan that is not a smoke scan, reading newest first, a page at a
 * time. Smoke scans are told apart by their notes, which the query cannot
 * filter on; taking one fixed page and filtering it afterwards lost the real
 * scan whenever a page of smoke scans sat in front of it.
 */
async function newestRealScan<T extends { notes: unknown }>(
  page: (skip: number) => Promise<T[]>
): Promise<T | undefined> {
  for (let skip = 0; skip < SCAN_SEARCH_LIMIT; skip += SCAN_PAGE) {
    const rows = await page(skip);
    const real = rows.find((r) => !isSmokeDailyScanRunNotes(r.notes));
    if (real) return real;
    if (rows.length < SCAN_PAGE) return undefined;
  }
  return undefined;
}

/**
 * The scan whose candidates a session's agents are shown: the completed scan of
 * that session, or failing that the most recent completed scan BEFORE it.
 * Never a later one, which would show the agents setups from the future.
 * Smoke scans are ignored.
 */
export async function resolveScanRunForSession(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<SessionScanRun | null> {
  const session = iso(sessionDate);
  const select = {
    id: true,
    expectedSessionDate: true,
    runAt: true,
    notes: true,
    candidateCountA: true,
    candidateCountB: true,
  } as const;

  const bestDated = await newestRealScan((skip) =>
    prisma.dailyScanRun.findMany({
      where: { status: "COMPLETED", expectedSessionDate: { lte: sessionDate } },
      orderBy: [{ expectedSessionDate: "desc" }, { runAt: "desc" }],
      skip,
      take: SCAN_PAGE,
      select,
    })
  );
  // Rows written before expectedSessionDate existed carry no session: they are
  // placed by the day they ran.
  const bestUndated = await newestRealScan((skip) =>
    prisma.dailyScanRun.findMany({
      where: {
        status: "COMPLETED",
        expectedSessionDate: null,
        runAt: { lt: new Date(sessionDate.getTime() + 86_400_000) },
      },
      orderBy: { runAt: "desc" },
      skip,
      take: SCAN_PAGE,
      select,
    })
  );

  // The nearest scan to the session wins, whichever kind it is. A dated row
  // used to win outright, so an old dated scan beat a more recent undated one.
  const run =
    bestDated && bestUndated
      ? iso(bestUndated.runAt) > iso(bestDated.expectedSessionDate!)
        ? bestUndated
        : bestDated
      : (bestDated ?? bestUndated);
  if (!run) return null;

  const runSession = run.expectedSessionDate ? iso(run.expectedSessionDate) : null;
  return {
    id: run.id,
    session: runSession,
    borrowed: runSession !== session,
    candidateCountA: run.candidateCountA,
    candidateCountB: run.candidateCountB,
  };
}

/** How many sessions of history a bundle is built from. */
export const BUNDLE_BAR_WINDOW = 200;

/**
 * The symbol and VNINDEX history a bundle is built from: the
 * `BUNDLE_BAR_WINDOW` sessions ending at `sessionDate`, oldest first.
 *
 * The window is taken from the newest end (`date desc` + `take`) and then put
 * back in ascending order. Asking for `date asc` + `take` returns the OLDEST
 * 200 bars instead, so every symbol with a longer history was evaluated on bars
 * from the start of its listing, with its "session" bar years out of date.
 */
export async function loadBundleBars(
  prisma: PrismaClient,
  symbol: string,
  sessionDate: Date
) {
  const stock = await prisma.stockSymbol.findUnique({
    where: { symbol },
    include: {
      bars: {
        where: { date: { lte: sessionDate } },
        orderBy: { date: "desc" },
        take: BUNDLE_BAR_WINDOW,
      },
    },
  });
  if (!stock || stock.bars.length === 0) return null;

  const indexBarsDesc = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX", date: { lte: sessionDate } },
    orderBy: { date: "desc" },
    take: BUNDLE_BAR_WINDOW,
  });

  return {
    stock: { ...stock, bars: [...stock.bars].reverse() },
    indexBars: indexBarsDesc.reverse(),
  };
}

export async function buildMarketContextBundle(
  prisma: PrismaClient,
  params: {
    symbol: string;
    sessionDate: Date;
    agentId: string;
    marks?: Map<string, number>;
    /** Estimates for positions with no bar on the session (position-valuation.ts). */
    markOverrides?: MarkOverrides;
  }
): Promise<MarketContextBundle | null> {
  const loaded = await loadBundleBars(prisma, params.symbol, params.sessionDate);
  if (!loaded) return null;
  const { stock, indexBars } = loaded;

  const indexGate2 = indexBars.map((b) => ({
    date: b.date,
    open: b.open,
    high: b.high,
    low: b.low,
    close: b.close,
    volume: b.volume,
  }));

  const stockBars = toGate2Bars(stock.bars);
  const evalBar = stock.bars[stock.bars.length - 1]!;
  const prevBar = stock.bars.length > 1 ? stock.bars[stock.bars.length - 2]! : null;
  const evalIdx = stockBars.length - 1;

  // Phase 0 technical enrichment (deterministic; reuses scanner indicator helpers).
  // `stockBars` are already ascending and filtered to <= sessionDate, so the last
  // index is the evaluation bar.
  const { ma20, ma50 } = computeMaAtIndex(stockBars, evalIdx);
  const atr14KVnd = computeAtr14(stockBars, evalIdx);
  const { high: range20dHigh, low: range20dLow } = rawRangeHighLow(stockBars, evalIdx, 20);
  const volMa20Fallback = volumeMa20AtIndex(stockBars, evalIdx);

  const gate2 = evaluateBreakoutPullbackCandidate(stockBars, params.sessionDate);
  const rs = computeRelativeStrengthDiagnostic(stockBars, indexGate2, params.sessionDate);
  const earlyEntry = isEarlyEntryV1Enabled()
    ? evaluateEarlyEntrySession({
        stockBars,
        indexBars: indexGate2,
        sessionDate: params.sessionDate,
      })
    : null;
  const tradability = await evaluateTradabilityAsOf(prisma, stock.id, params.sessionDate);

  const ctxDaily = await prisma.marketContextDaily.findUnique({
    where: { sessionDate: params.sessionDate },
  });

  const symCtx = await prisma.symbolMarketContextDaily.findUnique({
    where: {
      sessionDate_symbolId: { sessionDate: params.sessionDate, symbolId: stock.id },
    },
  });

  const portfolio = await prisma.paperPortfolio.findUnique({
    where: { agentId: params.agentId },
    include: {
      positions: {
        where: { symbol: params.symbol, status: { in: ["OPEN", "PARTIAL"] } },
      },
    },
  });

  const marks = params.marks ?? new Map<string, number>();
  marks.set(params.symbol, evalBar.close);

  const portfolioState = portfolio
    ? await computePortfolioState(prisma, portfolio.id, marks, params.markOverrides)
    : {
        agentId: params.agentId,
        cashVnd: PAPER_INITIAL_CAPITAL_VND,
        navVnd: PAPER_INITIAL_CAPITAL_VND,
        exposurePct: 0,
        openPositionCount: 0,
        sectorExposure: {},
      };

  const gate1 = ctxDaily?.gate1Level ?? "WARNING";
  const scanRun = await resolveScanRunForSession(prisma, params.sessionDate);

  const dailyDecision = computeDailyTradingDecision({
    gate1Level: gate1,
    candidateCountA: scanRun?.candidateCountA ?? 0,
    candidateCountB: scanRun?.candidateCountB ?? 0,
  });

  const openPos = portfolio?.positions[0];

  const regimeRow = await prisma.marketRegimeSnapshot.findUnique({
    where: { sessionDate: params.sessionDate },
  });
  const regimeSnapshot =
    regimeRow != null
      ? {
          dimensions: regimeRow.dimensionsJson as RegimeDimensions,
          labels: [
            (regimeRow.dimensionsJson as RegimeDimensions).trendRegime,
            (regimeRow.dimensionsJson as RegimeDimensions).volatilityRegime,
            (regimeRow.dimensionsJson as RegimeDimensions).breadthRegime,
            regimeRow.gate1Level ?? "UNKNOWN",
          ],
          confidence: regimeRow.confidence,
        }
      : null;

  const setupSignature = computeSetupSignature({
    gate2Quality: gate2?.quality ?? null,
    rsBucket: classifyRsBucketForSignature(extractRs20SpreadPct(rs)),
    regimeTag: regimeSnapshot?.dimensions.trendRegime,
    sector: null,
  });
  const agentMemoryRecall = await loadAgentMemoryRecall(
    prisma,
    params.agentId,
    setupSignature,
    // Calibration from before this session only (see loadAgentMemoryRecall).
    { before: params.sessionDate }
  );

  const regimeReasons: string[] = [];
  if (regimeSnapshot) {
    regimeReasons.push(
      `${regimeSnapshot.dimensions.trendRegime} trend`,
      `${regimeSnapshot.dimensions.breadthRegime} breadth`,
      `${regimeSnapshot.dimensions.volatilityRegime} vol`
    );
  }

  return {
    schemaVersion: PAPER_CONTEXT_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    sessionDate: params.sessionDate.toISOString().slice(0, 10),
    symbol: params.symbol,
    symbolMeta: {
      exchange: stock.exchange,
      name: stock.name,
      sector: null,
      tradability,
    },
    price: {
      closeKVnd: evalBar.close,
      openKVnd: evalBar.open,
      highKVnd: evalBar.high,
      lowKVnd: evalBar.low,
      prevCloseKVnd: prevBar?.close ?? null,
      changePct: prevBar ? ((evalBar.close / prevBar.close - 1) * 100) : null,
      barsAvailable: stock.bars.length,
    },
    volume: {
      volume: evalBar.volume,
      volMa20: symCtx?.volMa20 ?? volMa20Fallback,
      volRatioMa20:
        symCtx?.volRatioMa20 ??
        (volMa20Fallback && volMa20Fallback > 0 ? evalBar.volume / volMa20Fallback : null),
      avgValueVnd20: symCtx?.close && symCtx?.volMa20
        ? symCtx.close * 1000 * symCtx.volMa20
        : volMa20Fallback
          ? evalBar.close * 1000 * volMa20Fallback
          : null,
    },
    technicals: {
      ma20,
      ma50,
      atr14KVnd,
      range20dHigh,
      range20dLow,
    },
    relativeStrength: rs,
    earlyEntry,
    gate2Setup: gate2,
    marketRegime: {
      gate1Level: gate1,
      reasons: regimeReasons,
      vnindexClose: ctxDaily?.vnindexClose ?? null,
      foreignNetValue1d: ctxDaily?.foreignNetValue1d ?? null,
      regimeDimensions: regimeSnapshot?.dimensions,
      regimeLabels: regimeSnapshot?.labels,
      regimeConfidence: regimeSnapshot?.confidence,
    },
    agentMemoryRecall,
    fundamentals: null,
    newsSentiment: null,
    liquidity: {
      tradable: tradability.passed,
      minAvgValueVnd20: 2_000_000_000,
      actualAvgValueVnd20: symCtx?.close && symCtx?.volMa20 ? symCtx.close * 1000 * symCtx.volMa20 : null,
      priceFloorVnd: 10_000,
    },
    riskContext: {
      dailyTradingDecision: dailyDecision,
      maxPortfolioExposurePct: PAPER_MAX_PORTFOLIO_EXPOSURE_PCT,
      maxPerTradeExposurePct: PAPER_MAX_PER_TRADE_EXPOSURE_PCT,
      baseRiskPerTradePct: PAPER_BASE_RISK_PER_TRADE_PCT,
    },
    existingPosition: openPos
      ? {
          positionId: openPos.id,
          quantity: openPos.quantity,
          entryPriceKVnd: openPos.avgEntryKvnd,
          stopLossKVnd: openPos.stopLossKvnd,
          takeProfitKVnd: openPos.takeProfitKvnd,
          unrealizedPnlVnd: Math.round((evalBar.close - openPos.avgEntryKvnd) * 1000 * openPos.quantity),
          holdingDays: utcDayDiff(params.sessionDate, openPos.openedAt),
          status: openPos.status === "PARTIAL" ? "PARTIAL" : "OPEN",
          initialRiskPerShareKvnd: openPos.initialRiskPerShareKvnd ?? null,
          highWaterMarkKvnd: openPos.highWaterMarkKvnd ?? null,
          trailingStopKvnd: openPos.trailingStopKvnd ?? null,
          addsCount: openPos.addsCount ?? 0,
          partialsCount: openPos.partialsCount ?? 0,
          maxFavorableExcursionKvnd: openPos.maxFavorableExcursionKvnd ?? 0,
          maxAdverseExcursionKvnd: openPos.maxAdverseExcursionKvnd ?? 0,
        }
      : null,
    portfolioState: {
      agentId: params.agentId,
      cashVnd: portfolioState.cashVnd ?? PAPER_INITIAL_CAPITAL_VND,
      navVnd: portfolioState.navVnd ?? PAPER_INITIAL_CAPITAL_VND,
      exposurePct: portfolioState.exposurePct ?? 0,
      openPositionCount: portfolioState.openPositionCount ?? 0,
      sectorExposure: portfolioState.sectorExposure ?? {},
    },
  };
}

/**
 * @param closeMarks the session's close of every held symbol. Known from the
 *   first bundle on: the portfolio in it is worth the same whichever symbol
 *   comes first. (It used to fill up symbol by symbol, so the first bundles
 *   valued the other holdings at their entry price.)
 */
export async function buildContextBundlesForUniverse(
  prisma: PrismaClient,
  sessionDate: Date,
  agentId: string,
  symbols: string[],
  closeMarks: ReadonlyMap<string, number>,
  markOverrides?: MarkOverrides
): Promise<MarketContextBundle[]> {
  const marks = new Map(closeMarks);
  const bundles: MarketContextBundle[] = [];
  for (const symbol of symbols) {
    const b = await buildMarketContextBundle(prisma, { symbol, sessionDate, agentId, marks, markOverrides });
    if (b) bundles.push(b);
  }
  return bundles;
}

export type PaperLabUniverse = ComposedUniverse & {
  /** The scan the candidates come from; null when there is none up to the session. */
  scan: SessionScanRun | null;
};

/**
 * Held symbols and the session's scan candidates, held first (ordering rule in
 * session-universe.ts; choice of scan in {@link resolveScanRunForSession}).
 *
 * "Held" is read as of now. That is the state at the end of the previous
 * session only because sessions are processed strictly in order
 * (jobs/session-runner.ts).
 */
export async function resolvePaperLabUniverse(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<PaperLabUniverse> {
  const scan = await resolveScanRunForSession(prisma, sessionDate);
  const candidates = scan
    ? await prisma.setupCandidate.findMany({
        where: { scanRunId: scan.id },
        // Best rank first; the symbol breaks ties so the cut is repeatable.
        orderBy: [{ rankScore: "desc" }, { symbol: { symbol: "asc" } }],
        select: { reasons: true, symbol: { select: { symbol: true } } },
      })
    : [];

  const openPositions = await prisma.paperPosition.findMany({
    where: { status: { in: ["OPEN", "PARTIAL"] } },
    select: { symbol: true },
  });

  return {
    ...composeUniverse({
      held: openPositions.map((p) => p.symbol),
      candidates: candidates
        .filter((c) => !isSmokeSetupCandidateRow({ symbol: c.symbol.symbol, reasons: c.reasons }))
        .map((c) => c.symbol.symbol),
    }),
    scan,
  };
}

/** Every symbol of the session's universe (held first). */
export async function resolvePaperLabSymbolUniverse(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<string[]> {
  return (await resolvePaperLabUniverse(prisma, sessionDate)).symbols;
}
