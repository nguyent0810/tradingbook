/** Runs the shell of the workflow's "Cancel the redundant run" step up to the cancel, for each outcome. */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const yml = readFileSync(".github/workflows/production-bar-import.yml", "utf8").replace(/\r\n/g, "\n");
const step = yml.slice(yml.indexOf("- name: Cancel the redundant run"));
const script = step.slice(step.indexOf("run: |\n") + 7, step.indexOf("gh run cancel"));

const notice = (only: string, outcome: string) =>
  execFileSync("bash", ["-c", script.replace(/^ {10}/gm, "")], {
    env: { ...process.env, ONLY_MARKET_BARS: only, MARKET_BARS_OUTCOME: outcome },
    encoding: "utf8",
  });

describe("the notice after loading only the whole-market bars", () => {
  it("says they were loaded only when the step succeeded", () => {
    expect(notice("true", "success")).toMatch(/^::notice::.*after loading the whole-market bars/);
    for (const outcome of ["failure", "cancelled"]) {
      expect(notice("true", outcome)).toMatch(/^::warning::.*did not finish cleanly .*may be missing, or stored with/);
      // The step also fails when the bars were stored and something else was not done.
      expect(notice("true", outcome)).not.toMatch(/NOT loaded/);
    }
    expect(notice("false", "skipped")).toMatch(/^::notice::.*already imported\. Use the force/);
  });

  it("reads the outcome of that step", () => {
    expect(yml).toMatch(/- name: Load only the whole-market bars\n +id: only_market_bars\n/);
    expect(step).toContain("${{ steps.only_market_bars.outcome }}");
  });
});
