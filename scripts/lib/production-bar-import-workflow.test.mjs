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

  it("the whole-market bar import is the last step and can never fail or delay the run's own work", () => {
    const name = "Import whole-market bars (VNDirect finfo)";
    const body = step(name);
    expect(body).toContain("continue-on-error: true");
    expect(body).toContain("timeout-minutes: 10");
    // Runs after a failed scan step too, never on a cancelled or skip_equity run,
    // and never before the main import has resolved the session.
    expect(condition(name)).toBe(
      "${{ !cancelled() && env.SKIP_EQUITY != '1' && steps.foreign_session.outputs.session_date != '' }}"
    );
    const at = yml.indexOf(`      - name: ${name}\n`);
    expect(yml.indexOf("\n      - name: ", at + 1)).toBe(-1);
    for (const earlier of ["Build market context", "Record market breadth", "Trigger production daily scan"]) {
      expect(yml.indexOf(`      - name: ${earlier}\n`)).toBeLessThan(at);
    }
    // It writes its own table through its own script.
    expect(body).toContain("scripts/import-market-bars.ts");
    expect(body).not.toMatch(/import-stock-bars|import-bars\.ts/);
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
});
