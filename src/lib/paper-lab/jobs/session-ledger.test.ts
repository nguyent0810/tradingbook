import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  claimSession,
  claimSessionOwned,
  completeSession,
  listPendingSessions,
  manualMarkBlocker,
  resolveBarWindowFixedFromSession,
  resolveFreeUniverseFromSession,
  resolveFrontier,
  simulationStateAhead,
  sessionHasBegun,
  skipSession,
} from "@/lib/paper-lab/jobs/session-ledger";
import { STARTED_STALE_MS, SessionLostError, beyondCatchUpWindow } from "@/lib/paper-lab/jobs/session-runner";

type RunRow = {
  sessionDate: Date;
  status: "STARTED" | "COMPLETED" | "SKIPPED";
  reason: string | null;
  attempts: number;
  startedAt: Date;
  finishedAt: Date | null;
  summaryJson: unknown;
  contextSchemaVersion: string | null;
};

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const sameDay = (a: Date, b: Date) => a.getTime() === b.getTime();

function fakeDb(seed: {
  runs?: RunRow[];
  logs?: { level: string; contextJson: unknown }[];
  indexDays?: string[];
  later?: { orders?: number; opened?: number; closed?: number; marked?: number };
}) {
  const runs: RunRow[] = seed.runs ?? [];
  const logs = [...(seed.logs ?? [])];
  const prisma = {
    paperLabSessionRun: {
      create: async ({ data }: { data: Partial<RunRow> & { sessionDate: Date } }) => {
        if (runs.some((r) => sameDay(r.sessionDate, data.sessionDate))) {
          throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
        }
        runs.push({
          reason: null,
          attempts: 1,
          startedAt: new Date(0),
          finishedAt: null,
          summaryJson: null,
          contextSchemaVersion: null,
          status: "STARTED",
          ...data,
        });
      },
      findMany: async (args: {
        where?: {
          status?: string | { in: string[] };
          contextSchemaVersion?: { not: null };
          sessionDate?: { gte: Date };
        };
      } = {}) => {
        const where = args.where ?? {};
        const statuses =
          where.status == null ? null : typeof where.status === "string" ? [where.status] : where.status.in;
        return runs
          .filter(
            (r) =>
              (statuses == null || statuses.includes(r.status)) &&
              (where.contextSchemaVersion == null || r.contextSchemaVersion != null) &&
              (where.sessionDate == null || r.sessionDate.getTime() >= where.sessionDate.gte.getTime())
          )
          .sort((a, b) => a.sessionDate.getTime() - b.sessionDate.getTime());
      },
      findUnique: async ({ where }: { where: { sessionDate: Date } }) =>
        runs.find((r) => sameDay(r.sessionDate, where.sessionDate)) ?? null,
      findFirst: async ({ where }: { where: { status: string | { in: string[] } } }) => {
        const wanted = typeof where.status === "string" ? [where.status] : where.status.in;
        const hit = runs
          .filter((r) => wanted.includes(r.status))
          .sort((a, b) => a.sessionDate.getTime() - b.sessionDate.getTime());
        // The ledger asks for the newest finished row and the oldest STARTED row.
        return (typeof where.status === "string" ? hit[0] : hit.at(-1)) ?? null;
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { sessionDate: Date; status?: string; startedAt?: Date; attempts?: number };
        data: Record<string, unknown>;
      }) => {
        const hit = runs.filter(
          (r) =>
            sameDay(r.sessionDate, where.sessionDate) &&
            (where.status == null || r.status === where.status) &&
            (where.startedAt == null || sameDay(r.startedAt, where.startedAt)) &&
            (where.attempts == null || r.attempts === where.attempts)
        );
        for (const row of hit) {
          for (const [key, value] of Object.entries(data)) {
            if (value && typeof value === "object" && "increment" in value) {
              (row as Record<string, unknown>)[key] =
                ((row as Record<string, unknown>)[key] as number) + (value.increment as number);
            } else {
              (row as Record<string, unknown>)[key] = value;
            }
          }
        }
        return { count: hit.length };
      },
    },
    systemLog: {
      findFirst: async () => null, // never reset
      findMany: async () => logs.filter((l) => l.level === "info"),
      create: async ({ data }: { data: { level: string; contextJson: unknown } }) => {
        logs.push(data);
      },
    },
    indexDailyBar: {
      findFirst: async () => {
        const newest = [...(seed.indexDays ?? [])].sort().at(-1);
        return newest ? { date: day(newest) } : null;
      },
      findMany: async ({ where }: { where: { date: { gt?: Date; gte?: Date } } }) =>
        [...(seed.indexDays ?? [])]
          .sort()
          .map((d) => ({ date: day(d) }))
          .filter((b) =>
            where.date.gte
              ? b.date.getTime() >= where.date.gte.getTime()
              : b.date.getTime() > where.date.gt!.getTime()
          ),
    },
    paperOrder: { count: async () => seed.later?.orders ?? 0 },
    paperPosition: {
      count: async ({ where }: { where: Record<string, unknown> }) =>
        "openedAt" in where
          ? (seed.later?.opened ?? 0)
          : "closedAt" in where
            ? (seed.later?.closed ?? 0)
            : (seed.later?.marked ?? 0),
    },
  };
  return { prisma: prisma as unknown as PrismaClient, runs, logs };
}

