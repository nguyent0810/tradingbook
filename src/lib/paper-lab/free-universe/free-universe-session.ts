/**
 * The free universe: Paper Lab's agents choose from every stock of HOSE, HNX
 * and UPCOM that has a bar on the session, instead of from the scanner's
 * candidates.
 *
 * What is read: market_daily_bars (prices, limits, volume) and VNINDEX bars.
 * Nothing of the scanner decides what an agent may buy here: not its universe
 * (`active`), not tradability, not the Gate 1 surfacing rule. What the scanner
 * would have said is computed with its own pure functions and STORED with each
 * buy (`agent_decisions.scanner_view`), so that filters can be judged later
 * against what happened to the trades they would have removed.
 *
 * Off by default (PAPER_LAB_FREE_UNIVERSE=true turns it on) and it needs the
 * DNA engine: the per-agent order of candidates is defined for the DNA managers.
 */
import type { PrismaClient } from "@/generated/prisma/client";
import {
  PAPER_BASE_RISK_PER_TRADE_PCT,
  PAPER_FREE_UNIVERSE_VERSION,
  PAPER_MAX_PER_TRADE_EXPOSURE_PCT,
  PAPER_MAX_PORTFOLIO_EXPOSURE_PCT,
} from "@/lib/paper-lab/constants";
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import { sessionCouldFillBuy, type SessionBar } from "@/lib/paper-lab/engine/fill-constraints";
import type { Gate2BarInput } from "@/lib/scanner/gate2/types";
import { extractRs20SpreadPct } from "@/lib/scanner/gate2/rs-rank-term";
import { isEarlyEntryV1Enabled } from "@/lib/scanner/early-entry/feature-flag";
import { computeDailyTradingDecision } from "@/lib/scanner/trading-decision";
import { computeSetupSignature, loadAgentMemoryRecall } from "@/lib/lab/memory/build-memory";
import type { RegimeDimensions } from "@/lib/lab/types/regime";
import { computePortfolioState } from "@/lib/paper-lab/portfolio/portfolio-service";
import type { MarkOverrides } from "@/lib/paper-lab/portfolio/position-valuation";
import {
  BUNDLE_BAR_WINDOW,
  classifyRsBucketForSignature,
  resolveScanRunForSession,
  utcDayDiff,
} from "@/lib/paper-lab/context/build-market-context-bundle";
import { getManagerDna } from "@/lib/paper-lab/dna/manager-configs";
import { paperLabMarketGates } from "@/lib/paper-lab/dna/market-gates";
import {
  toSessionBar,
  type MarketHistoryRow,
  type MarketSessionRow,
} from "@/lib/paper-lab/free-universe/market-series";
import { screenSymbol, type SymbolScreen } from "@/lib/paper-lab/free-universe/screen-symbol";
import {
  AGENT_CANDIDATE_ORDER,
  dnaReadsEarlyEntry,
  rankCandidatesForAgent,
  type RankedCandidate,
} from "@/lib/paper-lab/free-universe/agent-ranking";

export const FREE_UNIVERSE_ENV = "PAPER_LAB_FREE_UNIVERSE";

export function isFreeUniverseEnabled(): boolean {
  return process.env[FREE_UNIVERSE_ENV] === "true";
}

/** Instrument type the agents choose from. ETFs and fund certificates are stored but not offered. */
export const FREE_UNIVERSE_INSTRUMENT_TYPE = "STOCK";

/**
 * Fewest rows a session must have in market_daily_bars to be processed. A
 * stored session has about 1,540; the import refuses a thin one, so this only
 * tells "stored" from "not stored yet".
 */
