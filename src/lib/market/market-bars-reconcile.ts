/**
 * Finds the symbols the feed has re-adjusted since a stored session was read,
 * and reloads their adjusted prices. The database and the network are passed
 * in, so the rules are tested without either. Why this exists:
 * market-bars-adjustment.ts.
 */
import {
  findReadjustedSymbols,
  planAdjustmentReload,
  type AdjustmentReloadPlan,
  type StoredAdjustedClose,
} from "@/lib/market/market-bars-adjustment";
import type { MarketBarRow } from "@/lib/market/market-bars-finfo";

/**
 * More symbols than this re-adjusted in one go is not corporate actions, it is
 * the feed (or this code) being wrong about a whole session. Nothing is
 * reloaded then. An ordinary day has none to a handful.
 */
export const MAX_READJUSTED_SYMBOLS = 150;

export type ReconcileDeps = {
  /** What the table holds for the session. */
  storedAdCloses: (session: string) => Promise<StoredAdjustedClose[]>;
  /** Every date the table holds for the symbol, oldest first. */
  storedDates: (symbol: string) => Promise<string[]>;
  /** The feed's rows for the session, read now. */
  fetchSession: (session: string) => Promise<MarketBarRow[]>;
  /** The feed's history of the symbol from `fromDay` on, read now. */
  fetchHistory: (symbol: string, fromDay: string) => Promise<MarketBarRow[]>;
  /** Writes the plan in one transaction; absent in a dry run. */
  apply?: (plan: AdjustmentReloadPlan) => Promise<number>;
  maxSymbols?: number;
};

export type ReconcileResult =
  | {
      ok: true;
      session: string;
      compared: number;
      reloaded: { symbol: string; storedAdClose: number; freshAdClose: number; dates: number; written: boolean }[];
      /** Re-adjusted, but not reloaded: the reason is given. Their series is on two bases. */
      failed: { symbol: string; reason: string }[];
    }
  | { ok: false; session: string; compared: number; reason: "too_many_readjusted"; readjusted: number };

export async function reconcileAdjustments(deps: ReconcileDeps, session: string): Promise<ReconcileResult> {
  const stored = await deps.storedAdCloses(session);
  if (stored.length === 0) return { ok: true, session, compared: 0, reloaded: [], failed: [] };

  const fresh = await deps.fetchSession(session);
  const changed = findReadjustedSymbols(stored, fresh);
  if (changed.length > (deps.maxSymbols ?? MAX_READJUSTED_SYMBOLS)) {
    return { ok: false, session, compared: stored.length, reason: "too_many_readjusted", readjusted: changed.length };
  }

  const reloaded: Extract<ReconcileResult, { ok: true }>["reloaded"] = [];
  const failed: { symbol: string; reason: string }[] = [];
  for (const item of changed) {
    try {
      const dates = await deps.storedDates(item.symbol);
      const history = await deps.fetchHistory(item.symbol, dates[0]!);
      const plan = planAdjustmentReload(item.symbol, dates, history);
      if (plan.missingFromFeed.length > 0) {
        failed.push({
          symbol: item.symbol,
          reason: `${plan.missingFromFeed.length} stored date(s) not in the feed's history, first ${plan.missingFromFeed[0]}`,
        });
        continue;
      }
      if (deps.apply) await deps.apply(plan);
      reloaded.push({ ...item, dates: plan.updates.length, written: deps.apply !== undefined });
    } catch (error) {
      // One symbol's failure must not leave the others on two bases.
      failed.push({ symbol: item.symbol, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { ok: true, session, compared: stored.length, reloaded, failed };
}

export type BackfillSessionPlan =
  | { session: string; action: "fetch" }
  | { session: string; action: "skip"; reason: "already_has_rows" | "session_in_progress" | "future_date" };

/**
 * The sessions a history load looks at, oldest first: the newest `sessions`
 * trading days, or those of [from, to]. A session that already has rows is
 * never touched.
 */
export function planMarketBarBackfill(input: {
  tradingDays: readonly string[];
  sessionsWithRows: ReadonlySet<string>;
  unsettled: (session: string) => "session_in_progress" | "future_date" | null;
  sessions?: number;
  from?: string;
  to?: string;
}): BackfillSessionPlan[] {
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const days = [...new Set(input.tradingDays)].sort();
  let chosen: string[];
  if (input.from !== undefined || input.to !== undefined) {
    if (!input.from || !input.to || !iso.test(input.from) || !iso.test(input.to)) {
      throw new Error("--from and --to are both needed, as YYYY-MM-DD");
    }
    if (input.from > input.to) throw new Error(`--from ${input.from} is after --to ${input.to}`);
    chosen = days.filter((d) => d >= input.from! && d <= input.to!);
  } else {
    const n = input.sessions ?? 0;
    if (!Number.isInteger(n) || n <= 0) throw new Error("--sessions must be a positive whole number");
    chosen = days.slice(-n);
  }
  return chosen.map((session): BackfillSessionPlan => {
    if (input.sessionsWithRows.has(session)) return { session, action: "skip", reason: "already_has_rows" };
    const unsettled = input.unsettled(session);
    if (unsettled) return { session, action: "skip", reason: unsettled };
    return { session, action: "fetch" };
  });
}