const T0 = new Date("2026-12-22T14:15:00.000Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

describe("claimSession", () => {
  it("claims a session nobody has taken", async () => {
    const db = fakeDb({});
    expect(await claimSession(db.prisma, "2026-12-22", T0)).toBe("claimed");
    expect(db.runs).toMatchObject([{ status: "STARTED", startedAt: T0, attempts: 1 }]);
  });

  it("lets only one of two runs have the session", async () => {
    const db = fakeDb({});
    const results = await Promise.all([
      claimSession(db.prisma, "2026-12-22", T0),
      claimSession(db.prisma, "2026-12-22", later(500)),
    ]);
    expect(results.sort()).toEqual(["busy", "claimed"]);
    expect(db.runs).toHaveLength(1);
  });

  it("never hands out a session that is finished", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-22", T0);
    await completeSession(db.prisma, "2026-12-22", { decisionsCreated: 0 }, later(60_000));

    expect(await claimSession(db.prisma, "2026-12-22", later(24 * 3_600_000))).toBe("done");
    expect(db.runs[0]).toMatchObject({ status: "COMPLETED", attempts: 1 });
  });

  it("takes over a session whose run died, and counts the attempt", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-22", T0);

    expect(await claimSession(db.prisma, "2026-12-22", later(STARTED_STALE_MS - 1))).toBe("busy");
    expect(await claimSession(db.prisma, "2026-12-22", later(STARTED_STALE_MS))).toBe("resumed");
    expect(db.runs[0]).toMatchObject({ status: "STARTED", attempts: 2 });
    // The take-over restarts the clock: a third run right behind it is told to wait.
    expect(await claimSession(db.prisma, "2026-12-22", later(STARTED_STALE_MS + 1000))).toBe("busy");
  });
});

describe("a claim carries its own proof", () => {
  it("is attempt 1 for a new session and the raised value for a take-over; nothing when not claimed", async () => {
    const db = fakeDb({});
    expect(await claimSessionOwned(db.prisma, "2026-12-22", T0)).toEqual({ result: "claimed", attempts: 1 });
    expect(await claimSessionOwned(db.prisma, "2026-12-22", later(1000))).toEqual({ result: "busy", attempts: null });
    expect(await claimSessionOwned(db.prisma, "2026-12-22", later(STARTED_STALE_MS))).toEqual({ result: "resumed", attempts: 2 });
    expect(db.runs[0]!.attempts).toBe(2);
    await completeSession(db.prisma, "2026-12-22", {}, later(STARTED_STALE_MS + 1), undefined, 2);
    expect(await claimSessionOwned(db.prisma, "2026-12-22", later(9e8))).toEqual({ result: "done", attempts: null });
  });

  it("a run that was taken over cannot complete the session: it throws and the row stays the other run's", async () => {
    const db = fakeDb({});
    const slow = await claimSessionOwned(db.prisma, "2026-12-22", T0);
    const fresh = await claimSessionOwned(db.prisma, "2026-12-22", later(STARTED_STALE_MS));
    expect([slow.attempts, fresh.attempts]).toEqual([1, 2]);

    // The slow run finishes its work and tries to close the session with its own summary.
    await expect(
      completeSession(db.prisma, "2026-12-22", { from: "slow" }, later(STARTED_STALE_MS + 5000), undefined, slow.attempts)
    ).rejects.toThrow(/no longer this run's/);
    expect(db.runs[0]).toMatchObject({ status: "STARTED", attempts: 2, summaryJson: null });

    // The run that holds it completes it.
    await completeSession(db.prisma, "2026-12-22", { from: "fresh" }, later(STARTED_STALE_MS + 9000), undefined, fresh.attempts);
    expect(db.runs[0]).toMatchObject({ status: "COMPLETED", summaryJson: { from: "fresh" } });
    // And the slow run, trying once more, is refused again.
    await expect(completeSession(db.prisma, "2026-12-22", { from: "slow" }, later(9e8), undefined, slow.attempts)).rejects.toBeInstanceOf(SessionLostError);
    expect(db.runs[0]!.summaryJson).toEqual({ from: "fresh" });
  });

  it("without a claim value, completing is conditional on the status alone, as before", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-22", T0);
    await completeSession(db.prisma, "2026-12-22", {}, later(1000));
    expect(db.runs[0]!.status).toBe("COMPLETED");
    // A second call matches nothing and does not throw.
    await completeSession(db.prisma, "2026-12-22", { again: true }, later(2000));
    expect(db.runs[0]!.summaryJson).toEqual({});
  });
});

