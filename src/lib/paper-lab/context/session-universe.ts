/**
 * Which symbols the Paper Lab job looks at for a session.
 *
 * Two lists come out of it:
 * - `symbols`: every symbol that needs the session's bar: all symbols held in
 *   an open paper position, then the scan's candidates.
 * - `bundleSymbols`: the symbols an agent is handed a context bundle for: again
 *   all held symbols first, then the best-ranked candidates.
 *
 * Held symbols come first and are never cut. They used to come after the scan
 * candidates: with 15 or more candidates no agent was shown the positions it
 * was holding (so it could never decide to exit one), and past 40 symbols a
 * held position lost its bar and was not checked against its stop or target.
 */

/** Scan candidates kept, best rank first. */
export const PAPER_LAB_MAX_CANDIDATES = 30;
/** Candidates an agent gets a bundle for, on top of every held symbol. */
export const PAPER_LAB_CANDIDATE_BUNDLES = 15;

export type ComposedUniverse = {
  symbols: string[];
  heldSymbols: string[];
  candidateSymbols: string[];
  bundleSymbols: string[];
};

const normalize = (symbol: string) => symbol.trim().toUpperCase();

function unique(symbols: readonly string[]): string[] {
  return [...new Set(symbols.map(normalize).filter((s) => s.length > 0))];
}

/**
 * @param held       symbols of open positions, any order
 * @param candidates scan candidates, best first
 */
export function composeUniverse(input: {
  held: readonly string[];
  candidates: readonly string[];
}): ComposedUniverse {
  const heldSymbols = unique(input.held).sort();
  const heldSet = new Set(heldSymbols);
  const candidateSymbols = unique(input.candidates)
    .filter((s) => !heldSet.has(s))
    .slice(0, PAPER_LAB_MAX_CANDIDATES);
  return {
    symbols: [...heldSymbols, ...candidateSymbols],
    heldSymbols,
    candidateSymbols,
    bundleSymbols: [...heldSymbols, ...candidateSymbols.slice(0, PAPER_LAB_CANDIDATE_BUNDLES)],
  };
}
