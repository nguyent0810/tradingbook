import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { countSessionRows, isSessionDate } from "./recorder-session-guard.mjs";

const row = (symbol, session) => JSON.stringify({ symbol, session, sourceDataCutoff: session });

describe("countSessionRows", () => {
  it("counts the rows of the session and nothing else", () => {
    const text = [
      row("VGC", "2026-10-21"),
      row("HPG", "2026-10-21"),
      row("FPT", "2026-11-06"),
    ].join("\n") + "\n";
    expect(countSessionRows(text, "2026-10-21")).toEqual({ rows: 2, malformed: 0 });
    expect(countSessionRows(text, "2026-11-06")).toEqual({ rows: 1, malformed: 0 });
    expect(countSessionRows(text, "2026-12-22")).toEqual({ rows: 0, malformed: 0 });
  });

  it("treats a missing or empty file as nothing recorded", () => {
    expect(countSessionRows("", "2026-12-22")).toEqual({ rows: 0, malformed: 0 });
    expect(countSessionRows("\n\n", "2026-12-22")).toEqual({ rows: 0, malformed: 0 });
  });

  it("reads CRLF files", () => {
    const text = `${row("VGC", "2026-12-21")}\r\n${row("HPG", "2026-12-22")}\r\n`;
    expect(countSessionRows(text, "2026-12-22")).toEqual({ rows: 1, malformed: 0 });
  });

  it("matches the session field only, not the same date elsewhere in a row", () => {
    const text = JSON.stringify({
      symbol: "VGC",
      session: "2026-12-21",
      decisionRecordedAt: "2026-12-22T10:00:00.000Z",
      note: "2026-12-22",
    });
    expect(countSessionRows(text, "2026-12-22").rows).toBe(0);
  });

  it("never counts an unreadable line as recorded, and reports it", () => {
    // A crash between write and newline leaves a truncated last line.
    const text = `${row("VGC", "2026-12-21")}\n{"symbol":"HPG","session":"2026-12-22"`;
    expect(countSessionRows(text, "2026-12-22")).toEqual({ rows: 0, malformed: 1 });
    expect(countSessionRows(`null\n42\n"2026-12-22"\n`, "2026-12-22")).toEqual({ rows: 0, malformed: 0 });
  });
});

describe("isSessionDate", () => {
  it("accepts only YYYY-MM-DD", () => {
    expect(isSessionDate("2026-12-22")).toBe(true);
    expect(isSessionDate("2026-12-22T00:00:00Z")).toBe(false);
    expect(isSessionDate("")).toBe(false);
    expect(isSessionDate(undefined)).toBe(false);
  });
});

describe("check-recorder-session.mjs", () => {
  const script = fileURLToPath(new URL("../check-recorder-session.mjs", import.meta.url));
  const dirs = [];
  const registry = (content) => {
    const dir = mkdtempSync(join(tmpdir(), "recorder-guard-"));
    dirs.push(dir);
    if (content !== null) writeFileSync(join(dir, "decisions.ndjson"), content);
    return dir;
  };
  const run = (dir, session) =>
    execFileSync(process.execPath, [script, "--dir", dir, "--session", session], { encoding: "utf8" });

  afterEach(() => {
    while (dirs.length) rmSync(dirs.pop(), { recursive: true, force: true });
  });

  it("prints recorded=true with the row count for a session that is there", () => {
    const dir = registry(`${row("VGC", "2026-10-21")}\n${row("HPG", "2026-10-21")}\n`);
    expect(run(dir, "2026-10-21")).toBe("recorded=true\nrows=2\nmalformed=0\n");
  });

  it("prints recorded=false for a session that is not there, or with no file", () => {
    const dir = registry(`${row("VGC", "2026-10-21")}\n`);
    expect(run(dir, "2026-12-22")).toBe("recorded=false\nrows=0\nmalformed=0\n");
    expect(run(registry(null), "2026-12-22")).toBe("recorded=false\nrows=0\nmalformed=0\n");
  });

  it("leaves the registry file byte for byte as it was", () => {
    const content = `${row("VGC", "2026-10-21")}\n{"truncated`;
    const dir = registry(content);
    run(dir, "2026-10-21");
    expect(readFileSync(join(dir, "decisions.ndjson"), "utf8")).toBe(content);
  });

  it("exits 2 without an answer when the arguments are wrong", () => {
    const result = spawnSync(process.execPath, [script, "--dir", registry(""), "--session", "today"], {
      encoding: "utf8",
    });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
  });
});
