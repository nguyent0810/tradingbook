import type { CommentaryRawFacts } from "./commentary-input";
import type { CommentaryInput } from "./provider";

/** Shared test data for the commentary tests (not imported by app code). */

/** Monday 2026-12-14, evening in Vietnam (21:00 ICT = 14:00 UTC). */
export const NOW = new Date("2026-12-14T14:00:00.000Z");

export function rawFacts(over: Partial<CommentaryRawFacts> = {}): CommentaryRawFacts {
  return {
    sessionDate: new Date("2026-12-14T00:00:00.000Z"),
    indexClose: 1250.35,
    prevIndexClose: 1240,
    marketContext: {
      vnindexClose: 1250.35,
      vnindexMa20: 1235.5,
      vnindexMa50: 1260.1,
      vnindexVolRatioMa20: 1.42,
      gate1Level: "WARNING",
      foreignNetValue1d: -458_370_000_000,
      foreignNetValue5d: 120_000_000_000,
      foreignNetValue10d: null,
      foreignCoveragePct: 0.973,
    },
    breadth: { advancers: 210, decliners: 150, unchanged: 40 },
    structure: null,
    ...over,
  };
}

export const INPUT: CommentaryInput = {
  sessionDate: "2026-12-14",
  vnindex: {
    close: 1250.35,
    prevClose: 1240,
    changePct: 0.83,
    ma20: 1235.5,
    ma50: 1260.1,
    closeVsMa20Pct: 1.2,
    closeVsMa50Pct: -0.77,
    volRatioMa20: 1.42,
  },
  gate1: { level: "WARNING" },
  foreign: { net1dBn: -458.4, net5dBn: 120, net10dBn: null, coveragePct: 97.3 },
  breadth: { advancers: 210, decliners: 150, unchanged: 40, total: 400, pctAdvancing: 52.5 },
  structure: null,
};