export const FREE_UNIVERSE_MIN_SESSION_ROWS = 500;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Whether the session's whole-market bars are in. */
export async function marketBarCoverage(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<{ ok: boolean; detail: string }> {
  const rows = await prisma.marketDailyBar.count({ where: { date: sessionDate } });
  return {
    ok: rows >= FREE_UNIVERSE_MIN_SESSION_ROWS,
    detail: `market_daily_bars has ${rows} rows on ${iso(sessionDate)} (at least ${FREE_UNIVERSE_MIN_SESSION_ROWS} needed)`,
  };
}

/** Read for about 300,000 rows a session: only what MarketHistoryRow holds. */
const HISTORY_COLUMNS = {
  date: true,
  close: true,
  adOpen: true,
  adHigh: true,
  adLow: true,
  adClose: true,
  nmVolume: true,
} as const;

/** What the scanner knew or would have said about a symbol, stored with a buy. */
export type ScannerView = {
  /** Symbol is in the scanner's universe (stock_symbols.active). */
  inScannerUniverse: boolean;
  tradabilityPassed: boolean;
  tradabilityReasons: string[];
  /** The scanner's gate2 function on this table's bars. */
  gate2Quality: "A" | "B" | "INVALID" | null;
  gate2TerminalCode: string | null;
  /**
   * Tier the scanner's own scan of this session gave the symbol, when that scan
   * exists and surfaced it. It ran on stock_daily_bars, so it can differ from
   * `gate2Quality`.
   */
  scanCandidateQuality: string | null;
  gate1Level: "PASS" | "WARNING" | "FAIL";
  /** False when no Gate 1 level was on record and WARNING was assumed. */
  gate1OnRecord: boolean;
  trendRegime: string | null;
  /**
   * VNINDEX close above its MA50 on the session; null when it could not be
   * computed. A condition for "dual uptrend" managers only when
   * `marketGates.trendRegimeGates` is on.
   */
  indexAboveMa50: boolean | null;
  /** The market conditions that applied to the decision (market-gates.ts). */
  marketGates: { gate1BlocksEntries: boolean; trendRegimeGates: boolean };
  floor: string;
  /** Place in the agent's own order on the session; null for a symbol it held. */
  candidateRank: number | null;
  qualifyingForAgent: number | null;
  /** Of those, how many the session could have filled the agent's largest order in. */
  fillableForAgent: number | null;
  rankKeys: { name: string; value: number | null }[];
  /** Average matched value of the last 20 sessions, VND. */
  avgValueVnd20: number | null;
};

export type FreeUniverseSession = {
  sessionDate: Date;
  /** Stocks with a bar on the session, by symbol. */
  screens: Map<string, SymbolScreen>;
  /** Every instrument's row on the session, as stored. */
  rows: Map<string, MarketSessionRow>;
  /** The trading session before this one (VNINDEX); null when there is none on record. */
  previousSession: Date | null;
  /** Every instrument's bar on the session, for fills and marks. */
  bars: Map<string, SessionBar>;
  closeMarks: Map<string, number>;
  market: {
    gate1Level: "PASS" | "WARNING" | "FAIL";
    gate1OnRecord: boolean;
    vnindexClose: number | null;
    foreignNetValue1d: number | null;
    regime: { dimensions: RegimeDimensions; labels: string[]; confidence: number } | null;
    dailyTradingDecision: MarketContextBundle["riskContext"]["dailyTradingDecision"];
  };
  scannerUniverse: Set<string>;
  scanCandidateQuality: Map<string, string>;
};

/**
 * Reads the session's market once and screens every stock. One query for the
 * session's rows, one for the history window; the screening itself is pure.
 */
export async function loadFreeUniverseSession(
  prisma: PrismaClient,
  sessionDate: Date
): Promise<FreeUniverseSession> {
  const indexDesc = await prisma.indexDailyBar.findMany({
    where: { symbol: "VNINDEX", date: { lte: sessionDate } },
    orderBy: { date: "desc" },
    take: BUNDLE_BAR_WINDOW,
  });
  const indexBars: Gate2BarInput[] = indexDesc
    .reverse()
    .map((b) => ({ date: b.date, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume }));
  const windowStart = indexBars[0]?.date ?? sessionDate;
  const previousSession = indexBars.filter((b) => b.date.getTime() < sessionDate.getTime()).at(-1)?.date ?? null;

  const [sessionRows, historyRows] = await Promise.all([
    prisma.marketDailyBar.findMany({
      where: { date: sessionDate },
      select: {
        ...HISTORY_COLUMNS,
        open: true,
        high: true,
        low: true,
        symbol: true,
        floor: true,
        type: true,
        ceilingPrice: true,
        floorPrice: true,
        basicPrice: true,
      },
    }),
    prisma.marketDailyBar.findMany({
      where: { date: { gte: windowStart, lt: sessionDate }, type: FREE_UNIVERSE_INSTRUMENT_TYPE },
      select: { ...HISTORY_COLUMNS, symbol: true },
      orderBy: { date: "asc" },
    }),
  ]);

  const history = new Map<string, MarketHistoryRow[]>();
  for (const row of historyRows) {
    const list = history.get(row.symbol);
    if (list) list.push(row);
    else history.set(row.symbol, [row]);
  }

  const earlyEntryEnabled = isEarlyEntryV1Enabled();
  const screens = new Map<string, SymbolScreen>();
  const bars = new Map<string, SessionBar>();
  const closeMarks = new Map<string, number>();
  const rows = new Map<string, MarketSessionRow>();
  for (const row of sessionRows as MarketSessionRow[]) {
    rows.set(row.symbol, row);
    bars.set(row.symbol, toSessionBar(row));
    closeMarks.set(row.symbol, row.close);
    if (row.type !== FREE_UNIVERSE_INSTRUMENT_TYPE) continue;
    screens.set(
      row.symbol,
      screenSymbol({
        history: history.get(row.symbol) ?? [],
        session: row,
        indexBars,
        sessionDate,
        earlyEntryEnabled,
        previousSession,
      })
    );
  }

  const [ctxDaily, regimeRow, scanRun, active] = await Promise.all([
    prisma.marketContextDaily.findUnique({ where: { sessionDate } }),
    prisma.marketRegimeSnapshot.findUnique({ where: { sessionDate } }),
    resolveScanRunForSession(prisma, sessionDate),
    prisma.stockSymbol.findMany({ where: { active: true }, select: { symbol: true } }),
  ]);

  // Only the session's OWN scan says what the scanner saw that day.
  const ownScan = scanRun && !scanRun.borrowed ? scanRun : null;
  const scanCandidates = ownScan
    ? await prisma.setupCandidate.findMany({
        where: { scanRunId: ownScan.id },
        select: { quality: true, symbol: { select: { symbol: true } } },
      })
    : [];

  const gate1Level = ctxDaily?.gate1Level ?? "WARNING";
  const dimensions = regimeRow ? (regimeRow.dimensionsJson as RegimeDimensions) : null;

  return {
    sessionDate,
    screens,
    rows,
    previousSession,
    bars,
    closeMarks,
    market: {
      gate1Level,
      gate1OnRecord: ctxDaily?.gate1Level != null,
      vnindexClose: ctxDaily?.vnindexClose ?? null,
      foreignNetValue1d: ctxDaily?.foreignNetValue1d ?? null,
      regime:
        regimeRow && dimensions
          ? {
              dimensions,
              labels: [
                dimensions.trendRegime,
                dimensions.volatilityRegime,
                dimensions.breadthRegime,
                regimeRow.gate1Level ?? "UNKNOWN",
              ],
              confidence: regimeRow.confidence,
            }
          : null,
      dailyTradingDecision: computeDailyTradingDecision({
        gate1Level,
        candidateCountA: scanRun?.candidateCountA ?? 0,
        candidateCountB: scanRun?.candidateCountB ?? 0,
      }),
    },
    scannerUniverse: new Set(active.map((s) => s.symbol)),
    scanCandidateQuality: new Map(scanCandidates.map((c) => [c.symbol.symbol, String(c.quality)])),
  };
}

export type AgentSessionView = {
  bundles: MarketContextBundle[];
  /** The agent's ranked candidates, by symbol. Held symbols that did not rank are absent. */
  ranked: Map<string, RankedCandidate>;
  /** How many stocks passed the agent's rule on the session. */
  qualifying: number;
  /** How many of those the session could have filled the agent's largest order in. */
  fillable: number;
  /** Symbols the agent holds that have no bar on the session: no bundle, no decision. */
  heldWithoutScreen: string[];
};

/**
 * The bundles one agent decides on: every symbol it holds, then its own ranked
 * candidates. Held first, as in session-universe.ts, and never cut.
 */
export async function buildAgentSessionView(
  prisma: PrismaClient,
  session: FreeUniverseSession,
  agent: { id: string; slug: string; portfolioId: string },
  /**
   * Estimates for positions a price adjustment could not be put on
   * (position-valuation.ts): the NAV the agent is shown and its largest order
   * are then the NAV the session writes.
   */
  markOverrides?: MarkOverrides
): Promise<AgentSessionView> {
  const dna = getManagerDna(agent.slug);
  const portfolio = await computePortfolioState(prisma, agent.portfolioId, session.closeMarks, markOverrides);
  // The largest single order the agent may place: its own cap per symbol,
  // within the engine's cap per trade.
  const largestOrderVnd = dna
    ? portfolio.navVnd * Math.min(dna.portfolio.maxPerSymbolPct, PAPER_MAX_PER_TRADE_EXPOSURE_PCT)
    : 0;
  const selection = dna
    ? rankCandidatesForAgent(agent.slug, dna, [...session.screens.values()], {
        canFill: (screen) => sessionCouldFillBuy(toSessionBar(screen.session), largestOrderVnd),
      })
    : { candidates: [], qualifying: 0, fillable: 0 };
  const { candidates } = selection;
  const ranked = new Map(candidates.map((c) => [c.symbol, c]));

  const positions = await prisma.paperPosition.findMany({
    where: { portfolioId: agent.portfolioId, status: { in: ["OPEN", "PARTIAL"] } },
  });
  const held = new Map(positions.map((p) => [p.symbol, p]));
  const heldSymbols = [...held.keys()].sort();
  const symbols = [...heldSymbols, ...candidates.map((c) => c.symbol).filter((s) => !held.has(s))];

  const { market, sessionDate } = session;
  const regimeReasons = market.regime
    ? [
        `${market.regime.dimensions.trendRegime} trend`,
        `${market.regime.dimensions.breadthRegime} breadth`,
        `${market.regime.dimensions.volatilityRegime} vol`,
      ]
    : [];

  // A setup signature is one of a few dozen combinations: read each once.
  const recallBySignature = new Map<string, Awaited<ReturnType<typeof loadAgentMemoryRecall>>>();
  const bundles: MarketContextBundle[] = [];
  const heldWithoutScreen: string[] = [];

  for (const symbol of symbols) {
    const screen = session.screens.get(symbol);
    if (!screen) {
      heldWithoutScreen.push(symbol);
      continue;
    }
    // The early-entry signal is costly and read by one manager's rules only.
    // That manager's bundles carry it; every other bundle says null, whatever
    // was computed for the same symbol on behalf of someone else.
    const readsEarlyEntry = dna != null && dnaReadsEarlyEntry(dna);
    if (readsEarlyEntry) screen.resolveEarlyEntry();
    const view = readsEarlyEntry ? screen.view : { ...screen.view, earlyEntry: null };
    const signature = computeSetupSignature({
      gate2Quality: view.gate2Setup?.quality ?? null,
      rsBucket: classifyRsBucketForSignature(extractRs20SpreadPct(view.relativeStrength)),
      regimeTag: market.regime?.dimensions.trendRegime,
      sector: null,
    });
    if (!recallBySignature.has(signature)) {
      recallBySignature.set(
        signature,
        await loadAgentMemoryRecall(prisma, agent.id, signature, { before: sessionDate })
      );
    }
    const position = held.get(symbol);

    bundles.push({
      schemaVersion: PAPER_FREE_UNIVERSE_VERSION,
      generatedAt: new Date().toISOString(),
      sessionDate: iso(sessionDate),
      symbol,
      symbolMeta: { exchange: screen.floor, name: null, sector: null, tradability: screen.tradability },
      ...view,
      marketRegime: {
        gate1Level: market.gate1Level,
        reasons: regimeReasons,
        vnindexClose: market.vnindexClose,
        foreignNetValue1d: market.foreignNetValue1d,
        regimeDimensions: market.regime?.dimensions,
        regimeLabels: market.regime?.labels,
        regimeConfidence: market.regime?.confidence,
      },
      agentMemoryRecall: recallBySignature.get(signature) ?? null,
      fundamentals: null,
      newsSentiment: null,
      liquidity: {
        // Recorded. In the free universe it does not stop an order.
        tradable: screen.tradability.passed,
        minAvgValueVnd20: 2_000_000_000,
        actualAvgValueVnd20: screen.avgValueVnd20,
        priceFloorVnd: 10_000,
      },
      riskContext: {
        dailyTradingDecision: market.dailyTradingDecision,
        maxPortfolioExposurePct: PAPER_MAX_PORTFOLIO_EXPOSURE_PCT,
        maxPerTradeExposurePct: PAPER_MAX_PER_TRADE_EXPOSURE_PCT,
        baseRiskPerTradePct: PAPER_BASE_RISK_PER_TRADE_PCT,
      },
      existingPosition: position
        ? {
            positionId: position.id,
            quantity: position.quantity,
            entryPriceKVnd: position.avgEntryKvnd,
            stopLossKVnd: position.stopLossKvnd,
            takeProfitKVnd: position.takeProfitKvnd,
            unrealizedPnlVnd: Math.round(
              (view.price.closeKVnd - position.avgEntryKvnd) * 1000 * position.quantity
            ),
            holdingDays: utcDayDiff(sessionDate, position.openedAt),
            status: position.status === "PARTIAL" ? "PARTIAL" : "OPEN",
            initialRiskPerShareKvnd: position.initialRiskPerShareKvnd ?? null,
            highWaterMarkKvnd: position.highWaterMarkKvnd ?? null,
            trailingStopKvnd: position.trailingStopKvnd ?? null,
            addsCount: position.addsCount ?? 0,
            partialsCount: position.partialsCount ?? 0,
            maxFavorableExcursionKvnd: position.maxFavorableExcursionKvnd ?? 0,
            maxAdverseExcursionKvnd: position.maxAdverseExcursionKvnd ?? 0,
          }
        : null,
      portfolioState: {
        agentId: agent.id,
        cashVnd: portfolio.cashVnd,
        navVnd: portfolio.navVnd,
        exposurePct: portfolio.exposurePct,
        openPositionCount: portfolio.openPositionCount,
        sectorExposure: portfolio.sectorExposure,
      },
    });
  }

  return {
    bundles,
    ranked,
    qualifying: selection.qualifying,
    fillable: selection.fillable,
    heldWithoutScreen,
  };
}

export function scannerViewFor(
  session: FreeUniverseSession,
  symbol: string,
  rank: RankedCandidate | undefined
): ScannerView | null {
  const screen = session.screens.get(symbol);
  if (!screen) return null;
  const gate2 = screen.view.gate2Setup;
  return {
    inScannerUniverse: session.scannerUniverse.has(symbol),
    tradabilityPassed: screen.tradability.passed,
    tradabilityReasons: [...screen.tradability.reasons],
    gate2Quality: gate2?.quality ?? null,
    gate2TerminalCode: gate2?.terminalCode ?? null,
    scanCandidateQuality: session.scanCandidateQuality.get(symbol) ?? null,
    gate1Level: session.market.gate1Level,
    gate1OnRecord: session.market.gate1OnRecord,
    trendRegime: session.market.regime?.dimensions.trendRegime ?? null,
    indexAboveMa50: screen.view.relativeStrength?.indexAboveMa50 ?? null,
    marketGates: paperLabMarketGates(),
    floor: screen.floor,
    candidateRank: rank?.rank ?? null,
    qualifyingForAgent: rank?.qualifying ?? null,
    fillableForAgent: rank?.fillable ?? null,
    rankKeys: rank?.keys ?? [],
    avgValueVnd20: screen.avgValueVnd20,
  };
}

/** Agents the free universe cannot serve: no DNA, or no candidate order. */
export function agentsWithoutCandidateOrder(slugs: readonly string[]): string[] {
  return slugs.filter((s) => !getManagerDna(s) || !AGENT_CANDIDATE_ORDER[s]);
}
