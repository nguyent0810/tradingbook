/**
 * Plans which `StockSymbol.exchange` values to fill from a provider listing.
 *
 * Only EMPTY values are ever filled: a stored board is never overwritten, it is
 * only reported when the listing disagrees. A symbol the listing does not place
 * on a board (delisted, missing, not a share) is left empty rather than guessed.
 */
export type ListingRow = { symbol: string; exchange: string; type: string };
export type StoredSymbol = { symbol: string; exchange: string | null };
export type Board = "HOSE" | "HNX" | "UPCOM";

/** Provider board codes. VCI calls HOSE "HSX". */
const BOARD_BY_CODE: Record<string, Board> = { HSX: "HOSE", HOSE: "HOSE", HNX: "HNX", UPCOM: "UPCOM" };

export type ExchangeBackfillPlan = {
  /** Symbols to fill, by the board to write. */
  fill: Record<Board, string[]>;
  /**
   * Empty symbols the listing puts on HNX, left empty unless HNX is included.
   * HNX-listed shares move to HOSE on 2026-12-28 and an unknown board already
   * means HOSE rules, so writing "HNX" days before the move would be wrong after it.
   */
  skippedHnx: string[];
  /** Empty symbols with no board in the listing (delisted, missing, not a share). */
  noBoard: string[];
  /** Stored board differs from the listing. Reported only, never changed. */
  mismatched: { symbol: string; stored: string; listed: Board }[];
  alreadySet: number;
};

export function planExchangeBackfill(
  stored: readonly StoredSymbol[],
  listing: readonly ListingRow[],
  opts: { includeHnx?: boolean } = {}
): ExchangeBackfillPlan {
  const listed = new Map<string, Board>();
  for (const row of listing) {
    if (row.type.toUpperCase() !== "STOCK") continue;
    const board = BOARD_BY_CODE[row.exchange.toUpperCase()];
    if (board) listed.set(row.symbol.toUpperCase(), board);
  }

  const plan: ExchangeBackfillPlan = {
    fill: { HOSE: [], HNX: [], UPCOM: [] },
    skippedHnx: [],
    noBoard: [],
    mismatched: [],
    alreadySet: 0,
  };
  for (const s of stored) {
    const board = listed.get(s.symbol.toUpperCase());
    // Compared untrimmed, exactly as the write guards see it: only NULL and ""
    // are empty, and a mismatch carries the stored value verbatim.
    const current = s.exchange ?? "";
    if (current !== "") {
      plan.alreadySet += 1;
      if (board && BOARD_BY_CODE[current.trim().toUpperCase()] !== board) {
        plan.mismatched.push({ symbol: s.symbol, stored: current, listed: board });
      }
      continue;
    }
    if (!board) plan.noBoard.push(s.symbol);
    else if (board === "HNX" && !opts.includeHnx) plan.skippedHnx.push(s.symbol);
    else plan.fill[board].push(s.symbol);
  }
  return plan;
}
