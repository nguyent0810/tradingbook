/**
 * Import a file written by scripts/fetch-foreign-finfo.ts into
 * foreign_trade_daily, for the symbols of the import universe.
 *
 *   npx tsx scripts/import-foreign-finfo.ts <file> --symbols-file <universe.json> --expect-session 2026-12-21
 *
 * Writes only rows for symbols that already exist; never creates a symbol.
 * A session the feed has no data for is refused: nothing is written.
 *
 * Exit codes:
 *   0  rows written
 *   3  refused (session open, no rows, or the whole feed zero); prints `refusal=<reason>`
 *   1  bad file or database error
 */
import "./load-env";
import { readFileSync } from "node:fs";
import { prisma } from "../src/lib/prisma";
import {
  FinfoImportRefused,
  parseFinfoForeignFile,
  parseSymbolsFile,
  planFinfoImport,
} from "../src/lib/market/foreign-finfo-import";

function arg(name: string): string | undefined {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<number> {
  // The file is the first argument; the flags follow it.
  const first = process.argv[2];
  const path = first && !first.startsWith("--") ? first : undefined;
  const symbolsPath = arg("symbols-file");
  if (!path || !symbolsPath) {
    console.error("usage: import-foreign-finfo.ts <file> --symbols-file <universe.json> [--expect-session YYYY-MM-DD]");
    return 1;
  }

  const file = parseFinfoForeignFile(JSON.parse(readFileSync(path, "utf-8")));
  const wanted = parseSymbolsFile(JSON.parse(readFileSync(symbolsPath, "utf-8")));
  const known = await prisma.stockSymbol.findMany({
    where: { symbol: { in: wanted } },
    select: { id: true, symbol: true },
  });

  let plan;
  try {
    plan = planFinfoImport({
      file,
      wanted,
      symbolIds: new Map(known.map((s) => [s.symbol.trim().toUpperCase(), s.id])),
      now: new Date(),
      expectSession: arg("expect-session"),
    });
  } catch (error) {
    if (error instanceof FinfoImportRefused) {
      console.error(error.message);
      console.log(`refusal=${error.refusal}`);
      return 3;
    }
    throw error;
  }

  for (const row of plan.rows) {
    const figures = {
      buyVolume: row.buyVolume,
      sellVolume: row.sellVolume,
      netVolume: row.netVolume,
      buyValueVnd: row.buyValueVnd,
      sellValueVnd: row.sellValueVnd,
      netValueVnd: row.netValueVnd,
      source: row.source,
      captureMethod: row.captureMethod,
      capturedAt: row.capturedAt,
      dataQuality: row.dataQuality,
    };
    await prisma.foreignTradeDaily.upsert({
      where: { symbolId_sessionDate: { symbolId: row.symbolId, sessionDate: row.sessionDate } },
      create: { symbolId: row.symbolId, sessionDate: row.sessionDate, ...figures },
      update: figures,
    });
  }

  console.error("=== import-foreign-finfo summary ===");
  console.error(
    JSON.stringify(
      {
        sessionDate: plan.sessionDate,
        symbolsWanted: wanted.length,
        rowsUpserted: plan.rows.length,
        qualityCounts: plan.qualityCounts,
        activeHoseInstruments: plan.activeHoseInstruments,
        missingFromSource: plan.missingFromSource,
        unknownSymbols: plan.unknownSymbols,
      },
      null,
      2
    )
  );
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
