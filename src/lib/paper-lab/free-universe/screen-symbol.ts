/**
 * Everything about one symbol on one session that does not depend on who is
 * looking: its bar, its indicators, and what the scanner's own pure functions
 * say about it (gate2 setup, relative strength, early entry, tradability).
 *
 * Computed once per symbol per session and shared by all agents. Nothing here
 * decides whether a symbol may be bought: tradability and the gate2 verdict are
 * recorded, and each agent applies its own rule.
 */
import type { MarketContextBundle } from "@/lib/paper-lab/types/market-context-bundle";
import { evaluateBreakoutPullbackCandidate } from "@/lib/scanner/gate2/breakout-pullback";
import { computeRelativeStrengthDiagnostic } from "@/lib/scanner/gate2/relative-strength";
import type { Gate2BarInput } from "@/lib/scanner/gate2/types";
import {
  computeAtr14,
  computeMaAtIndex,
  volumeMa20AtIndex,
} from "@/lib/scanner/early-entry/bar-metrics";
import { evaluateEarlyEntrySession } from "@/lib/scanner/early-entry/evaluate-early-entry";
import { evaluateTradability } from "@/lib/scanner/tradability";
import type { TradabilityResult } from "@/lib/scanner/tradability-types";
import { rawRangeHighLow } from "@/lib/paper-lab/context/build-market-context-bundle";
import type { CorporateActionStep } from "@/lib/paper-lab/engine/corporate-actions";
import {
  corporateActionOnSession,
  rebaseToSession,
  type MarketSeriesRow,
  type MarketSessionRow,
} from "@/lib/paper-lab/free-universe/market-series";

/** The symbol's part of a context bundle. */
export type SymbolView = Pick<
  MarketContextBundle,
  "price" | "volume" | "technicals" | "relativeStrength" | "earlyEntry" | "gate2Setup"
>;

export type SymbolScreen = {
  symbol: string;
  floor: string;
  /** The session's row as it traded. */
  session: MarketSessionRow;
  view: SymbolView;
  tradability: TradabilityResult;
  /** Average matched value of the last 20 sessions, VND. Null with under 20 bars. */
  avgValueVnd20: number | null;
  /** The price adjustment made on the session, if any. See corporateActionOnSession. */
  corporateAction: CorporateActionStep | null;
  /**
   * Fills in `view.earlyEntry`, once. The signal costs about a tenth of a
   * second a symbol, minutes for the whole market, and is read for few symbols:
   * the candidates and holdings of the one manager whose rules use it.
   * Until called, `view.earlyEntry` is null. A no-op when the signal is off.
   */
  resolveEarlyEntry: () => void;
};

/**
 * @param history   the symbol's rows before the session, oldest first
 * @param session   its row on the session
 * @param indexBars VNINDEX bars up to the session, oldest first
 */
export function screenSymbol(input: {
  history: readonly MarketSeriesRow[];
  session: MarketSessionRow;
  indexBars: readonly Gate2BarInput[];
  sessionDate: Date;
  earlyEntryEnabled: boolean;
  /** The trading session before this one; defaults to the last VNINDEX bar before the session. */
  previousSession?: Date | null;
}): SymbolScreen {
  const { session, sessionDate, indexBars } = input;
  const rows = [...input.history, session];
  const previousSession =
    input.previousSession !== undefined
      ? input.previousSession
      : (indexBars.filter((b) => b.date.getTime() < sessionDate.getTime()).at(-1)?.date ?? null);
  const corporateAction = corporateActionOnSession(input.history, session, previousSession);
  // An adjustment the stored adjusted prices do not contain yet is applied
  // here, or every average of the session would span a false fall.
  const bars = rebaseToSession(rows, corporateAction?.source === "reference_price" ? corporateAction.factor : 1);
  const idx = bars.length - 1;
  const previous = idx > 0 ? bars[idx - 1]! : null;

  const { ma20, ma50 } = computeMaAtIndex(bars, idx);
  const { high: range20dHigh, low: range20dLow } = rawRangeHighLow(bars, idx, 20);
  const volMa20 = volumeMa20AtIndex(bars, idx);
  const avgValueVnd20 = volMa20 != null ? session.close * 1000 * volMa20 : null;

  let earlyEntryResolved = !input.earlyEntryEnabled;
  const view: SymbolView = {
    price: {
      closeKVnd: session.close,
      openKVnd: session.open,
      highKVnd: session.high,
      lowKVnd: session.low,
      // The previous close on the session's price basis: equal to the close
      // that traded unless the stock was adjusted on the session.
      prevCloseKVnd: previous?.close ?? null,
      changePct: previous ? (session.close / previous.close - 1) * 100 : null,
      barsAvailable: bars.length,
    },
    volume: {
      volume: session.nmVolume,
      volMa20,
      volRatioMa20: volMa20 != null && volMa20 > 0 ? session.nmVolume / volMa20 : null,
      avgValueVnd20,
    },
    technicals: { ma20, ma50, atr14KVnd: computeAtr14(bars, idx), range20dHigh, range20dLow },
    relativeStrength: computeRelativeStrengthDiagnostic(bars, indexBars, sessionDate),
    earlyEntry: null,
    gate2Setup: evaluateBreakoutPullbackCandidate(bars, sessionDate),
  };

  return {
    symbol: session.symbol,
    floor: session.floor,
    session,
    view,
    tradability: evaluateTradability(bars, sessionDate),
    avgValueVnd20,
    corporateAction,
    resolveEarlyEntry: () => {
      if (earlyEntryResolved) return;
      earlyEntryResolved = true;
      view.earlyEntry = evaluateEarlyEntrySession({ stockBars: bars, indexBars: [...indexBars], sessionDate });
    },
  };
}
