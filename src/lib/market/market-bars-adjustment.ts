/**
 * Keeping the stored adjusted prices of a symbol on one basis.
 *
 * finfo returns `ad*` prices adjusted as of the request. A row stored on Monday
 * holds Monday's adjustment for good. When a stock goes ex-rights on Tuesday,
 * the feed re-adjusts its whole history; Tuesday's new row is on the new basis
 * and every stored row is on the old one. Read together, the series shows a
 * one-day fall that never happened. This is what happened to stock_daily_bars
 * (SSI: stored 33.35 on 2026-01-14, 26.10 on 2026-01-15; the stock really moved
 * 33.35 -> 32.65).
 *
 * The check does not look at reference prices. On UPCOM the reference price is
 * the previous session's average price, not its close, so "reference differs
 * from the previous close" is true for about 150 symbols on an ordinary day.
 * It asks the feed directly instead: the previous stored session is read again,
 * and a symbol whose adjusted close there no longer equals the stored one has
 * been re-adjusted. Its stored `ad*` are then replaced for every stored date,
 * in one transaction. Raw prices are never touched.
 */
import type { MarketBarRow } from "@/lib/market/market-bars-finfo";

/** finfo gives adjusted prices to 3 decimals; a real re-adjustment moves them far more. */
const ADJUSTED_PRICE_TOLERANCE = 0.002;

export type StoredAdjustedClose = { symbol: string; adClose: number };

/**
 * Symbols whose adjusted close for a stored session differs from what the feed
 * says for that same session now.
 *
 * @param stored what the table holds for one session
 * @param fresh  the feed's rows for that same session, read now
 */
export function findReadjustedSymbols(
  stored: readonly StoredAdjustedClose[],
  fresh: readonly MarketBarRow[]
): { symbol: string; storedAdClose: number; freshAdClose: number }[] {
  const now = new Map(fresh.map((r) => [r.symbol, r.adClose]));
  const out: { symbol: string; storedAdClose: number; freshAdClose: number }[] = [];
  for (const row of stored) {
    const freshAdClose = now.get(row.symbol);
    // Not in the feed any more (delisted, renamed): nothing to compare with.
    if (freshAdClose === undefined) continue;
    if (Math.abs(freshAdClose - row.adClose) > ADJUSTED_PRICE_TOLERANCE) {
      out.push({ symbol: row.symbol, storedAdClose: row.adClose, freshAdClose });
    }
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol));
}

export type AdjustmentUpdate = {
  /** YYYY-MM-DD */
  date: string;
  adOpen: number;
  adHigh: number;
  adLow: number;
  adClose: number;
};

export type AdjustmentReloadPlan = {
  symbol: string;
  updates: AdjustmentUpdate[];
  /**
   * Stored dates the feed's history does not have. They cannot be re-adjusted;
   * if this is not empty the reload is not applied, so that a symbol is never
   * left with two bases in one series.
   */
  missingFromFeed: string[];
};

/**
 * The new adjusted prices for every stored date of one symbol.
 *
 * @param storedDates every date the table holds for the symbol
 * @param history     the feed's history for the symbol, read now, covering them
 */
export function planAdjustmentReload(
  symbol: string,
  storedDates: readonly string[],
  history: readonly MarketBarRow[]
): AdjustmentReloadPlan {
  const byDate = new Map(history.map((r) => [r.date, r]));
  const updates: AdjustmentUpdate[] = [];
  const missingFromFeed: string[] = [];
  for (const date of [...new Set(storedDates)].sort()) {
    const row = byDate.get(date);
    if (!row) {
      missingFromFeed.push(date);
      continue;
    }
    updates.push({ date, adOpen: row.adOpen, adHigh: row.adHigh, adLow: row.adLow, adClose: row.adClose });
  }
  return { symbol, updates, missingFromFeed };
}