describe("skipSession", () => {
  it("records the reason and never lets the session be claimed", async () => {
    const db = fakeDb({});
    await skipSession(db.prisma, "2026-12-18", "equity_bars_missing", "12 of 355", T0);

    expect(db.runs[0]).toMatchObject({
      status: "SKIPPED",
      reason: "equity_bars_missing: 12 of 355",
    });
    expect(await claimSession(db.prisma, "2026-12-18", later(1000))).toBe("done");
    expect(db.logs.at(-1)).toMatchObject({ level: "warn" });
  });

  it("leaves alone a session another run started less than 15 minutes ago", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-21", T0);

    const result = await skipSession(
      db.prisma,
      "2026-12-21",
      "equity_bars_missing",
      "x",
      later(STARTED_STALE_MS - 1)
    );

    expect(result).toBe("busy");
    expect(db.runs[0]).toMatchObject({ status: "STARTED", reason: null });
    expect(db.logs).toHaveLength(0);
  });

  it("answers done, changing nothing, for a session already finished", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-21", T0);
    await completeSession(db.prisma, "2026-12-21", {}, later(1000));

    expect(await skipSession(db.prisma, "2026-12-21", "equity_bars_missing", "x", later(9e8))).toBe("done");
    expect(db.runs[0]!.status).toBe("COMPLETED");
  });

  it("closes a session a dead run had started, saying so", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-14", T0);
    expect(
      await skipSession(db.prisma, "2026-12-14", "beyond_catch_up_window", "6 behind", later(9e8))
    ).toBe("skipped");

    expect(db.runs).toHaveLength(1);
    expect(db.runs[0]!.status).toBe("SKIPPED");
    expect(db.runs[0]!.reason).toContain("did not finish it");
  });
});

