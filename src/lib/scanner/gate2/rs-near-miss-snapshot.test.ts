import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RsNearMissWatchlistRow } from "./rs-near-miss-watchlist";
import type { EarlyEntryDisplayMetadata } from "@/lib/scanner/early-entry/types";

const computeMock = vi.fn();
const expectedSessionMock = vi.fn();
const earlyEntryFlagMock = vi.fn(() => false);

vi.mock("./rs-near-miss-watchlist", () => ({
  computeRsNearMissWatchlistFromDb: (...args: unknown[]) => computeMock(...args),
}));
vi.mock("@/lib/scanner/expected-session", () => ({
  getExpectedLatestSessionFromIndexBars: (...args: unknown[]) => expectedSessionMock(...args),
}));
vi.mock("@/lib/scanner/early-entry/feature-flag", () => ({
  isEarlyEntryV1Enabled: () => earlyEntryFlagMock(),
}));

import {
  RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION,
  RS_NEAR_MISS_SNAPSHOT_ROW_CAP,
  applyRsNearMissOptions,
  fromRsNearMissSnapshotPayload,
  hasRsNearMissSnapshotForExpectedSession,
  loadRsNearMissUniverse,
  parseRsNearMissSnapshotPayload,
  refreshRsNearMissSnapshot,
  toRsNearMissSnapshotPayload,
  type RsNearMissScanResult,
} from "./rs-near-miss-snapshot";

const SESSION = new Date("2026-12-05T00:00:00.000Z");

function row(symbol: string, rs20: number): RsNearMissWatchlistRow {
  return {
    symbol,
    sessionDate: "2026-12-05",
    rs20SpreadPct: rs20,
    rs50SpreadPct: null,
    terminalCode: null,
    terminalCategory: "structure",
    failedGate2Because: "x",
    topRejectionReason: "y",
    stageRank: 1,
    distanceToPullbackZoneFrac: 0.02,
    rankScore: 1.5,
    lastVolume: 1000,
    rsDiagnosticSummary: "z",
  };
}

function ee(score: number): EarlyEntryDisplayMetadata {
  return { earlyReversalScore: score } as unknown as EarlyEntryDisplayMetadata;
}

/** Already ranked, as the scan returns them. */
const RANKED = ["AAA", "BBB", "CCC", "DDD", "EEE"].map((s, i) => row(s, 10 - i));

function universe(withEarlyEntry = false): RsNearMissScanResult {
  return {
    expectedLatestSession: SESSION,
    tradabilityPassedCount: 42,
    rows: RANKED,
    earlyEntryBySymbol: withEarlyEntry
      ? new Map(RANKED.map((r, i) => [r.symbol, i === 1 ? null : ee(i)]))
      : undefined,
  };
}

/** What the live scan does with options: drop excluded rows, then slice (clamped). */
function liveScanEquivalent(rows: RsNearMissWatchlistRow[], exclude: string[], limit?: number) {
  const ex = new Set(exclude.map((s) => s.trim().toUpperCase()).filter(Boolean));
  return rows.filter((r) => !ex.has(r.symbol)).slice(0, Math.max(1, Math.min(limit ?? 20, 100)));
}

describe("applyRsNearMissOptions", () => {
  it.each([
    { exclude: [], limit: 2 },
    { exclude: ["BBB"], limit: 2 },
    { exclude: [" bbb ", "ddd"], limit: 3 },
    { exclude: ["ZZZ"], limit: undefined },
    { exclude: [], limit: 0 },
    { exclude: [], limit: 500 },
  ])("matches the live scan's filter-then-slice for %o", ({ exclude, limit }) => {
    const out = applyRsNearMissOptions(universe(), { excludeSymbols: exclude, limit });
    expect(out.rows).toEqual(liveScanEquivalent(RANKED, exclude, limit));
    expect(out.tradabilityPassedCount).toBe(42);
    expect(out.expectedLatestSession).toBe(SESSION);
  });

  it("keeps early-entry metadata only for the rows it returns, including explicit nulls", () => {
    const out = applyRsNearMissOptions(universe(true), { excludeSymbols: ["AAA"], limit: 2 });
    expect(out.rows.map((r) => r.symbol)).toEqual(["BBB", "CCC"]);
    expect([...out.earlyEntryBySymbol!.entries()]).toEqual([
      ["BBB", null],
      ["CCC", ee(2)],
    ]);
  });

  it("leaves early-entry undefined when the scan had none", () => {
    expect(applyRsNearMissOptions(universe(false), { limit: 3 }).earlyEntryBySymbol).toBeUndefined();
  });
});

describe("snapshot payload", () => {
  it("round-trips rows and early-entry through JSON", () => {
    const u = universe(true);
    const payload = toRsNearMissSnapshotPayload(u)!;
    const stored = JSON.parse(JSON.stringify(payload));
    const parsed = parseRsNearMissSnapshotPayload(stored)!;
    const back = fromRsNearMissSnapshotPayload({
      sessionDate: SESSION,
      tradabilityPassedCount: 42,
      payload: parsed,
    });
    expect(back.rows).toEqual(u.rows);
    expect([...back.earlyEntryBySymbol!.entries()]).toEqual([...u.earlyEntryBySymbol!.entries()]);
  });

  it("refuses to store NaN / Infinity, which JSON would silently turn into null", () => {
    const bad = { ...universe(), rows: [{ ...row("AAA", 5), rankScore: Number.NaN }] };
    expect(toRsNearMissSnapshotPayload(bad)).toBeNull();
    const inf = { ...universe(), rows: [{ ...row("AAA", 5), distanceToPullbackZoneFrac: Infinity }] };
    expect(toRsNearMissSnapshotPayload(inf)).toBeNull();
  });

  it.each([null, 1, "x", {}, { rows: "x" }, { rows: [{ symbol: 1 }] }, { rows: [], earlyEntry: [] }])(
    "treats a malformed stored payload as a miss: %o",
    (bad) => {
      expect(parseRsNearMissSnapshotPayload(bad)).toBeNull();
    }
  );
});

