import { describe, expect, it } from "vitest";
import { decideFallback, importWindowStart } from "./fallback-gate.mjs";

const at = (iso) => new Date(iso);
const runs = (...createdAt) => createdAt.map((c) => ({ createdAt: c }));

describe("importWindowStart", () => {
  it("is today 09:00 UTC once that time has passed, else yesterday's", () => {
    expect(importWindowStart(at("2026-12-22T11:17:00Z")).toISOString()).toBe("2026-12-22T09:00:00.000Z");
    expect(importWindowStart(at("2026-12-22T09:00:00Z")).toISOString()).toBe("2026-12-22T09:00:00.000Z");
    expect(importWindowStart(at("2026-12-23T04:00:00Z")).toISOString()).toBe("2026-12-22T09:00:00.000Z");
  });

  it("crosses a month boundary", () => {
    expect(importWindowStart(at("2027-01-01T03:00:00Z")).toISOString()).toBe("2026-12-31T09:00:00.000Z");
  });
});

describe("decideFallback", () => {
  it("cancels when the primary run of this window succeeded", () => {
    const d = decideFallback(at("2026-12-22T11:17:00Z"), runs("2026-12-22T09:17:30Z", "2026-12-21T09:17:00Z"));
    expect(d.cancel).toBe(true);
  });

  it("runs when yesterday's import finished late but today's has not happened (the age-rule bug)", () => {
    // Yesterday's fallback was created 20:00 UTC and succeeded ~20:30: only ~15 h old at 11:17 today.
    const d = decideFallback(at("2026-12-22T11:17:00Z"), runs("2026-12-21T20:00:00Z"));
    expect(d.cancel).toBe(false);
  });

  it("a fallback delayed into the next morning still answers for yesterday's window", () => {
    const now = at("2026-12-23T04:00:00Z"); // 11:00 ICT, mid-session
    expect(decideFallback(now, runs("2026-12-22T09:17:30Z")).cancel).toBe(true);
    expect(decideFallback(now, runs("2026-12-21T09:17:30Z")).cancel).toBe(false);
  });

  it("a run created before the window opened does not count, even minutes before", () => {
    const d = decideFallback(at("2026-12-22T11:17:00Z"), runs("2026-12-22T08:59:59Z"));
    expect(d.cancel).toBe(false);
  });

  it("runs when there is no history or the list is unreadable", () => {
    expect(decideFallback(at("2026-12-22T11:17:00Z"), []).cancel).toBe(false);
    expect(decideFallback(at("2026-12-22T11:17:00Z"), null).cancel).toBe(false);
    expect(decideFallback(at("2026-12-22T11:17:00Z"), [{ createdAt: "garbage" }, 7]).cancel).toBe(false);
  });
});
