import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import { loadAgentMemoryRecall } from "@/lib/lab/memory/build-memory";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/** Calibration rows for one agent; overconfidence differs per session. */
function fakeDb(calibration: { sessionDate: Date; overconfidence: number }[]) {
  return {
    agentSetupMemory: {
      findUnique: async () => ({
        sampleSize: 4,
        winRate: 0.5,
        avgReturnPct: 1,
        avgRMultiple: 0.4,
        avgHoldingDays: 6,
        failureRate: 0.5,
        regimeBreakdown: {},
      }),
    },
    agentCalibrationDaily: {
      findFirst: async ({ where }: { where: { sessionDate?: { lt: Date } } }) =>
        calibration
          .filter((c) => !where.sessionDate || c.sessionDate.getTime() < where.sessionDate.lt.getTime())
          .sort((a, b) => b.sessionDate.getTime() - a.sessionDate.getTime())[0] ?? null,
    },
  } as unknown as PrismaClient;
}

describe("loadAgentMemoryRecall, calibration as of a session", () => {
  const db = fakeDb([
    { sessionDate: day("2026-12-18"), overconfidence: 0.1 },
    { sessionDate: day("2026-12-21"), overconfidence: 0.3 },
    { sessionDate: day("2026-12-22"), overconfidence: 0.6 },
  ]);

  it("uses the newest calibration dated before the session", async () => {
    // 12-21 is being caught up after 12-22's analytics have already run.
    const recall = await loadAgentMemoryRecall(db, "agent-1", "sig", { before: day("2026-12-21") });
    expect(recall?.confidenceCalibrationHint).toBeCloseTo(0.9);
  });

  it("without a session, still uses the newest row (the lab's own memory page)", async () => {
    const recall = await loadAgentMemoryRecall(db, "agent-1", "sig");
    expect(recall?.confidenceCalibrationHint).toBeCloseTo(0.4);
  });

  it("falls back to the neutral hint when no calibration precedes the session", async () => {
    const recall = await loadAgentMemoryRecall(db, "agent-1", "sig", { before: day("2026-12-18") });
    expect(recall?.confidenceCalibrationHint).toBe(0.5);
  });
});
