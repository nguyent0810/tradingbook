import { describe, expect, it } from "vitest";
import {
  emptySessionReason,
  summarizeRun,
  type PaperLabSessionSummary,
} from "@/lib/paper-lab/jobs/run-paper-lab-daily-job";

function summary(overrides: Partial<PaperLabSessionSummary>): PaperLabSessionSummary {
  return {
    sessionDate: "2026-12-22",
    symbols: 3,
    heldSymbols: 1,
    candidateSymbols: 2,
    universeScanSession: "2026-12-22",
    universeBorrowed: false,
    heldWithoutBar: [],
    bundlesBuilt: 3,
    decisionsCreated: 9,
    exitsClosed: 0,
    empty: false,
    emptyReason: null,
    resumed: false,
    contextSchemaVersion: "2.0.0",
    regime: null,
    executionMode: null,
    errors: [],
    ...overrides,
  };
}

describe("emptySessionReason", () => {
  it("is null when agents were shown something", () => {
    expect(emptySessionReason({ hasScan: true, symbols: 3, bundlesBuilt: 3, decisionsCreated: 0 })).toBeNull();
  });

  it("names a scan with no candidates and nothing held", () => {
    expect(emptySessionReason({ hasScan: true, symbols: 0, bundlesBuilt: 0, decisionsCreated: 0 })).toBe(
      "scan_has_no_candidates_and_no_open_positions"
    );
  });

  it("names the absence of any scan up to the session", () => {
    expect(emptySessionReason({ hasScan: false, symbols: 0, bundlesBuilt: 0, decisionsCreated: 0 })).toBe(
      "no_scan_run_on_or_before_session"
    );
  });

  it("names symbols for which no bundle could be built", () => {
    expect(emptySessionReason({ hasScan: true, symbols: 4, bundlesBuilt: 0, decisionsCreated: 0 })).toBe(
      "no_bundles_built"
    );
  });
});

describe("summarizeRun", () => {
  const readiness = { sessionDate: new Date("2026-12-22T00:00:00.000Z"), staleWarning: null };

  it("puts the newest completed session at the top level and lists every session", () => {
    const result = summarizeRun(
      [
        { session: "2026-12-18", outcome: "skipped", reason: "equity_bars_missing", detail: "d" },
        {
          session: "2026-12-21",
          outcome: "completed",
          resumed: true,
          summary: summary({
            sessionDate: "2026-12-21",
            symbols: 0,
            bundlesBuilt: 0,
            decisionsCreated: 0,
            empty: true,
            emptyReason: "scan_has_no_candidates_and_no_open_positions",
          }),
        },
        { session: "2026-12-22", outcome: "completed", resumed: false, summary: summary({}) },
      ],
      readiness
    );

    expect(result).toMatchObject({
      sessionDate: "2026-12-22",
      decisionsCreated: 9,
      empty: false,
      sessionsCompleted: 2,
      nothingProcessed: false,
    });
    expect(result.sessions).toEqual([
      { session: "2026-12-18", outcome: "skipped", reason: "equity_bars_missing", detail: "d" },
      {
        session: "2026-12-21",
        outcome: "completed",
        resumed: true,
        empty: true,
        emptyReason: "scan_has_no_candidates_and_no_open_positions",
        decisionsCreated: 0,
        exitsClosed: 0,
      },
      {
        session: "2026-12-22",
        outcome: "completed",
        resumed: false,
        empty: false,
        emptyReason: null,
        decisionsCreated: 9,
        exitsClosed: 0,
      },
    ]);
  });

  it("says so when the run processed nothing", () => {
    const result = summarizeRun(
      [{ session: "2026-12-22", outcome: "deferred", reason: "equity_bars_incomplete", detail: "d" }],
      readiness
    );
    expect(result).toMatchObject({
      sessionDate: "2026-12-22",
      sessionsCompleted: 0,
      nothingProcessed: true,
    });
    expect(result).not.toHaveProperty("decisionsCreated");
  });
});

describe("recordSessionCompleted", () => {
  it("marks the ledger row before it writes the job log", async () => {
    const { recordSessionCompleted } = await import("@/lib/paper-lab/jobs/run-paper-lab-daily-job");
    const writes: string[] = [];
    const prisma = {
      paperLabSessionRun: {
        updateMany: async ({ data }: { data: { status: string } }) => {
          writes.push(`ledger ${data.status}`);
          return { count: 1 };
        },
      },
      systemLog: {
        create: async ({ data }: { data: { message: string; contextJson: { sessionDate: string } } }) => {
          writes.push(`log ${data.contextJson.sessionDate}: ${data.message}`);
        },
      },
    };

    await recordSessionCompleted(
      prisma as never,
      "2026-12-22",
      summary({ empty: true, emptyReason: "no_bundles_built" }),
      new Date("2026-12-22T14:20:00.000Z")
    );

    expect(writes).toEqual([
      "ledger COMPLETED",
      "log 2026-12-22: Paper lab daily job completed with nothing to evaluate (no_bundles_built)",
    ]);
  });
});
