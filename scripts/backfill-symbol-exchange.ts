/**
 * Fill empty `StockSymbol.exchange` values from the VCI listing.
 *
 * DRY RUN unless `--apply`. Only empty values are filled; a stored board is
 * never overwritten. HNX-listed symbols are always left empty: they move to
 * HOSE on 2026-12-28, so re-run after that and they fill as HOSE.
 *
 * The board feeds tick sizes and price bands in trade suggestions and in the
 * prospective recorder, so applying this changes those inputs from the next
 * session on. Record the date in the research log when you apply it.
 *
 * Usage:
 *   npx tsx scripts/backfill-symbol-exchange.ts
 *   SMOKE_DATABASE=production npx tsx scripts/backfill-symbol-exchange.ts
 *   SMOKE_DATABASE=production npx tsx scripts/backfill-symbol-exchange.ts --apply
 *
 * `--fix=AAA,VND` also overwrites the stored board of the NAMED symbols with the
 * listing's, and only where the two differ. Nothing else is ever overwritten.
 */
import { spawnSync } from "child_process";
import { existsSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { describeDatabaseUrl } from "./load-env";
import { prisma } from "../src/lib/prisma";
import { planExchangeBackfill, type Board, type ListingRow } from "../src/lib/market/exchange-backfill";

const LIST_SCRIPT = join(process.cwd(), "scripts", "list_vn_exchanges.py");
const TMP_OUT = join(process.cwd(), "data", "vn-exchanges.tmp.json");

function loadListing(): ListingRow[] {
  const py = process.platform === "win32" ? "python" : "python3";
  const r = spawnSync(py, [LIST_SCRIPT, "--output", TMP_OUT], {
    encoding: "utf-8",
    timeout: 120_000,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    if (r.status !== 0 || !existsSync(TMP_OUT)) {
      throw new Error(`Listing unavailable: ${(r.stderr ?? "").trim().split(/\r?\n/).slice(-3).join(" | ")}`);
    }
    const rows = JSON.parse(readFileSync(TMP_OUT, "utf-8")) as ListingRow[];
    if (!Array.isArray(rows) || rows.length < 1000) {
      throw new Error(`Listing looks incomplete (${Array.isArray(rows) ? rows.length : 0} rows); nothing written.`);
    }
    return rows;
  } finally {
    if (existsSync(TMP_OUT)) unlinkSync(TMP_OUT);
  }
}

const sample = (xs: string[]) => (xs.length > 12 ? `${xs.slice(0, 12).join(" ")} … (+${xs.length - 12})` : xs.join(" "));

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const apply = argv.includes("--apply");
  const fixArg = argv.find((a) => a.startsWith("--fix="));
  const fixNames = new Set(
    (fixArg ? fixArg.slice("--fix=".length) : "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean)
  );

  console.error("backfill-symbol-exchange.ts → DATABASE_URL:", describeDatabaseUrl());
  const listing = loadListing();
  const stored = await prisma.stockSymbol.findMany({
    select: { symbol: true, exchange: true, active: true },
    orderBy: { symbol: "asc" },
  });
  const plan = planExchangeBackfill(stored, listing);
  const active = new Set(stored.filter((s) => s.active).map((s) => s.symbol));
  const activeN = (xs: string[]) => xs.filter((s) => active.has(s)).length;

  console.log(`Symbols in DB: ${stored.length} (${active.size} active); board already set: ${plan.alreadySet}`);
  for (const board of ["HOSE", "UPCOM"] as Board[]) {
    const xs = plan.fill[board];
    console.log(`Fill ${board}: ${xs.length} (${activeN(xs)} active)  ${sample(xs)}`);
  }
  console.log(`Left empty, HNX until the HOSE move: ${plan.skippedHnx.length} (${activeN(plan.skippedHnx)} active)  ${sample(plan.skippedHnx)}`);
  console.log(`Left empty, no board in listing: ${plan.noBoard.length} (${activeN(plan.noBoard)} active)  ${sample(plan.noBoard)}`);
  console.log(`Stored board differs from listing (not changed): ${plan.mismatched.length}`);
  for (const m of plan.mismatched) console.log(`  ${m.symbol}: stored ${m.stored}, listing ${m.listed}`);

  const fixes = plan.mismatched.filter((m) => fixNames.has(m.symbol.toUpperCase()));
  const unknownFixes = [...fixNames].filter((n) => !fixes.some((m) => m.symbol.toUpperCase() === n));
  if (unknownFixes.length > 0) {
    throw new Error(`--fix names symbols whose stored board does not differ from the listing: ${unknownFixes.join(", ")}`);
  }
  for (const m of fixes) console.log(`Overwrite ${m.symbol}: ${m.stored} -> ${m.listed}`);

  if (!apply) {
    console.log("\nDRY RUN: nothing written. Re-run with --apply to write.");
    return;
  }
  let written = 0;
  for (const board of ["HOSE", "UPCOM"] as Board[]) {
    const symbols = plan.fill[board];
    if (symbols.length === 0) continue;
    // The `exchange` guard keeps a concurrent write from being overwritten.
    const res = await prisma.stockSymbol.updateMany({
      where: { symbol: { in: symbols }, OR: [{ exchange: null }, { exchange: "" }] },
      data: { exchange: board },
    });
    written += res.count;
  }
  for (const m of fixes) {
    // Guarded on the value that was read, so a concurrent change is left alone.
    const res = await prisma.stockSymbol.updateMany({
      where: { symbol: m.symbol, exchange: m.stored },
      data: { exchange: m.listed },
    });
    written += res.count;
  }
  console.log(`\nAPPLIED: ${written} symbols updated.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
