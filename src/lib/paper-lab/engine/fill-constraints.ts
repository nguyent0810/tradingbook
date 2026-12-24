/**
 * What a session's real trading allows a paper order to do.
 *
 * These are limits on FILLS, not on which symbols an agent may look at:
 * - a buy is not filled in a session that closed at the ceiling price (the
 *   book is all buyers there);
 * - a sell is not filled in a session that closed at the floor price;
 * - an order larger than a tenth of the session's order-matched volume is not
 *   filled. It is refused whole, never cut down, so that a filled order is
 *   always the order the agent placed.
 *
 * A bar that carries no ceiling, floor or volume (a caller that only has
 * low/high/close) is not limited by the missing figure.
 */

/** A session's bar as the engine needs it. Prices in thousands of VND, as traded. */
export type SessionBar = {
  /**
   * The session's opening price. With it, a stop the session opened below is
   * filled at the open (not at the stop, a price that never traded), and a
   * target the session opened above is filled at the open. Without it (a caller
   * that only has low/high/close) both fill at their own level, as before.
   */
  open?: number | null;
  low: number;
  high: number;
  close: number;
  ceilingKvnd?: number | null;
  floorKvnd?: number | null;
  /** Order-matched shares of the session (negotiated deals not counted). */
  matchedVolume?: number | null;
};

/** Largest share of a session's order-matched volume one paper order may be. */
export const PAPER_MAX_SHARE_OF_SESSION_VOLUME = 0.1;

export type FillBlock = "at_ceiling" | "at_floor" | "exceeds_volume_cap";

/** Prices are quoted to 0.01 (thousand VND) at the finest. */
const PRICE_EPSILON = 0.001;

function overVolumeCap(bar: SessionBar, quantity: number): boolean {
  return bar.matchedVolume != null && quantity > bar.matchedVolume * PAPER_MAX_SHARE_OF_SESSION_VOLUME;
}

export function buyFillBlock(bar: SessionBar, quantity: number): FillBlock | null {
  if (bar.ceilingKvnd != null && bar.close >= bar.ceilingKvnd - PRICE_EPSILON) return "at_ceiling";
  if (overVolumeCap(bar, quantity)) return "exceeds_volume_cap";
  return null;
}

export function sellFillBlock(bar: SessionBar, quantity: number): FillBlock | null {
  if (bar.floorKvnd != null && bar.close <= bar.floorKvnd + PRICE_EPSILON) return "at_floor";
  if (overVolumeCap(bar, quantity)) return "exceeds_volume_cap";
  return null;
}

/** The reason as stored on a rejected order: the fixed code first, then the figures. */
export function describeFillBlock(block: FillBlock, bar: SessionBar, quantity: number): string {
  switch (block) {
    case "at_ceiling":
      return `at_ceiling: the session closed at its ceiling price ${bar.ceilingKvnd}; a buy is not filled`;
    case "at_floor":
      return `at_floor: the session closed at its floor price ${bar.floorKvnd}; a sell is not filled`;
    case "exceeds_volume_cap":
      return `exceeds_volume_cap: ${quantity} shares is more than ${PAPER_MAX_SHARE_OF_SESSION_VOLUME * 100}% of the session's matched volume ${bar.matchedVolume}`;
  }
}

/**
 * Whether the session could have filled a buy of `notionalVnd`: it did not
 * close at the ceiling, and a tenth of its matched value covers the order.
 * Used to choose what an agent is shown; the order itself is still checked by
 * {@link buyFillBlock} with its real quantity.
 */
export function sessionCouldFillBuy(bar: SessionBar, notionalVnd: number): boolean {
  if (bar.ceilingKvnd != null && bar.close >= bar.ceilingKvnd - PRICE_EPSILON) return false;
  if (bar.matchedVolume == null) return true;
  return bar.matchedVolume * bar.close * 1000 * PAPER_MAX_SHARE_OF_SESSION_VOLUME >= notionalVnd;
}
