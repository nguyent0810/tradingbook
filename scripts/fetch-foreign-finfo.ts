/**
 * Fetch one settled session of foreign trading from VNDirect finfo and write it
 * as JSON for the importer. Reads nothing from the database and writes none.
 *
 *   npx tsx scripts/fetch-foreign-finfo.ts --session-date 2026-12-21 --output data/foreign-finfo.json
 *
 * Exit codes:
 *   0  file written
 *   3  the source has nothing storable for the session (still open, no rows,
 *      or every row zero). Prints `refusal=<reason>`; no file is written.
 *   1  request failed after retries, or the response format changed
 *
 * See src/lib/market/foreign-finfo.ts for what the figures are.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fetchFinfoForeignSession } from "../src/lib/market/foreign-finfo-fetch";

function arg(name: string): string | undefined {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const sessionDate = arg("session-date");
  const output = arg("output");
  if (!sessionDate || !output) {
    console.error("usage: fetch-foreign-finfo.ts --session-date YYYY-MM-DD --output <file>");
    process.exit(1);
  }

  const result = await fetchFinfoForeignSession({
    sessionDate,
    now: new Date(),
    fetchImpl: (url, init) => fetch(url, init),
  });

  if (!result.ok) {
    console.error(`Not stored: ${result.detail}`);
    console.log(`refusal=${result.refusal}`);
    process.exit(3);
  }

  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(result.file)}\n`);
  const { rowCount, activeHoseInstruments } = result.file.meta;
  console.log(
    `Wrote ${rowCount} rows for ${sessionDate} to ${output} ` +
      `(${activeHoseInstruments} HOSE instruments with foreign trading)`
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
