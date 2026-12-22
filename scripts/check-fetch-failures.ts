/**
 * Judges an equity fetch from its manifests (one per shard), summed, BEFORE
 * anything is imported. Rule and reasons: src/lib/market/fetch-failure-threshold.ts.
 * Reads files only; no database.
 *
 * Usage: npx tsx scripts/check-fetch-failures.ts <manifest.json> [<manifest.json> ...]
 *   env FETCH_ERRORED_MAX_PCT (default 5), FETCH_EMPTY_MAX_SYMBOLS (default 3)
 * Exit 0 within tolerance · 1 over it · 2 unreadable manifest or bad arguments.
 */
import { readFileSync } from "fs";
import {
  FETCH_EMPTY_MAX_SYMBOLS,
  FETCH_ERRORED_MAX_PCT,
  evaluateFetchFailures,
  sumManifestTotals,
  totalsFromManifest,
  type FetchManifestTotals,
} from "../src/lib/market/fetch-failure-threshold";

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    console.error(`[check-fetch-failures] ${name} must be a non-negative number (got ${raw}).`);
    process.exit(2);
  }
  return n;
}

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error("Usage: npx tsx scripts/check-fetch-failures.ts <manifest.json> [...]");
  process.exit(2);
}
const totals: FetchManifestTotals[] = [];
for (const p of paths) {
  let t: FetchManifestTotals | null = null;
  try {
    t = totalsFromManifest(JSON.parse(readFileSync(p, "utf-8")));
  } catch {
    t = null;
  }
  if (!t) {
    // An unreadable manifest is not "no failures".
    console.error(`[check-fetch-failures] cannot read fetch manifest ${p}.`);
    process.exit(2);
  }
  totals.push(t);
}
const sum = sumManifestTotals(totals);
const verdict = evaluateFetchFailures({
  ...sum,
  erroredMaxPct: envNumber("FETCH_ERRORED_MAX_PCT", FETCH_ERRORED_MAX_PCT),
  emptyMaxSymbols: envNumber("FETCH_EMPTY_MAX_SYMBOLS", FETCH_EMPTY_MAX_SYMBOLS),
});
console.error(`Equity fetch (${paths.length} shard file(s)): ${verdict.message}`);
process.exit(verdict.ok ? 0 : 1);
