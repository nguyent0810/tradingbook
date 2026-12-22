#!/usr/bin/env node
/**
 * Decides whether an equity fetch lost too many symbols to import.
 *
 * The old rule was `failed / targets > 5%` with the fetch's own target list as
 * the denominator. In stale-only mode that list can be tiny: on 2026-12-08,
 * 12-12 and 12-16 the only stale symbol was BCR, the feeds had no bars for it,
 * 1/1 = 100% > 5%, and the whole run failed — no daily scan, no prospective
 * record for the session — over one symbol with nothing to fetch.
 *
 * New rule: the tolerance is a share of the UNIVERSE (per shard), never less
 * than a small absolute allowance:
 *   allowed = max(minAllowed, floor(pct% of max(targets, universe / shards)))
 *   fail when failed > allowed
 * A full-universe fetch behaves as before (targets == universe).
 *
 * Dependency-free so the workflow's shell wrapper can call it with plain node.
 * Usage: node scripts/lib/fetch-failure-threshold.mjs \
 *          --failed=N --targets=N [--universe=N] [--shards=1] [--pct=5] [--min-allowed=3]
 * Exit 0 within tolerance, 1 over it, 2 on bad arguments.
 */
import { pathToFileURL } from "node:url";

export const DEFAULT_FAIL_PCT = 5;
export const DEFAULT_MIN_ALLOWED = 3;

/**
 * @param {{failed: number, targets: number, universe?: number|null, shards?: number, pct?: number, minAllowed?: number}} p
 * @returns {{ok: boolean, allowed: number, basis: number, message: string}}
 */
export function evaluateFetchFailures(p) {
  const pct = p.pct ?? DEFAULT_FAIL_PCT;
  const minAllowed = p.minAllowed ?? DEFAULT_MIN_ALLOWED;
  const shards = p.shards && p.shards > 0 ? p.shards : 1;
  const perShardUniverse = p.universe && p.universe > 0 ? Math.ceil(p.universe / shards) : 0;
  const basis = Math.max(p.targets, perShardUniverse);
  const allowed = Math.max(minAllowed, Math.floor((pct / 100) * basis));
  // Nothing fetched at all is never acceptable for a list larger than the allowance:
  // that is a dead feed, not a few missing symbols.
  const nothingFetched = p.targets > minAllowed && p.failed >= p.targets;
  const ok = p.failed <= allowed && !nothingFetched;
  const message = ok
    ? p.failed > 0
      ? `${p.failed} of ${p.targets} symbol(s) without data: within the allowance of ${allowed} (${pct}% of ${basis}, at least ${minAllowed}).`
      : `all ${p.targets} symbol(s) fetched.`
    : nothingFetched
      ? `none of the ${p.targets} symbol(s) returned data: the feed looks down.`
      : `${p.failed} of ${p.targets} symbol(s) without data exceeds the allowance of ${allowed} (${pct}% of ${basis}, at least ${minAllowed}).`;
  return { ok, allowed, basis, message };
}

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(a);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = parseArgs(process.argv.slice(2));
  const num = (v) => (v === undefined || v === "" || v === "None" || v === "null" ? null : Number(v));
  const failed = num(a.failed);
  const targets = num(a.targets);
  if (!Number.isInteger(failed) || !Number.isInteger(targets) || failed < 0 || targets < 0) {
    console.error("fetch-failure-threshold: --failed and --targets must be non-negative integers.");
    process.exit(2);
  }
  const universe = num(a.universe);
  const r = evaluateFetchFailures({
    failed,
    targets,
    universe: Number.isFinite(universe) ? universe : null,
    shards: num(a.shards) ?? 1,
    pct: num(a.pct) ?? DEFAULT_FAIL_PCT,
    minAllowed: num(a["min-allowed"]) ?? DEFAULT_MIN_ALLOWED,
  });
  console.error(`Fetch failures: ${r.message}`);
  process.exit(r.ok ? 0 : 1);
}
