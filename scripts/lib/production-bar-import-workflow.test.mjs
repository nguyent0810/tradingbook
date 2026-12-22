/**
 * The workflow's step conditions are not executable here, so this pins the
 * ones a wrong edit would silently break: which runs may trigger the daily
 * scan, and that the gate asks for a completed scan under the SAME condition.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const yml = readFileSync(
  new URL("../../.github/workflows/production-bar-import.yml", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

/** Text of the step named `name`, up to the next step. */
function step(name) {
  const start = yml.indexOf(`      - name: ${name}\n`);
  if (start < 0) throw new Error(`step not found: ${name}`);
  const next = yml.indexOf("\n      - name: ", start + 1);
  return yml.slice(start, next < 0 ? undefined : next);
}
const condition = (name) => step(name).match(/^\s+if: (.+)$/m)?.[1] ?? null;

describe("production-bar-import.yml", () => {
  it("a skip_equity run never triggers the daily scan or uploads its response", () => {
    const want = "env.TRIGGER_SCAN == '1' && env.SKIP_EQUITY != '1'";
    expect(condition("Trigger production daily scan")).toBe(want);
    expect(condition("Upload scan response")).toBe(want);
  });

  it("the gate requires a completed scan exactly when the run would scan", () => {
    expect(step("Decide whether this run is redundant")).toContain(
      `if [ "\${TRIGGER_SCAN}" = "1" ] && [ "\${SKIP_EQUITY}" != "1" ]; then ARGS+=(--require-scan); fi`
    );
  });

  it("gates every event, and the assertion precedes the scan trigger", () => {
    expect(condition("Decide whether this run is redundant")).toBeNull();
    expect(condition("Assert the settled session was imported")).toBeNull();
    const order = [
      "Decide whether this run is redundant",
      "Cancel the redundant run",
      "Pre-import health snapshot",
      "Assert the settled session was imported",
      "Cancel when the source has no session to import",
      "Trigger production daily scan",
    ].map((n) => yml.indexOf(`      - name: ${n}\n`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("force is a manual input that defaults to false", () => {
    expect(yml).toMatch(/\n      force:\n(?:.*\n){1,3}?\s+default: false\n/);
  });

  it("foreign trading comes from VNDirect finfo, for this run's session only, and never blocks", () => {
    const session = "${{ steps.foreign_session.outputs.session_date }}";
    const fetch = step("Fetch foreign trading (VNDirect finfo)");
    const load = step("Import foreign trading");

    expect(fetch).toContain("scripts/fetch-foreign-finfo.ts");
    expect(fetch).toContain(`--session-date "${session}"`);
    expect(load).toContain("scripts/import-foreign-finfo.ts");
    expect(load).toContain('--symbols-file "$SYMBOLS_JSON"');
    expect(load).toContain(`--expect-session "${session}"`);

    // Nothing is imported unless the fetch wrote a file (it exits 3 on a
    // session it refuses), and neither step can fail the run.
    expect(condition("Import foreign trading")).toBe(
      "env.SKIP_EQUITY != '1' && steps.foreign_fetch.outcome == 'success'"
    );
    expect(fetch).toContain("continue-on-error: true");
    expect(load).toContain("continue-on-error: true");

    // The price-board feed is gone from the workflow.
    expect(yml).not.toContain("fetch_foreign_snapshot.py");
    expect(yml).not.toContain("import-foreign-flow.ts");
  });

});
