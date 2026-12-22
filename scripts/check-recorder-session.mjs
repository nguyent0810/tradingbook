/**
 * Prints whether the prospective registry already holds the given session.
 * Read-only. See scripts/lib/recorder-session-guard.mjs for why and its limit.
 *
 *   node scripts/check-recorder-session.mjs --dir <registry dir> --session 2026-12-22
 *
 * Output (stdout, one per line, GITHUB_OUTPUT format):
 *   recorded=true|false
 *   rows=<rows for the session>
 *   malformed=<unreadable lines in the file>
 *
 * Exit 0 on a clean answer. Exit 2 on a bad argument or an unreadable file; the
 * workflow treats any failure as "not recorded", so a broken check can never be
 * the reason a session goes unrecorded.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { countSessionRows, isSessionDate } from "./lib/recorder-session-guard.mjs";

function arg(name) {
  const inline = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dir = arg("dir");
const session = arg("session");
if (!dir || !isSessionDate(session)) {
  console.error("usage: check-recorder-session.mjs --dir <registry dir> --session YYYY-MM-DD");
  process.exit(2);
}

const path = join(dir, "decisions.ndjson");
let text = "";
try {
  if (existsSync(path)) text = readFileSync(path, "utf8");
} catch (error) {
  console.error(`cannot read ${path}: ${error instanceof Error ? error.message : error}`);
  process.exit(2);
}

const { rows, malformed } = countSessionRows(text, session);
console.log(`recorded=${rows > 0}`);
console.log(`rows=${rows}`);
console.log(`malformed=${malformed}`);
