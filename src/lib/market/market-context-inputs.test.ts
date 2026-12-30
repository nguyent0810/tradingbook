import { describe, expect, it } from "vitest";
import {
  computeSymbolForeignRollup,
  computeSymbolVolumeContext,
  type DailyBarPoint,
  type ForeignDailyPoint,
} from "./compute-market-context";
import { loadForeignContextRows, loadVolumeContextBars } from "./market-context-inputs";

const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i));
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** Uneven on purpose: a sum over other sessions, or in another order, gives another number. */
const bar = (i: number): DailyBarPoint => ({
  date: day(i),
  open: 10,
  high: 11,
  low: 9,
  close: 10 + i / 7,
  volume: 100_000.1 + ((i * 7919) % 1013) / 3,
});

function barsDb(stored: DailyBarPoint[]) {
  const read = { rows: 0 };
  const prisma = {
    stockDailyBar: {
      findMany: async (args: { where: { date: { lte: Date } }; orderBy: { date: "asc" | "desc" }; take?: number }) => {
        const rows = stored
          .filter((b) => b.date <= args.where.date.lte)
          .sort((a, b) => (a.date.getTime() - b.date.getTime()) * (args.orderBy.date === "asc" ? 1 : -1))
          .slice(0, args.take);
        read.rows += rows.length;
        return rows;
      },
    },
  };
  return { prisma: prisma as never, read };
}

function foreignDb(stored: (ForeignDailyPoint & { symbolId: string })[]) {
  const read = { rows: 0 };
  const prisma = {
    foreignTradeDaily: {
      findMany: async (args: { where: { sessionDate: { gte?: Date; lte: Date } } }) => {
        const { gte, lte } = args.where.sessionDate;
        const rows = stored.filter((r) => r.sessionDate <= lte && (!gte || r.sessionDate >= gte));
        read.rows += rows.length;
        return rows;
      },
    },
  };
  return { prisma: prisma as never, read };
}

describe("loadVolumeContextBars", () => {
  it.each([
    ["a long history", range(400), 380],
    ["exactly 21 bars", range(21), 20],
    ["20 bars: no average yet", range(20), 19],
    ["one bar", [0], 0],
    ["a symbol that did not trade on the session", range(100), 150],
    ["a history with holes", range(200).filter((i) => i % 3 !== 1), 198],
  ])("gives the figures of the whole history: %s", async (_name, days, session) => {
    const { prisma, read } = barsDb(days.map(bar));
    const whole = days.filter((i) => i <= session).map(bar);
    const bounded = await loadVolumeContextBars(prisma, "s1", day(session));
    expect(computeSymbolVolumeContext(bounded, day(session))).toEqual(computeSymbolVolumeContext(whole, day(session)));
    expect(read.rows).toBeLessThanOrEqual(21);
  });
});

describe("loadForeignContextRows", () => {
  const point = (i: number, over: Partial<ForeignDailyPoint> = {}) => ({
    symbolId: "s1",
    sessionDate: day(i),
    netValueVnd: 1e9 + i * 1_234_567,
    dataQuality: "OK" as const,
    ...over,
  });
  const rollup = async (rows: ReturnType<typeof point>[], tradingDays: Date[], session: Date) => {
    const { prisma, read } = foreignDb(rows as never);
    const loaded = (await loadForeignContextRows(prisma, ["s1"], session, tradingDays)).get("s1") ?? [];
    const whole = rows.filter((r) => r.sessionDate <= session);
    expect(computeSymbolForeignRollup(loaded, session, tradingDays)).toEqual(
      computeSymbolForeignRollup(whole as never, session, tradingDays)
    );
    return { read, result: computeSymbolForeignRollup(loaded, session, tradingDays) };
  };

  it("reads ten sessions and gives the same 1, 5 and 10 day sums", async () => {
    const { read, result } = await rollup(range(120).map((i) => point(i)), range(120).map(day), day(119));
    expect(read.rows).toBe(10);
    expect(result.foreignNetValue10d).not.toBeNull();
  });

  it("agrees when a session in the window has no row, or the calendar is short", async () => {
    await rollup(range(60).filter((i) => i !== 55).map((i) => point(i)), range(60).map(day), day(59));
    await rollup(range(60).map((i) => point(i)), range(60).slice(-4).map(day), day(59));
    await rollup(range(60).map((i) => point(i)), [], day(59));
  });
});
