import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  evaluateTradabilityAsOf,
  resolvePaperLabUniverse,
  resolveScanRunForSession,
} from "@/lib/paper-lab/context/build-market-context-bundle";
import { TRADABILITY_REASON } from "@/lib/scanner/tradability-constants";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

type Scan = {
  id: string;
  status: "COMPLETED" | "FAILED";
  expectedSessionDate: Date | null;
  runAt: Date;
  notes: unknown;
  candidateCountA: number;
  candidateCountB: number;
};

function scan(id: string, session: string | null, extra: Partial<Scan> = {}): Scan {
  return {
    id,
    status: "COMPLETED",
    expectedSessionDate: session ? day(session) : null,
    runAt: new Date(`${session ?? "2026-01-01"}T11:30:00.000Z`),
    notes: null,
    candidateCountA: 0,
    candidateCountB: 0,
    ...extra,
  };
}

type Where = {
  status?: string;
  expectedSessionDate?: { lte: Date } | null;
  runAt?: { lt: Date };
};

function fakeDb(seed: {
  scans?: Scan[];
  candidates?: { scanRunId: string; symbol: string; rankScore: number; reasons?: unknown }[];
  held?: string[];
  bars?: { date: Date; close: number; volume: number }[];
}) {
  const prisma = {
    dailyScanRun: {
      findMany: async ({ where, take, skip = 0 }: { where: Where; take: number; skip?: number }) =>
        (seed.scans ?? [])
          .filter((s) => s.status === where.status)
          .filter((s) =>
            where.expectedSessionDate === null
              ? s.expectedSessionDate == null && s.runAt.getTime() < where.runAt!.lt.getTime()
              : s.expectedSessionDate != null &&
                s.expectedSessionDate.getTime() <= where.expectedSessionDate!.lte.getTime()
          )
          .sort(
            (a, b) =>
              (b.expectedSessionDate?.getTime() ?? 0) - (a.expectedSessionDate?.getTime() ?? 0) ||
              b.runAt.getTime() - a.runAt.getTime()
          )
          .slice(skip, skip + take),
    },
    setupCandidate: {
      findMany: async ({ where }: { where: { scanRunId: string } }) =>
        (seed.candidates ?? [])
          .filter((c) => c.scanRunId === where.scanRunId)
          .sort((a, b) => b.rankScore - a.rankScore || a.symbol.localeCompare(b.symbol))
          .map((c) => ({ reasons: c.reasons ?? [], symbol: { symbol: c.symbol } })),
    },
    paperPosition: {
      findMany: async () => (seed.held ?? []).map((symbol) => ({ symbol })),
    },
    stockDailyBar: {
      findMany: async ({ where }: { where: { date: { lte: Date } } }) =>
        (seed.bars ?? []).filter((b) => b.date.getTime() <= where.date.lte.getTime()),
    },
  };
  return prisma as unknown as PrismaClient;
}

