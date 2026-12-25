/**
 * Check every symbol of market_daily_bars against the feed and reload the
 * adjusted prices of those the feed has re-adjusted. For use by hand: after a
 * history load, or when the daily import warned that it reloaded nothing.
 *
 *   npx tsx scripts/reconcile-market-bars.ts                  # dry run
 *   npx tsx scripts/reconcile-market-bars.ts --apply
 *   npx tsx scripts/reconcile-market-bars.ts --exact [--apply]
 *   ... --budget-seconds 1200   start nothing new after this long, and say what was left
 *
 * Without --apply nothing is written: it prints what it would reload.
 *
 * Default: for every symbol, one of the rows whose adjusted prices were read
 * longest ago is compared with the feed (a few requests). No ceiling on how
 * many symbols may be reloaded, unlike the daily import.
 *
 * --exact: every stored session is read again and compared row by row (one
 * request a session, 0.4 s apart: about three minutes for 300 sessions). It
 * also finds a row read on the very day of a corporate action before the feed
 * had re-adjusted, which the default cannot.
 *
 * It only ever changes ad_open, ad_high, ad_low, ad_close and adjusted_as_of,
 * for all stored dates of a symbol in one transaction. Raw prices, limits and
 * volumes are never written.
 *
 * Exit codes: 0 every check made and every re-adjusted symbol reloaded (in a dry
 * run: none found); 1 error, something was left undone, or a dry run found
 * re-adjusted symbols (named in the output and in a ::warning::).
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import {
  dryRunFoundReadjusted,
  reconcileIsClean,
  reconcileStoredAdjustments,
  reconcileWarnings,
} from "../src/lib/market/market-bars-reconcile";
import { arg, reconcileDeps, vnToday } from "./lib/market-bars-io";

const PAUSE_BETWEEN_REQUESTS_MS = 400;

async function main(): Promise<number> {
  const apply = process.argv.includes("--apply");
  const exact = process.argv.includes("--exact");
  const budget = arg("budget-seconds");
  if (budget !== undefined && !(Number(budget) > 0)) {
    console.error(`--budget-seconds must be a number of seconds, got "${budget}"`);
    return 1;
  }
  const stop = budget === undefined ? Number.POSITIVE_INFINITY : Date.now() + Number(budget) * 1000;
  console.error(`[reconcile-market-bars] database: ${describeDatabaseUrl()}`);
  console.error(
    `[reconcile-market-bars] mode: ${exact ? "exact (every stored session)" : "full (every symbol)"}, ` +
      (apply ? "APPLY (adjusted prices will be rewritten)" : "dry run (nothing is written)")
  );

  const now = new Date();
  const result = await reconcileStoredAdjustments(
    reconcileDeps(prisma, apply, { pauseMs: PAUSE_BETWEEN_REQUESTS_MS }),
    { mode: exact ? "exact" : "full", today: vnToday(now), outOfTime: () => Date.now() >= stop }
  );
  console.log(JSON.stringify(result, null, 2));
  for (const line of reconcileWarnings(result)) console.log(line);
  if (!apply) console.error("[reconcile-market-bars] dry run: nothing was written. Add --apply to write.");
  // A dry run that found something exits 1 too: the weekly check must show it.
  return reconcileIsClean(result) && !dryRunFoundReadjusted(result) ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
