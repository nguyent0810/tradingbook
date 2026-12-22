#!/usr/bin/env node
/**
 * Decides whether a scheduled (fallback) run of "Production bar import" should
 * cancel itself. Dependency-free on purpose: the workflow runs it with the
 * runner's own Node before `npm ci`.
 *
 * Rule — session-based, not age-based. The trading day's import window opens at
 * 09:00 UTC (16:00 ICT, after the 15:00 ICT close). The fallback is redundant
 * only when a successful run was CREATED at or after the most recent 09:00 UTC:
 * such a run started after that session closed, so it imported that session.
 *
 * An age rule ("a success in the last N hours") is wrong: yesterday's import can
 * finish late (GitHub delayed it), and today's fallback would then see a recent
 * success and cancel although today's session was never imported.
 *
 * Late fallback, by case (W = most recent 09:00 UTC before the fallback starts):
 *  - starts after W, primary run created after W succeeded      -> cancel
 *  - starts after W, nothing succeeded since W                  -> run
 *  - delayed into the next day but before the next 09:00 UTC    -> W is still
 *    yesterday's window, so the two cases above apply unchanged. If it runs, the
 *    importers' unsettled-bar guard keeps the in-progress session out.
 *  - delayed past the next 09:00 UTC (> ~21.7 h late)           -> W is the new
 *    day's window; it runs unless that day's run already succeeded. It may then
 *    overlap that day's primary run: the workflow's concurrency group serialises
 *    them and the second finds nothing stale.
 *
 * Usage: node scripts/lib/fallback-gate.mjs <runs.json>
 *   runs.json: output of `gh run list --status success --json createdAt`.
 * Prints `cancel=true|false` (append to $GITHUB_OUTPUT) and a reason on stderr.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Hour (UTC) at which a trading day's import window opens: 16:00 ICT. */
export const IMPORT_WINDOW_OPEN_UTC_HOUR = 9;

/** The most recent window opening at or before `now`. */
export function importWindowStart(now) {
  const open = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), IMPORT_WINDOW_OPEN_UTC_HOUR)
  );
  if (open.getTime() > now.getTime()) open.setUTCDate(open.getUTCDate() - 1);
  return open;
}

/**
 * @param {Date} now
 * @param {unknown} runs  parsed `gh run list --status success --json createdAt`
 * @returns {{cancel: boolean, windowStart: string, reason: string}}
 */
export function decideFallback(now, runs) {
  const start = importWindowStart(now);
  const windowStart = start.toISOString();
  if (!Array.isArray(runs)) {
    return { cancel: false, windowStart, reason: "run list unreadable: running the fallback import" };
  }
  const hit = runs
    .map((r) => (r && typeof r === "object" ? Date.parse(String(r.createdAt)) : NaN))
    .filter((t) => Number.isFinite(t) && t >= start.getTime() && t <= now.getTime())
    .sort((a, b) => a - b)[0];
  if (hit === undefined) {
    return { cancel: false, windowStart, reason: `no successful run created since ${windowStart}` };
  }
  return {
    cancel: true,
    windowStart,
    reason: `a successful run created at ${new Date(hit).toISOString()} already covers the window opened ${windowStart}`,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let runs = null;
  try {
    runs = JSON.parse(readFileSync(process.argv[2], "utf8"));
  } catch {
    runs = null;
  }
  const d = decideFallback(new Date(), runs);
  console.error(d.reason);
  console.log(`cancel=${d.cancel}`);
}
