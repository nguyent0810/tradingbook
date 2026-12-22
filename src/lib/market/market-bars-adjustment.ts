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
 * It asks the feed directly instead: a stored session is read again, and a
 * symbol whose adjusted close there no longer equals the stored one has been
 * re-adjusted. Its stored `ad*` are then replaced for every stored date, in one
 * transaction. Raw prices are never touched. Which session is read again for
 * which symbol: market-bars-reconcile.ts.
 */
import type { MarketBarRow } from "@/lib/market/market-bars-finfo";

/** finfo gives adjusted prices to 3 decimals (thousands of VND): one step is 1 VND. */
export const ADJUSTED_PRICE_STEP = 0.001;
/** A re-adjustment smaller than this share of the price is not acted on. */
export const ADJUSTED_PRICE_RELATIVE_TOLERANCE = 0.0002;

/**
 * Whether the feed's adjusted price for a stored row is a different price, not
 * the same one rounded another way: more than one and a half rounding steps
 * apart AND more than 0.02% apart.
 *
 * Measured, 22 Dec 2026: four sessions (Jan, Apr, Sep, Dec 2026; 6,231 rows)
 * read twice some hours apart gave the same adClose to the last digit in every
 * row, so the noise to allow for is nil and both limits are margin. A fixed
 * 0.002 alone was the wrong shape: 0.5% of a 400-dong stock, and 0.002% of a
 * 100,000-dong one. A real event moves the price by far more than either limit
 * (the smallest cash dividends are a few tenths of a percent).
 */
export function adjustedPriceDiffers(stored: number, fresh: number): boolean {
  const gap = Math.abs(fresh - stored);
  if (!(gap > ADJUSTED_PRICE_STEP * 1.5)) return false;
  const base = Math.max(Math.abs(stored), Math.abs(fresh));
  return gap > base * ADJUSTED_PRICE_RELATIVE_TOLERANCE;
}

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
    if (adjustedPriceDiffers(row.adClose, freshAdClose)) {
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