describe("pending sessions", () => {
  const indexDays = ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];

  it("are the sessions after the last finished one, oldest first", async () => {
    const db = fakeDb({ indexDays });
    await skipSession(db.prisma, "2026-12-17", "equity_bars_missing", "x", T0);
    await claimSession(db.prisma, "2026-12-18", T0);
    await completeSession(db.prisma, "2026-12-18", {}, T0);
    // Started but not finished: still pending.
    await claimSession(db.prisma, "2026-12-21", T0);

    expect(await resolveFrontier(db.prisma)).toBe("2026-12-18");
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("start after the newest session in the old job log when the ledger is empty", async () => {
    const db = fakeDb({
      indexDays,
      logs: [
        { level: "info", contextJson: { sessionDate: "2026-12-17" } },
        { level: "info", contextJson: { sessionDate: "2026-12-18" } },
        { level: "info", contextJson: { sessionDate: "2026-12-16" } },
        { level: "info", contextJson: { note: "no session" } },
        { level: "info", contextJson: null },
      ],
    });

    expect(await resolveFrontier(db.prisma)).toBe("2026-12-18");
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("resume at a STARTED session the log already calls done, on the first runs with the ledger", async () => {
    // First run after the ledger was introduced: 12-21 was claimed, processed,
    // its log row written, and the run died before the row became COMPLETED.
    const db = fakeDb({
      indexDays,
      logs: [
        { level: "info", contextJson: { sessionDate: "2026-12-18" } },
        { level: "info", contextJson: { sessionDate: "2026-12-21" } },
      ],
    });
    await claimSession(db.prisma, "2026-12-21", T0);

    // Going by the log alone, 12-21 was stepped over and stayed STARTED for good.
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("begin at the oldest STARTED session on a new install, not at the newest bar", async () => {
    // No log, no finished row. Monday 12-21 was claimed and its run died;
    // Tuesday's bar has arrived since.
    const db = fakeDb({ indexDays });
    await claimSession(db.prisma, "2026-12-21", T0);

    // "Only the newest session" picked 12-22 and left 12-21 STARTED for good.
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-21", "2026-12-22"]);
  });

  it("begin at a STARTED session even when a later one is finished", async () => {
    const db = fakeDb({ indexDays });
    await claimSession(db.prisma, "2026-12-18", T0);
    await claimSession(db.prisma, "2026-12-21", T0);
    await completeSession(db.prisma, "2026-12-21", {}, T0);

    // 12-21 is finished: it is not pending, and is not counted as such.
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-18", "2026-12-22"]);
    expect(await claimSession(db.prisma, "2026-12-21", T0)).not.toBe("claimed");
  });

  it("an abandoned STARTED session followed by five finished ones is still within the catch-up window", async () => {
    const days = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"];
    const db = fakeDb({ indexDays: days });
    await claimSession(db.prisma, "2026-12-14", T0); // taken, never finished
    for (const d of days.slice(1, 5)) {
      await claimSession(db.prisma, d, T0);
      await completeSession(db.prisma, d, {}, T0);
    }
    await skipSession(db.prisma, "2026-12-21", "equity_bars_missing", "x", T0);

    const pending = await listPendingSessions(db.prisma);
    expect(pending).toEqual(["2026-12-14", "2026-12-22"]);
    // Counted with the five finished sessions (seven in the list), 12-14 was
    // "6 sessions behind" and the runner closed it as beyond_catch_up_window.
    expect(beyondCatchUpWindow(days, 0)).toBe(true);
    expect(beyondCatchUpWindow(pending, 0)).toBe(false);
  });

  it("are only the newest session on an install with no history", async () => {
    const db = fakeDb({ indexDays });
    expect(await resolveFrontier(db.prisma)).toBeNull();
    expect(await listPendingSessions(db.prisma)).toEqual(["2026-12-22"]);
  });
});

describe("resolveBarWindowFixedFromSession", () => {
  it("is null until a session has completed on the fixed context", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-22", T0);
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBeNull();
    await skipSession(db.prisma, "2026-12-18", "equity_bars_missing", "x", T0);
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBeNull();
  });

  it("is the first session completed on context 2.1.0 or later", async () => {
    const db = fakeDb({});
    for (const [session, version] of [
      ["2026-12-21", "2.0.0"],
      ["2026-12-22", "2.1.0"],
      ["2026-12-23", "2.2.0"],
    ] as const) {
      await claimSession(db.prisma, session, T0);
      await completeSession(db.prisma, session, { bundlesBuilt: 12 }, T0, version);
    }
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBe("2026-12-22");
  });

  it("the free universe starts at the first session completed on 2.2.0 that built a bundle", async () => {
    const db = fakeDb({});
    expect(await resolveFreeUniverseFromSession(db.prisma)).toBeNull();
    for (const [session, version, bundlesBuilt] of [
      ["2026-12-21", "2.1.0", 12],
      ["2026-12-22", "2.2.0", 0],
      ["2026-12-23", "2.2.0", 31],
      ["2026-12-24", "2.1.0", 8],
    ] as const) {
      await claimSession(db.prisma, session, T0);
      await completeSession(db.prisma, session, { bundlesBuilt }, T0, version);
    }
    expect(await resolveFreeUniverseFromSession(db.prisma)).toBe("2026-12-23");
    // The bar-window marker is not moved by it.
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBe("2026-12-21");
  });

  it("is not a session that built no bundle", async () => {
    const db = fakeDb({});
    // 12-22 completed on 2.1.0 with nothing to evaluate; 12-23 built bundles.
    await claimSession(db.prisma, "2026-12-22", T0);
    await completeSession(db.prisma, "2026-12-22", { bundlesBuilt: 0, empty: true }, T0, "2.1.0");
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBeNull();

    await claimSession(db.prisma, "2026-12-23", T0);
    await completeSession(db.prisma, "2026-12-23", { bundlesBuilt: 9 }, T0, "2.1.0");
    expect(await resolveBarWindowFixedFromSession(db.prisma)).toBe("2026-12-23");
  });

  it("a completed session records the current context version by default", async () => {
    const db = fakeDb({});
    await claimSession(db.prisma, "2026-12-22", T0);
    await completeSession(db.prisma, "2026-12-22", {}, T0);
    expect(db.runs[0]!.contextSchemaVersion).toBe("2.1.0");
  });
});

describe("manualMarkBlocker", () => {
  const indexDays = ["2026-12-18", "2026-12-21", "2026-12-22"];

  it("refuses the newest session while an earlier one is unprocessed", async () => {
    const db = fakeDb({ indexDays });
    await claimSession(db.prisma, "2026-12-18", T0);
    await completeSession(db.prisma, "2026-12-18", {}, T0);

    const blocked = await manualMarkBlocker(db.prisma, "2026-12-22");

    expect(blocked).toContain("has not processed 2026-12-21 yet");
  });

  it("refuses a session the daily job has started and not finished", async () => {
    const db = fakeDb({ indexDays });
    await claimSession(db.prisma, "2026-12-21", T0);
    await completeSession(db.prisma, "2026-12-21", {}, T0);
    await claimSession(db.prisma, "2026-12-22", T0);

    expect(await manualMarkBlocker(db.prisma, "2026-12-22")).toContain("has started 2026-12-22");
  });

  it("allows the newest session when nothing earlier is pending", async () => {
    const db = fakeDb({ indexDays });
    await claimSession(db.prisma, "2026-12-21", T0);
    await completeSession(db.prisma, "2026-12-21", {}, T0);

    // 12-22 itself not yet processed by the job: marking it is in order.
    expect(await manualMarkBlocker(db.prisma, "2026-12-22")).toBeNull();
    await claimSession(db.prisma, "2026-12-22", T0);
    await completeSession(db.prisma, "2026-12-22", {}, T0);
    expect(await manualMarkBlocker(db.prisma, "2026-12-22")).toBeNull();
  });
});

describe("sessionHasBegun", () => {
  const stub = (status: string | null, decisions: number, orders: number) =>
    ({
      paperLabSessionRun: { findUnique: async () => (status ? { status } : null) },
      agentDecision: { count: async () => decisions },
      paperOrder: { count: async () => orders },
    }) as unknown as PrismaClient;

  it("is true for a STARTED session with a decision or an order", async () => {
    expect(await sessionHasBegun(stub("STARTED", 2, 0), "2026-12-21")).toBe(true);
    expect(await sessionHasBegun(stub("STARTED", 0, 1), "2026-12-21")).toBe(true);
  });

  it("is false for a STARTED session with neither, for a finished one, and for one never started", async () => {
    expect(await sessionHasBegun(stub("STARTED", 0, 0), "2026-12-21")).toBe(false);
    expect(await sessionHasBegun(stub("COMPLETED", 5, 5), "2026-12-21")).toBe(false);
    expect(await sessionHasBegun(stub("SKIPPED", 5, 5), "2026-12-21")).toBe(false);
    expect(await sessionHasBegun(stub(null, 5, 5), "2026-12-21")).toBe(false);
  });
});

describe("simulationStateAhead", () => {
  it("is null when nothing is dated after the session", async () => {
    expect(await simulationStateAhead(fakeDb({}).prisma, "2026-12-21")).toBeNull();
  });

  it("names what is already dated after the session", async () => {
    const db = fakeDb({ later: { orders: 2, marked: 1 } });
    expect(await simulationStateAhead(db.prisma, "2026-12-21")).toBe(
      "2 paper order(s), 1 position(s) marked dated after 2026-12-21"
    );
  });
});
