/**
 * Exchange rules for Vietnamese equities: which board a symbol trades on, the
 * tick it must be quoted in, the price band of the next session and the board
 * lot. Every price shown in a trade suggestion goes through here, so that each
 * one can be typed into a broker app as-is.
 *
 * Prices are in kVND, the app's unit (see src/lib/position-sizing.ts).
 * Arithmetic is done in whole VND so ticks never drift through floating-point
 * error.
 *
 * The tick table is deliberately the one in scanner/stop-feasibility, which is a
 * frozen classifier file (PROSPECTIVE-REGISTRY-PLAN.md §14): suggestions quote
 * the same ticks the classifier judged stops against. A tick-table fix there is
 * therefore a new classifier version, not an edit.
 */
import { roundDownToBoardLotShares } from "@/lib/paper-lab/engine/board-lot";
import { tickSizeVnd, type Board } from "@/lib/scanner/stop-feasibility";

export type Exchange = Board;

export type ResolvedExchange = {
  exchange: Exchange;
  /**
   * True when the symbol has no board on record and HOSE rules were assumed.
   * `exchange` is NULL for most symbols in this database, so callers should
   * surface this rather than present HOSE ticks and bands as certain.
   */
  assumed: boolean;
  /**
   * Set (with `assumed`) for a stored-HNX symbol in its first HOSE session, whose
   * band is not yet known — see {@link HNX_TRANSFER_FIRST_HOSE_SESSION}.
   */
  hnxTransferFirstSession?: true;
};

/**
 * HNX → HOSE transfer (Circular 139/2025/TT-BTC): every share LISTED on HNX trades
 * its last HNX session on 2026-12-23, is suspended 24–25/12 and trades on HOSE from
 * 2026-12-28. UPCoM is not part of it. A stored "HNX" therefore means HOSE rules for
 * any session from {@link HNX_TRANSFER_FIRST_DAY} on.
 *
 * The band of the first HOSE session was not announced when this was written (±7%
 * as for SHB in 2021; ±10% and ±20% have also been reported), so through
 * {@link HNX_TRANSFER_FIRST_HOSE_SESSION} the result is marked `assumed`: callers
 * then show no limit prices rather than guess them.
 */
