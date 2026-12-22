/**
 * Decides whether an equity fetch lost too many symbols to import, and — with
 * the same numbers — how many symbols may lack a session's bar before the
 * session counts as not imported.
 *
 * Two kinds of loss, judged separately, summed over all shards of a run:
 *
 *  - EMPTY: every feed answered and none has bars for the symbol (delisted,
 *    suspended, not yet listed). A small ABSOLUTE allowance. One such symbol
 *    (BCR) as the only stale target failed the runs of 8, 12 and 16 Dec 2026
 *    under the old `failed / targets > 5%` rule.
 *  - ERRORED: the request still raised after the retry passes (network, feed
 *    down). A SHARE of the symbols this run had to fetch, with no minimum: a run
 *    with 3 targets tolerates none, because 3 errors out of 3 is a dead feed,
 *    not three dead symbols.
 *
 * Pure. Used by scripts/check-fetch-failures.ts and session-import-state.ts.
 */

export const FETCH_ERRORED_MAX_PCT = 5;
export const FETCH_EMPTY_MAX_SYMBOLS = 3;

export type FetchFailureInput = {
  /** Symbols the run had to fetch (all shards). */
  targets: number;
  /** Symbols whose request raised after retries. */
  errored: number;
  /** Symbols the feeds answered with no bars. */
  empty: number;
  erroredMaxPct?: number;
  emptyMaxSymbols?: number;
};

export type FetchFailureVerdict = {
  ok: boolean;
  erroredAllowed: number;
  emptyAllowed: number;
  message: string;
};

export function erroredAllowance(targets: number, erroredMaxPct = FETCH_ERRORED_MAX_PCT): number {
  return targets > 0 ? Math.floor((erroredMaxPct / 100) * targets) : 0;
}

export function evaluateFetchFailures(p: FetchFailureInput): FetchFailureVerdict {
  const emptyAllowed = p.emptyMaxSymbols ?? FETCH_EMPTY_MAX_SYMBOLS;
  const pct = p.erroredMaxPct ?? FETCH_ERRORED_MAX_PCT;
  const erroredAllowed = erroredAllowance(p.targets, pct);
  const problems: string[] = [];
  if (p.errored > erroredAllowed) {
    problems.push(
      `${p.errored} of ${p.targets} symbol(s) still errored after retries (allowed ${erroredAllowed}: ${pct}% of the symbols to fetch)`
    );
  }
  if (p.empty > emptyAllowed) {
    problems.push(`${p.empty} symbol(s) have no data at any feed (allowed ${emptyAllowed})`);
  }
  if (problems.length > 0) {
    return { ok: false, erroredAllowed, emptyAllowed, message: problems.join("; ") + "." };
  }
  const message =
    p.errored + p.empty === 0
      ? `all ${p.targets} symbol(s) fetched.`
      : `${p.errored} errored (allowed ${erroredAllowed}), ${p.empty} without data at any feed (allowed ${emptyAllowed}), of ${p.targets} symbol(s).`;
  return { ok: true, erroredAllowed, emptyAllowed, message };
}

/**
 * Largest number of universe symbols that may lack a session's bar after a run
 * that {@link evaluateFetchFailures} accepted: the empty allowance plus the
 * errored allowance of a full-universe fetch. Deriving it here keeps "the import
 * succeeded" and "the session is imported" from drifting apart.
 */
export function missingSymbolsAllowance(
  universeSize: number,
  erroredMaxPct = FETCH_ERRORED_MAX_PCT,
  emptyMaxSymbols = FETCH_EMPTY_MAX_SYMBOLS
): number {
  return emptyMaxSymbols + erroredAllowance(universeSize, erroredMaxPct);
}

/** Totals block of a `fetch_stock_bars.py --manifest` file. */
export type FetchManifestTotals = { targets: number; errored: number; empty: number };

/** Reads one manifest's totals; null when the shape is not the expected one. */
export function totalsFromManifest(doc: unknown): FetchManifestTotals | null {
  if (doc === null || typeof doc !== "object") return null;
  const t = (doc as { totals?: unknown }).totals;
  if (t === null || typeof t !== "object") return null;
  const o = t as Record<string, unknown>;
  const int = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);
  const targets = int(o.symbolsRequested);
  const errored = int(o.symbolsErrored);
  const empty = int(o.symbolsEmpty);
  if (targets == null || errored == null || empty == null) return null;
  return { targets, errored, empty };
}

export function sumManifestTotals(all: readonly FetchManifestTotals[]): FetchManifestTotals {
  return all.reduce(
    (a, b) => ({ targets: a.targets + b.targets, errored: a.errored + b.errored, empty: a.empty + b.empty }),
    { targets: 0, errored: 0, empty: 0 }
  );
}
