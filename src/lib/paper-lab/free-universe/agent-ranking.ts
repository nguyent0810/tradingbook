/**
 * Which symbols of the whole market an agent is shown on a session.
 *
 * Two steps, both the agent's own:
 * 1. keep the symbols that pass its stock-picking rule (`setupPasses`, the same
 *    function the evaluator uses, so this never disagrees with it);
 * 2. order them by a quantity that rule already reads, and take the first few.
 *
 * Step 2 is an addition. The DNA says which symbols qualify, not which of two
 * qualifying symbols comes first, and an agent cannot be handed a thousand
 * bundles. The order of each agent is written out below so that it can be read
 * and changed in one place. No agent is ordered by a quantity its rule does not
 * use, except where the rule has none (marked `ruleHasNoQuantity`).
 */
import type { FundManagerDna } from "@/lib/paper-lab/dna/fund-manager-dna";
import { setupPasses } from "@/lib/paper-lab/dna/evaluate-manager";
import type { SymbolScreen } from "@/lib/paper-lab/free-universe/screen-symbol";

/** Candidates an agent gets a bundle for, on top of the symbols it holds. */
export const FREE_UNIVERSE_CANDIDATES_PER_AGENT = 15;

type Key = {
  /** What the number is, for the record stored with a decision. */
  name: string;
  /** Larger first, unless `ascending`. A symbol with no value comes last. */
  value: (s: SymbolScreen) => number | null;
  ascending?: boolean;
};

const rs = (lookback: number) => (s: SymbolScreen) =>
  s.view.relativeStrength?.returns.find((r) => r.lookbackSessions === lookback)?.rsSpreadPct ?? null;

const GATE2_RANK: Key = { name: "gate2.rankScore", value: (s) => s.view.gate2Setup?.rankScore ?? null };
const VOL_RATIO: Key = { name: "volRatioMa20", value: (s) => s.view.volume.volRatioMa20 };
const RS20: Key = { name: "rs20SpreadPct", value: rs(20) };
const RS50: Key = { name: "rs50SpreadPct", value: rs(50) };
const CLOSE_OVER_MA20: Key = {
  name: "close/ma20",
  value: (s) => (s.view.technicals.ma20 ? s.view.price.closeKVnd / s.view.technicals.ma20 : null),
  ascending: true,
};
const AVG_VALUE_20: Key = { name: "avgValueVnd20", value: (s) => s.avgValueVnd20 };

export type AgentOrder = {
  keys: Key[];
  /**
   * True when the agent's rule is made of yes/no conditions only, so the order
   * cannot come from the rule. The key used then is traded value, which says
   * nothing about the strategy and only prefers what can be filled.
   */
  ruleHasNoQuantity?: boolean;
};

export const AGENT_CANDIDATE_ORDER: Record<string, AgentOrder> = {
  // gate2 A, RS20 >= 0, volume >= 1.5 x MA20
  aggressive_investor: { keys: [GATE2_RANK, VOL_RATIO] },
  // gate2 A or B, volume >= 1.2 x MA20
  swing_trader: { keys: [GATE2_RANK, VOL_RATIO] },
  // gate2 A, above MA50
  safe_investor: { keys: [GATE2_RANK] },
  risk_manager: { keys: [GATE2_RANK] },
  // above MA50, RS20 >= 0, RS50 >= 5
  momentum_investor: { keys: [RS50, RS20] },
  // dual uptrend, above MA50, RS50 >= 0, close inside the pullback zone
  value_investor: { keys: [RS50] },
  // above MA50 and close <= 95% of MA20: the deepest below MA20 first
  mean_reversion_trader: { keys: [CLOSE_OVER_MA20] },
  // early-entry signal acceptable, RS20 >= 0
  devils_advocate: { keys: [RS20] },
  // dual uptrend, above MA50: two yes/no conditions
  trend_follower: { keys: [AVG_VALUE_20], ruleHasNoQuantity: true },
};

export type RankedCandidate = {
  symbol: string;
  /** 1 is first. */
  rank: number;
  /** How many symbols passed the agent's rule on the session. */
  qualifying: number;
  keys: { name: string; value: number | null }[];
};

function compare(a: SymbolScreen, b: SymbolScreen, keys: readonly Key[]): number {
  for (const key of keys) {
    const x = key.value(a);
    const y = key.value(b);
    if (x == null && y == null) continue;
    if (x == null) return 1;
    if (y == null) return -1;
    if (x !== y) return key.ascending ? x - y : y - x;
  }
  return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : 0;
}

/**
 * The agent's candidates on a session, best first. An agent with no order
 * defined gets none: it is never handed symbols in an order nobody chose.
 */
export function rankCandidatesForAgent(
  slug: string,
  dna: FundManagerDna,
  screens: readonly SymbolScreen[],
  limit: number = FREE_UNIVERSE_CANDIDATES_PER_AGENT
): RankedCandidate[] {
  const order = AGENT_CANDIDATE_ORDER[slug];
  if (!order) return [];
  const qualifying = screens.filter((s) => setupPasses(s.view, dna));
  qualifying.sort((a, b) => compare(a, b, order.keys));
  return qualifying.slice(0, limit).map((s, i) => ({
    symbol: s.symbol,
    rank: i + 1,
    qualifying: qualifying.length,
    keys: order.keys.map((k) => ({ name: k.name, value: k.value(s) })),
  }));
}