export const HNX_LAST_SESSION = "2026-12-23";
export const HNX_TRANSFER_FIRST_DAY = "2026-12-24";
export const HNX_TRANSFER_FIRST_HOSE_SESSION = "2026-12-28";
/** From this day a stored-HNX suggestion warns about the transfer and the suspension. */
export const HNX_TRANSFER_NOTICE_FROM = "2026-12-14";

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Vietnam calendar day (YYYY-MM-DD) of an instant. */
export function vnDay(d: Date): string {
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Board rules for `raw` (`StockSymbol.exchange` as stored) in the session of `asOf`
 * (Vietnam calendar day; defaults to now). Pass the session being priced — for a
 * next-session band, the day after the latest bar — so results are reproducible.
 */
export function resolveExchange(raw: string | null, asOf: Date = new Date()): ResolvedExchange {
  const upper = (raw ?? "").toUpperCase();
  if (upper === "HNX") {
    const day = vnDay(asOf);
    if (day >= HNX_TRANSFER_FIRST_DAY) {
      return day <= HNX_TRANSFER_FIRST_HOSE_SESSION
        ? { exchange: "HOSE", assumed: true, hnxTransferFirstSession: true }
        : { exchange: "HOSE", assumed: false };
    }
    return { exchange: "HNX", assumed: false };
  }
  if (upper === "HOSE" || upper === "UPCOM") {
    return { exchange: upper, assumed: false };
  }
  return { exchange: "HOSE", assumed: true };
}

/** True when a stored-HNX symbol's session `asOf` falls in the transfer notice window. */
export function isInHnxTransferWindow(raw: string | null, asOf: Date): boolean {
  if ((raw ?? "").toUpperCase() !== "HNX") return false;
  const day = vnDay(asOf);
  return day >= HNX_TRANSFER_NOTICE_FROM && day <= HNX_TRANSFER_FIRST_HOSE_SESSION;
}

/**
 * kVND -> whole VND, shedding float noise such as 23.4 + 0.05 = 23.450000000000003.
 * A price that is not a positive finite number has no tick and no band, so it
 * is rejected rather than turned into a non-quotable 0 or NaN.
 */
function toVnd(priceKvnd: number): number {
  if (!Number.isFinite(priceKvnd) || priceKvnd <= 0) {
    throw new RangeError(`Not a price: ${priceKvnd}`);
  }
  return Math.round(priceKvnd * 1000 * 1000) / 1000;
}

/** The exchange's tick at this price, in kVND. */
export function tickSize(priceKvnd: number, exchange: Exchange): number {
  return tickSizeVnd(toVnd(priceKvnd), exchange) / 1000;
}

export type SnapDirection = "nearest" | "down" | "up";

/**
 * Snap a price to the exchange's tick. Stops snap `down`, so rounding never
 * tightens them; the tick is the one of the price's own bracket. Brackets nest
 * (10đ divides 50đ divides 100đ, and 10.000đ / 50.000đ are multiples of all of
 * them), so a result that crosses a bracket edge is still a valid quote.
 */
export function snapToTick(priceKvnd: number, exchange: Exchange, direction: SnapDirection): number {
  const vnd = toVnd(priceKvnd);
  const tick = tickSizeVnd(vnd, exchange);
  const steps = vnd / tick;
  const snapped =
    direction === "down" ? Math.floor(steps) : direction === "up" ? Math.ceil(steps) : Math.round(steps);
  // One tick is the smallest quotable price; a price below it never snaps to 0.
  return (Math.max(1, snapped) * tick) / 1000;
}

const BAND_PCT: Record<Exchange, number> = { HOSE: 7, HNX: 10, UPCOM: 15 };

/** Daily price band of an exchange, in percent of the reference price. */
export function bandPct(exchange: Exchange): number {
  return BAND_PCT[exchange];
}

export type SessionBand = {
  bandPct: number;
  /** Lowest quotable price of the session: ref × (1 − band), rounded UP to the tick. */
  floor: number;
  /** Highest quotable price of the session: ref × (1 + band), rounded DOWN to the tick. */
  ceiling: number;
};

/**
 * Price band of the session whose reference price is `refKvnd` (normally the
 * previous close). Per the HOSE trading rules, a limit that rounds onto the
 * reference moves one tick away from it; only very low prices, where the band
 * is narrower than a tick, hit this.
 */
export function sessionBand(refKvnd: number, exchange: Exchange): SessionBand {
  const pct = bandPct(exchange);
  // Callers must pass the MOST RECENT session's close. Back-adjustment rewrites
  // only bars before a corporate action, so that close is the raw traded price
  // and equals the exchange's reference; an older stored close is synthetic and
  // must not be used here. Snapping to the nearest tick only absorbs storage
  // noise on that raw close.
  const ref = snapToTick(refKvnd, exchange, "nearest");
  const refVnd = toVnd(ref);
  const tickVnd = tickSizeVnd(refVnd, exchange);
  if (refVnd <= tickVnd) {
    throw new RangeError(`Reference ${refKvnd} has no quotable price below it on ${exchange}`);
  }
  let floorVnd = toVnd(snapToTick(ref * (1 - pct / 100), exchange, "up"));
  let ceilingVnd = toVnd(snapToTick(ref * (1 + pct / 100), exchange, "down"));
  if (ceilingVnd <= refVnd) ceilingVnd = refVnd + tickVnd;
  if (floorVnd >= refVnd) floorVnd = Math.max(tickVnd, refVnd - tickVnd);
  return { bandPct: pct, floor: floorVnd / 1000, ceiling: ceilingVnd / 1000 };
}

/** Pull a price inside the session band; an out-of-band price becomes the band edge. */
export function clipToBand(priceKvnd: number, band: SessionBand): number {
  return Math.min(band.ceiling, Math.max(band.floor, priceKvnd));
}

/**
 * Round a share count down to the 100-share board lot. Anything below one lot,
 * or not a positive number, is 0: a suggestion must never round a size up.
 */
export function roundDownToLot(shares: number): number {
  const lot = roundDownToBoardLotShares(shares);
  return lot.ok ? lot.quantity : 0;
}