describe("resolveScanRunForSession", () => {
  it("uses the session's own completed scan", async () => {
    const db = fakeDb({ scans: [scan("s21", "2026-12-21"), scan("s22", "2026-12-22")] });
    expect(await resolveScanRunForSession(db, day("2026-12-21"))).toMatchObject({
      id: "s21",
      session: "2026-12-21",
      borrowed: false,
    });
  });

  it("never uses a scan from a later session", async () => {
    // This is the catch-up case: 12-22 is already scanned when 12-21 is processed.
    const db = fakeDb({ scans: [scan("s18", "2026-12-18"), scan("s22", "2026-12-22")] });
    expect(await resolveScanRunForSession(db, day("2026-12-21"))).toMatchObject({
      id: "s18",
      session: "2026-12-18",
      borrowed: true,
    });
  });

  it("takes the latest run when a session was scanned more than once", async () => {
    const db = fakeDb({
      scans: [
        scan("first", "2026-12-21"),
        scan("second", "2026-12-21", { runAt: new Date("2026-12-21T13:00:00.000Z") }),
      ],
    });
    expect((await resolveScanRunForSession(db, day("2026-12-21")))?.id).toBe("second");
  });

  it("ignores failed scans and smoke scans", async () => {
    const db = fakeDb({
      scans: [
        scan("ok", "2026-12-18"),
        scan("failed", "2026-12-21", { status: "FAILED" }),
        scan("smoke", "2026-12-21", { notes: { demoSeed: true } }),
      ],
    });
    expect((await resolveScanRunForSession(db, day("2026-12-21")))?.id).toBe("ok");
  });

  it("finds the real scan behind more smoke scans than one page holds", async () => {
    // Twelve smoke scans of the session itself, all newer than the real one.
    const smoke = Array.from({ length: 12 }, (_, i) =>
      scan(`smoke-${i}`, "2026-12-21", {
        notes: { demoSeed: true },
        runAt: new Date(Date.UTC(2026, 11, 21, 12, i)),
      })
    );
    const db = fakeDb({
      scans: [...smoke, scan("real", "2026-12-21", { runAt: new Date(Date.UTC(2026, 11, 21, 9, 0)) })],
    });
    // Ten were taken and all ten were smoke: the session was left with no scan.
    expect((await resolveScanRunForSession(db, day("2026-12-21")))?.id).toBe("real");
  });

  it("falls back to an undated old scan only if it ran by the end of the session day", async () => {
    const old = scan("old", null, { runAt: new Date("2026-12-21T11:30:00.000Z") });
    const tooLate = scan("late", null, { runAt: new Date("2026-12-22T00:00:00.000Z") });
    const db = fakeDb({ scans: [old, tooLate] });

    expect(await resolveScanRunForSession(db, day("2026-12-21"))).toMatchObject({
      id: "old",
      session: null,
      borrowed: true,
    });
    expect(await resolveScanRunForSession(db, day("2026-12-20"))).toBeNull();
  });

  it("prefers a more recent undated scan to an older dated one", async () => {
    const db = fakeDb({
      scans: [
        scan("dated-old", "2026-12-10"),
        scan("undated-recent", null, { runAt: new Date("2026-12-18T11:30:00.000Z") }),
      ],
    });
    // The dated row used to win whatever its age.
    expect((await resolveScanRunForSession(db, day("2026-12-21")))?.id).toBe("undated-recent");
  });

  it("prefers the dated scan when it is as recent as the undated one", async () => {
    const db = fakeDb({
      scans: [
        scan("dated", "2026-12-18"),
        scan("undated", null, { runAt: new Date("2026-12-18T11:30:00.000Z") }),
        scan("undated-older", null, { runAt: new Date("2026-12-12T11:30:00.000Z") }),
      ],
    });
    expect((await resolveScanRunForSession(db, day("2026-12-21")))?.id).toBe("dated");
  });

  it("is null when there is no scan at all", async () => {
    expect(await resolveScanRunForSession(fakeDb({}), day("2026-12-21"))).toBeNull();
  });
});

describe("resolvePaperLabUniverse", () => {
  it("takes candidates from the session's scan, best rank first, after held symbols", async () => {
    const db = fakeDb({
      scans: [scan("s21", "2026-12-21"), scan("s22", "2026-12-22")],
      candidates: [
        { scanRunId: "s21", symbol: "HPG", rankScore: 60 },
        { scanRunId: "s21", symbol: "FPT", rankScore: 90 },
        { scanRunId: "s21", symbol: "DEMOSETUP", rankScore: 99 },
        { scanRunId: "s22", symbol: "VNM", rankScore: 99 },
      ],
      held: ["VND"],
    });

    const universe = await resolvePaperLabUniverse(db, day("2026-12-21"));

    expect(universe.symbols).toEqual(["VND", "FPT", "HPG"]);
    expect(universe.scan).toMatchObject({ id: "s21", borrowed: false });
  });

  it("is empty, with no scan, when nothing was scanned and nothing is held", async () => {
    const universe = await resolvePaperLabUniverse(fakeDb({}), day("2026-12-21"));
    expect(universe.symbols).toEqual([]);
    expect(universe.scan).toBeNull();
  });
});

describe("evaluateTradabilityAsOf", () => {
  /** 200 consecutive days of liquid bars ending on `last`. */
  function history(last: string, days = 200) {
    const end = day(last).getTime();
    return Array.from({ length: days }, (_, i) => ({
      date: new Date(end - (days - 1 - i) * 86_400_000),
      close: 25,
      volume: 2_000_000,
    }));
  }

  it("judges the session by the bars up to it, not by bars that came later", async () => {
    // Bars run to 12-22. The whole-history helper called 12-21 stale because
    // the newest bar was not the session.
    const db = fakeDb({ bars: history("2026-12-22") });

    const asOf = await evaluateTradabilityAsOf(db, "sym-1", day("2026-12-21"));

    expect(asOf.reasons).not.toContain(TRADABILITY_REASON.STALE_DATA);
    expect(asOf.passed).toBe(true);
  });

  it("still reports stale data when the symbol has no bar on the session", async () => {
    const db = fakeDb({ bars: history("2026-12-18") });
    const asOf = await evaluateTradabilityAsOf(db, "sym-1", day("2026-12-21"));
    expect(asOf.reasons).toContain(TRADABILITY_REASON.STALE_DATA);
  });
});
