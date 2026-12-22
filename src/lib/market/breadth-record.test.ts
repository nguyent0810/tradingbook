import { describe, expect, it } from "vitest";
import type { BreadthContext } from "./breadth-context";
import {
  BREADTH_ENGINE_VERSION,
  breadthContextFromRecord,
  breadthRecordFromContext,
} from "./breadth-record";

const full: BreadthContext = {
  sessionDate: "2026-12-21",
  tradedN: 402,
  suppliedN: 420,
  regime: "NARROW_RALLY",
  index: { close: 1712.4, ma50: 1690.1, ma200: 1601.7 },
  aboveMa50: { pct: 38.2, n: 398 },
  aboveMa200: { pct: 51.0, n: 371 },
  yearExtremes: { highs: 6, lows: 41, n: 360 },
  relative: [
    { sessions: 5, equalWeightPct: -1.2, indexPct: 0.8, n: 400 },
    { sessions: 20, equalWeightPct: -3.4, indexPct: 2.1, n: 395 },
  ],
  limitDown: { count: 7, runOfTwoOrMore: 2, n: 380, unknownBand: 22 },
};

describe("breadthRecordFromContext", () => {
  it("flattens every figure and stamps the engine version", () => {
    const r = breadthRecordFromContext(full);
    expect(r.sessionDate.toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(r).toMatchObject({
      tradedN: 402,
      suppliedN: 420,
      regime: "NARROW_RALLY",
      indexClose: 1712.4,
      aboveMa50Pct: 38.2,
      aboveMa50N: 398,
      yearHighs: 6,
      yearLows: 41,
      yearExtremesN: 360,
      limitDownCount: 7,
      limitDownRun2: 2,
      limitDownN: 380,
      limitDownUnknownBand: 22,
      engineVersion: BREADTH_ENGINE_VERSION,
    });
    expect(r.relative).toEqual(full.relative);
    expect(r.relative).not.toBe(full.relative);
  });

  it("keeps unmeasured figures as null, never as zero", () => {
    const thin: BreadthContext = {
      ...full,
      regime: null,
      index: { close: 1700, ma50: null, ma200: null },
      aboveMa50: null,
      aboveMa200: null,
      yearExtremes: null,
      relative: [],
    };
    const r = breadthRecordFromContext(thin);
    expect(r).toMatchObject({
      regime: null,
      indexMa50: null,
      aboveMa50Pct: null,
      aboveMa50N: null,
      aboveMa200Pct: null,
      yearHighs: null,
      yearExtremesN: null,
    });
    expect(breadthContextFromRecord(r)).toEqual(thin);
  });
});

describe("breadthContextFromRecord", () => {
  it("round-trips a full context", () => {
    expect(breadthContextFromRecord(breadthRecordFromContext(full))).toEqual(full);
  });

  it("drops malformed relative entries read back from JSON", () => {
    const row = { ...breadthRecordFromContext(full), relative: [full.relative[0], { sessions: "5" }, null] };
    expect(breadthContextFromRecord(row).relative).toEqual([full.relative[0]]);
    expect(breadthContextFromRecord({ ...row, relative: "nope" }).relative).toEqual([]);
  });
});
