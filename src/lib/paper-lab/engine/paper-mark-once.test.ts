import { afterEach, describe, expect, it, vi } from "vitest";
import { markPositionsAndDetectExits } from "@/lib/paper-lab/engine/paper-trading-engine";
import {
  START_CASH,
  freshPaperState,
  makeFakePaperPrisma,
  openPosition,
} from "@/lib/paper-lab/engine/fake-paper-db.test-helper";

const SESSION = new Date("2026-12-21T00:00:00.000Z");
const NEXT_SESSION = new Date("2026-12-22T00:00:00.000Z");

/** Inside stop 19 and target 24: nothing to do. */
const QUIET = { low: 19.6, high: 20.4, close: 20 };
/** Low under the stop. */
const THROUGH_STOP = { low: 18.5, high: 20.1, close: 18.8 };

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("paper-lab position check, once per session", () => {
  it("stamps a checked position with the session", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);

    await markPositionsAndDetectExits(makeFakePaperPrisma(state), SESSION, new Map([["AAA", QUIET]]));

    expect(state.positions[0]!.lastMarkedSession).toEqual(SESSION);
    expect(state.positions[0]!.status).toBe("OPEN");
  });

  it("does not check a position again for a session it was already checked for", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePaperPrisma(state);

    await markPositionsAndDetectExits(prisma, SESSION, new Map([["AAA", QUIET]]));
    // A second pass over the same session, whatever bar it is handed.
    const closed = await markPositionsAndDetectExits(prisma, SESSION, new Map([["AAA", THROUGH_STOP]]));

    expect(closed).toBe(0);
    expect(state.positions[0]!.status).toBe("OPEN");
    expect(state.portfolios.get("pf-1")!.cashVnd).toBe(START_CASH);
  });

  it("with trailing on, a repeated pass leaves the trail where the first pass put it", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "true");
    const state = freshPaperState([
      openPosition({ id: "pos-a", symbol: "AAA", takeProfitKvnd: 40, highWaterMarkKvnd: 20, trailingStopKvnd: 19 }),
    ]);
    const prisma = makeFakePaperPrisma(state);
    const rally = new Map([["AAA", { low: 20.2, high: 23, close: 22.8 }]]);

    await markPositionsAndDetectExits(prisma, SESSION, rally);
    const afterFirst = { ...state.positions[0]! };
    const closed = await markPositionsAndDetectExits(prisma, SESSION, rally);

    expect(afterFirst.lastMarkedSession).toEqual(SESSION);
    expect(afterFirst.highWaterMarkKvnd).toBe(23);
    expect(closed).toBe(0);
    expect(state.positions[0]).toEqual(afterFirst);
  });

  it("checks the position again on the next session", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([openPosition({ id: "pos-a", symbol: "AAA" })]);
    const prisma = makeFakePaperPrisma(state);

    await markPositionsAndDetectExits(prisma, SESSION, new Map([["AAA", QUIET]]));
    const closed = await markPositionsAndDetectExits(prisma, NEXT_SESSION, new Map([["AAA", THROUGH_STOP]]));

    expect(closed).toBe(1);
    expect(state.positions[0]).toMatchObject({
      status: "CLOSED",
      closedAt: NEXT_SESSION,
      lastMarkedSession: NEXT_SESSION,
    });
  });

  it("leaves alone a position opened after the session being checked", async () => {
    vi.stubEnv("PAPER_LAB_DNA_ENGINE", "false");
    const state = freshPaperState([
      openPosition({ id: "pos-a", symbol: "AAA", openedAt: NEXT_SESSION }),
    ]);

    const closed = await markPositionsAndDetectExits(
      makeFakePaperPrisma(state),
      SESSION,
      new Map([["AAA", THROUGH_STOP]])
    );

    expect(closed).toBe(0);
    expect(state.positions[0]!.status).toBe("OPEN");
    expect(state.positions[0]!.lastMarkedSession).toBeNull();
  });
});
