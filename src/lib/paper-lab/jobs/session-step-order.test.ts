/**
 * The order of a session's steps, in BOTH universe modes. What each step does
 * is tested where it lives (engine/fill-constraints.test.ts for exits that were
 * waiting, resume-killed-session.test.ts for decisions); no test here runs the
 * whole job, so the order itself is pinned on the source:
 *
 *   exits waiting from an earlier session -> agents decide and execute ->
 *   stop if a decision was not stored -> close-out.
 *
 * The first step runs in the scanner-universe mode too, that is, also with
 * PAPER_LAB_FREE_UNIVERSE off. That is deliberate (docs/paper-lab/FREE_UNIVERSE.md,
 * "What changed with the switch off").
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("./run-paper-lab-daily-job.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The text of a top-level function, up to the next top-level declaration. */
function body(signature: string): string {
  const start = source.indexOf(signature);
  if (start < 0) throw new Error(`not found: ${signature}`);
  const next = source.slice(start + signature.length).search(/\n(export )?(async )?function |\n\/\*\*\n/);
  return source.slice(start, next < 0 ? undefined : start + signature.length + next);
}

const STEPS = [
  "await settlePendingExits(prisma,",
  "await runMockAgentsForSession(prisma,",
  "await executeAgentDecisions(prisma,",
  "await stopForUnwrittenDecisions(prisma,",
  "await closeOutSession(prisma,",
];

describe("the steps of a Paper Lab session", () => {
  for (const [mode, signature] of [
    ["scanner universe (free universe off)", "export async function processPaperLabSession("],
    ["free universe", "async function processFreeUniverseSession("],
  ] as const) {
    it(`${mode}: waiting exits, then the agents, then the stop for unwritten decisions, then close-out`, () => {
      const text = body(signature);
      const at = STEPS.map((step) => text.indexOf(step));
      expect(at.every((i) => i >= 0), `every step is called: ${at.join(",")}`).toBe(true);
      expect(at).toEqual([...at].sort((a, b) => a - b));
      // Each exactly once.
      for (const step of STEPS) expect(text.split(step)).toHaveLength(2);
      // Between deciding and executing: all of the agent's decisions, or none.
      const gate = text.indexOf("if (!mayExecute(run, writeGate)) continue;");
      expect(gate).toBeGreaterThan(at[1]!);
      expect(gate).toBeLessThan(at[2]!);
      // And giving up is recorded before the agent executes, not after.
      const record = text.indexOf("await recordGivingUp(prisma, sessionDate, writeGate, agent.slug, run.decisionsNotWritten);");
      expect(record).toBeGreaterThan(gate);
      expect(record).toBeLessThan(at[2]!);
    });
  }

  it("the free universe rescales held positions before the waiting exits", () => {
    const text = body("async function processFreeUniverseSession(");
    expect(text.indexOf("await applyCorporateActions(")).toBeGreaterThan(0);
    expect(text.indexOf("await applyCorporateActions(")).toBeLessThan(text.indexOf("await settlePendingExits(prisma,"));
  });

  it("a resumed session reads what was already rescaled before it rescales the rest, and reports both", () => {
    const text = body("async function processFreeUniverseSession(");
    const read = text.indexOf("ctx.resumed ? await loadAppliedCorporateActions(prisma, sessionDate) : []");
    expect(read).toBeGreaterThan(0);
    expect(read).toBeLessThan(text.indexOf("await applyCorporateActions("));
    expect(text).toContain("const corporateActionsApplied = [...appliedBefore, ...corporate.applied];");
  });

  it("both universes give positions with no bar an estimate, and size, show and close out with it", () => {
    for (const signature of ["export async function processPaperLabSession(", "async function processFreeUniverseSession("]) {
      const text = body(signature);
      const made = text.indexOf("await loadMarksWithoutClose(");
      expect(made).toBeGreaterThan(0);
      expect(made).toBeLessThan(text.indexOf("await settlePendingExits(prisma,"));
      // Declared once; given to the agent's view, to its orders and to the close-out.
      expect(text.match(/^ +markOverrides,?$/gm)?.length).toBeGreaterThanOrEqual(3);
    }
  });
});