function prismaWith(found: unknown, opts: { throwOnRead?: boolean } = {}) {
  return {
    rsNearMissSnapshot: {
      findUnique: vi.fn(async () => {
        if (opts.throwOnRead) throw new Error('relation "rs_near_miss_snapshots" does not exist');
        return found;
      }),
      upsert: vi.fn(async () => ({})),
    },
  } as never;
}

function storedRow(overrides: Record<string, unknown> = {}) {
  return {
    sessionDate: SESSION,
    formatVersion: RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION,
    earlyEntryEnabled: false,
    tradabilityPassedCount: 42,
    payload: JSON.parse(JSON.stringify(toRsNearMissSnapshotPayload(universe())!)),
    ...overrides,
  };
}

describe("loadRsNearMissUniverse", () => {
  beforeEach(() => {
    computeMock.mockReset();
    expectedSessionMock.mockReset();
    earlyEntryFlagMock.mockReset();
    earlyEntryFlagMock.mockReturnValue(false);
    expectedSessionMock.mockResolvedValue(SESSION);
    computeMock.mockResolvedValue({ ...universe(), tradabilityPassedCount: 7 });
  });

  it("serves the stored snapshot without scanning", async () => {
    const out = await loadRsNearMissUniverse(prismaWith(storedRow()));
    expect(out.source).toBe("snapshot");
    expect(out.rows).toEqual(RANKED);
    expect(out.tradabilityPassedCount).toBe(42);
    expect(computeMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no row for the session", null],
    ["an older format version", storedRow({ formatVersion: RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION + 1 })],
    ["a different early-entry flag", storedRow({ earlyEntryEnabled: true })],
    ["a malformed payload", storedRow({ payload: { rows: "nope" } })],
  ])("scans live (capped, unfiltered) on %s", async (_label, found) => {
    const out = await loadRsNearMissUniverse(prismaWith(found));
    expect(out.source).toBe("live");
    expect(out.tradabilityPassedCount).toBe(7);
    expect(computeMock).toHaveBeenCalledWith(expect.anything(), {
      limit: RS_NEAR_MISS_SNAPSHOT_ROW_CAP,
    });
  });

  it("scans live when the snapshot read throws (e.g. table not migrated yet)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await loadRsNearMissUniverse(prismaWith(null, { throwOnRead: true }));
    expect(out.source).toBe("live");
    err.mockRestore();
  });

  it("propagates a live-scan failure (pages show their error state)", async () => {
    computeMock.mockRejectedValueOnce(new Error("db down"));
    await expect(loadRsNearMissUniverse(prismaWith(null))).rejects.toThrow("db down");
  });
});

describe("refreshRsNearMissSnapshot", () => {
  beforeEach(() => {
    computeMock.mockReset();
    earlyEntryFlagMock.mockReturnValue(false);
  });

  it("upserts the capped, unfiltered scan keyed by session", async () => {
    computeMock.mockResolvedValue(universe());
    const prisma = prismaWith(null) as unknown as {
      rsNearMissSnapshot: { upsert: ReturnType<typeof vi.fn> };
    };
    const r = await refreshRsNearMissSnapshot(prisma as never);
    expect(r).toMatchObject({ written: true, sessionDate: "2026-12-05", rows: RANKED.length });
    expect(computeMock).toHaveBeenCalledWith(expect.anything(), {
      limit: RS_NEAR_MISS_SNAPSHOT_ROW_CAP,
    });
    const arg = prisma.rsNearMissSnapshot.upsert.mock.calls[0]![0];
    expect(arg.where).toEqual({ sessionDate: SESSION });
    expect(arg.update.formatVersion).toBe(RS_NEAR_MISS_SNAPSHOT_FORMAT_VERSION);
    expect(arg.update.tradabilityPassedCount).toBe(42);
  });

  it("never throws: a scan failure reports written=false", async () => {
    computeMock.mockRejectedValue(new Error("timeout"));
    const r = await refreshRsNearMissSnapshot(prismaWith(null));
    expect(r).toMatchObject({ written: false, reason: "timeout" });
  });

  it("does not store a result with non-finite numbers", async () => {
    computeMock.mockResolvedValue({ ...universe(), rows: [{ ...row("AAA", 1), rankScore: NaN }] });
    const prisma = prismaWith(null) as unknown as {
      rsNearMissSnapshot: { upsert: ReturnType<typeof vi.fn> };
    };
    const r = await refreshRsNearMissSnapshot(prisma as never);
    expect(r.written).toBe(false);
    expect(prisma.rsNearMissSnapshot.upsert).not.toHaveBeenCalled();
  });
});

describe("hasRsNearMissSnapshotForExpectedSession", () => {
  beforeEach(() => {
    expectedSessionMock.mockReset();
    earlyEntryFlagMock.mockReturnValue(false);
  });

  it("is true only for a usable row of the expected session", async () => {
    expectedSessionMock.mockResolvedValue(SESSION);
    expect(await hasRsNearMissSnapshotForExpectedSession(prismaWith(storedRow()))).toBe(true);
    expect(await hasRsNearMissSnapshotForExpectedSession(prismaWith(null))).toBe(false);
    expect(
      await hasRsNearMissSnapshotForExpectedSession(prismaWith(null, { throwOnRead: true }))
    ).toBe(false);
  });

  it("is false when there is no index session", async () => {
    expectedSessionMock.mockResolvedValue(null);
    expect(await hasRsNearMissSnapshotForExpectedSession(prismaWith(storedRow()))).toBe(false);
  });
});
