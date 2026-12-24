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
    // The job timeout is not covered by continue-on-error, and a job that is
    // not "success" loses the prospective record of the session: the step
    // stops itself well inside both its own timeout and the job's.
    expect(body).toContain("timeout-minutes: 6");
    expect(body).toContain("--budget-seconds 240");
    const latestStart = Number(/DEADLINE=\$\(\( JOB_STARTED_EPOCH \+ (\d+) \* 60 \)\)/.exec(body)?.[1]);
    // 22 December 2026: the steps before this one took 39 minutes. Minute 41
    // left two minutes; the limit has to stay well clear of that.
    expect(latestStart).toBe(48);
    expect(latestStart - 39).toBeGreaterThanOrEqual(8);
    expect(body).toContain(`past minute ${latestStart}`);
    expect(body).toContain('--deadline-epoch "${DEADLINE}"');
    // Latest start (after the clock is set) + the step's own 6-minute limit +
    // the steps before the clock leave five minutes inside the job's limit.
    const jobLimit = Number(/runs-on: ubuntu-latest\n(?:\s*#.*\n)*\s*timeout-minutes: (\d+)\n/.exec(yml)?.[1]);
    expect(jobLimit).toBe(60);
    expect(latestStart + 6).toBeLessThanOrEqual(jobLimit - 5);
    expect(yml).toContain("a job that times out is not \"success\"");
    expect(step("Set ephemeral JSON paths")).toContain('echo "JOB_STARTED_EPOCH=$(date +%s)" >> "$GITHUB_ENV"');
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

  it("a session that lacks only its whole-market bars gets them, and nothing else is run again", () => {
    const gate = step("Decide whether this run is redundant");
    // Asked for under the same condition as the step that loads them.
    expect(gate).toContain(`if [ "\${SKIP_EQUITY}" != "1" ]; then ARGS+=(--require-market-bars); fi`);
    expect(condition("Import whole-market bars (VNDirect finfo)")).toContain("env.SKIP_EQUITY != '1'");
    expect(gate).toContain('echo "only_market_bars=true" >> "$GITHUB_OUTPUT"');
    expect(gate).toContain('echo "session=$SESSION" >> "$GITHUB_OUTPUT"');

    // The table is read only for that question: not by the assert, not by a skip_equity gate.
    const script = readFileSync(new URL("../check-session-import-state.ts", import.meta.url), "utf8");
    expect(script).toContain('marketBars ? prisma.marketDailyBar.count({ where: { date: sessionDate } }) : Promise.resolve(undefined)');
    expect(script).toContain('readState(now, flag("require-market-bars"))');
    expect(script).toContain("readState(now, false)");
    expect(script.split("prisma.marketDailyBar")).toHaveLength(2);

    const load = step("Load only the whole-market bars");
    expect(condition("Load only the whole-market bars")).toBe("steps.gate.outputs.only_market_bars == 'true'");
    expect(load).toContain("continue-on-error: true");
    expect(load).toContain("timeout-minutes: 6");
    expect(load).toContain("scripts/import-market-bars.ts");
    expect(load).toContain('--session-date "${{ steps.gate.outputs.session }}"');
    expect(load).toContain("--budget-seconds 240");

    // Then the run stops, exactly as a redundant one does: before any import step.
    expect(condition("Cancel the redundant run")).toBe(
      "steps.gate.outputs.redundant == 'true' || steps.gate.outputs.only_market_bars == 'true'"
    );
    const order = ["Decide whether this run is redundant", "Load only the whole-market bars", "Cancel the redundant run", "Pre-import health snapshot"].map(
      (n) => yml.indexOf(`      - name: ${n}\n`)
    );
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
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
