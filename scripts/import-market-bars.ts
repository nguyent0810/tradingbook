/**
 * Store one settled session of whole-market daily bars (HOSE, HNX, UPCOM) from
 * VNDirect finfo into market_daily_bars, together with any of the ten trading
 * sessions before it that the table has no row for (a session an earlier run
 * missed), oldest first; then bring the adjusted prices of any
 * symbol the feed has re-adjusted back onto one basis (whenever that happened:
 * the check is on what is stored, see src/lib/market/market-bars-reconcile.ts).
 *
 *   npx tsx scripts/import-market-bars.ts --session-date 2026-12-22
 *       [--budget-seconds 240] [--deadline-epoch 1798000000]
 *
 * With a budget or a deadline (unix seconds; the earlier of the two counts) the
 * run starts nothing new once the time is up: no further session is fetched and
 * no further symbol reloaded. What is being written is finished. The rest is
 * named in a ::warning:: and done by the next run, which starts from what is
 * stored.
 *
 * It writes market_daily_bars only. It never touches stock_daily_bars and never
 * creates a stock_symbols row. Rows already stored for the session are left as
 * they are; a second run adds only what is missing.
 *
 * Exit codes:
 *   0  session stored (or already stored) and adjustments reconciled
 *   3  nothing storable for the session (still open, no rows, too few traded);
 *      prints `refusal=<reason>`
 *   1  request or database error, a changed response format, or an adjustment
 *      check that was not completed (a session that could not be read again, a
 *      symbol that could not be reloaded, too many symbols at once), or an
 *      earlier session that is still missing. What could be stored is stored;
 *      the next run tries the rest again.
 */
import "./load-env";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import {
  importRecentMarketBarSessions,
  importWarnings,
  sessionsLeftMissing,
} from "../src/lib/market/market-bars-import";
import {
  reconcileIsClean,
  reconcileStoredAdjustments,
  reconcileWarnings,
} from "../src/lib/market/market-bars-reconcile";
import { arg, importDeps, reconcileDeps, vnToday } from "./lib/market-bars-io";

/** The instant (ms) after which nothing new is started; Infinity when neither option is given. */
function stopAt(startedMs: number): number {
  const number = (name: string): number | null => {
    const raw = arg(name);
    if (raw === undefined) return null;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number of seconds, got "${raw}"`);
    return n;
  };
  const budget = number("budget-seconds");
  const deadline = number("deadline-epoch");
  return Math.min(
    budget === null ? Number.POSITIVE_INFINITY : startedMs + budget * 1000,
    deadline === null ? Number.POSITIVE_INFINITY : deadline * 1000
  );
}

async function main(): Promise<number> {
  const session = arg("session-date");
  if (!session) {
    console.error("usage: import-market-bars.ts --session-date YYYY-MM-DD [--budget-seconds N] [--deadline-epoch UNIX]");
    return 1;
  }
  const stop = stopAt(Date.now());
  const outOfTime = () => Date.now() >= stop;
  console.error(`[import-market-bars] database: ${describeDatabaseUrl()}`);

  // The session of this run, and before it any recent session the table lacks.
  const imported = await importRecentMarketBarSessions(importDeps(prisma, { outOfTime }), { session });
  const { target } = imported;
  for (const line of importWarnings(imported)) console.log(line);
  if (target.outcome === "failed") throw new Error(`${session}: ${target.error}`);
  if (target.outcome === "out_of_time") {
    // Already named in the warning above; the next run loads it.
    console.log(JSON.stringify({ session, target, caughtUp: imported.caughtUp }, null, 2));
    return 1;
  }
  if (target.outcome === "refused") {
    console.log(JSON.stringify({ session, caughtUp: imported.caughtUp }, null, 2));
    console.error(`Not stored: ${target.detail}`);
    console.log(`refusal=${target.refusal}`);
    return 3;
  }

  // For every symbol of the newest session, the rows whose adjusted prices
  // were read longest ago are compared with the feed; a symbol the feed has
  // re-adjusted since is reloaded whole. It looks at what is stored, so a check
  // an earlier run could not make is made by this one.
  const checkedAt = new Date();
  const reconciled = await reconcileStoredAdjustments(reconcileDeps(prisma, true), {
    mode: "daily",
    today: vnToday(checkedAt),
    outOfTime,
  });

  console.log(JSON.stringify({ session, target, caughtUp: imported.caughtUp, adjustments: reconciled }, null, 2));

  // This step may fail without failing the workflow, so what it left undone is
  // also printed as annotations, with the symbols named.
  for (const line of reconcileWarnings(reconciled)) console.log(line);
  return reconcileIsClean(reconciled) && sessionsLeftMissing(imported).length === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    const message = e instanceof Error ? e.message : String(e);
    console.error(message);
    // The step may fail without failing the workflow: leave a visible trace.
    console.log(`::warning title=market_daily_bars import::not completed: ${message.replace(/\s+/g, " ").slice(0, 400)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
