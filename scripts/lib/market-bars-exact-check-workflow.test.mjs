import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const yml = readFileSync(new URL("../../.github/workflows/market-bars-exact-check.yml", import.meta.url), "utf8").replace(/\r\n/g, "\n");

describe("market-bars-exact-check.yml", () => {
  it("never writes: the reconcile script is run without --apply", () => {
    const runs = yml.split("\n").filter((line) => /^\s+run: /.test(line));
    expect(runs.some((line) => line.includes("scripts/reconcile-market-bars.ts --exact"))).toBe(true);
    // Comments explain the command a person runs by hand; no step runs it.
    expect(runs.some((line) => line.includes("--apply"))).toBe(false);
    expect(yml).toMatch(/permissions:\n  contents: read\n/);
  });

  it("runs once a week outside trading days, and by hand", () => {
    expect(yml).toContain('- cron: "23 3 * * 6"');
    expect(yml).toContain("workflow_dispatch:");
  });

  it("does not share the import's concurrency group and cannot trigger the recorder", () => {
    expect(yml).not.toMatch(/group: production-bar-import/);
    expect(yml).toMatch(/^name: Market bars exact check$/m);
  });
});
