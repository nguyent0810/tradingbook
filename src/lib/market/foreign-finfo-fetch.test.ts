import { describe, expect, it, vi } from "vitest";
import { FinfoFormatError } from "@/lib/market/foreign-finfo";
import { fetchFinfoForeignSession } from "@/lib/market/foreign-finfo-fetch";

const SESSION = "2026-12-21";
const AFTER_CLOSE = new Date("2026-12-21T09:00:00.000Z"); // 16:00 ICT

function apiRows(count: number, buyVol = 1000) {
  return Array.from({ length: count }, (_, i) => ({
    code: `S${String(i).padStart(3, "0")}`,
    type: "STOCK",
    tradingDate: SESSION,
    floor: "HOSE",
    buyVal: buyVol * 20_000,
    sellVal: 0,
    netVal: buyVol * 20_000,
    buyVol,
    sellVol: 0,
    netVol: buyVol,
  }));
}
const answer = (data: unknown[], status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => ({ data, totalElements: data.length }),
});
const base = { sessionDate: SESSION, now: AFTER_CLOSE, retryWaitMs: () => 0, sleep: async () => {} };

describe("fetchFinfoForeignSession", () => {
  it("returns the session's rows with their source and capture method", async () => {
    const urls: string[] = [];
    const fetchImpl = vi.fn(async (url: string) => {
      urls.push(url);
      return answer(apiRows(30));
    });

    const result = await fetchFinfoForeignSession({ ...base, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(urls[0]).toBe(
      "https://api-finfo.vndirect.com.vn/v4/foreigns?q=tradingDate:2026-12-21&size=5000"
    );
    expect(result).toMatchObject({
      ok: true,
      file: {
        meta: {
          source: "vndirect:finfo",
          captureMethod: "vndirect_finfo_eod",
          sessionDate: SESSION,
          fetchedAt: AFTER_CLOSE.toISOString(),
          rowCount: 30,
          activeHoseInstruments: 30,
        },
      },
    });
    expect(result.ok && result.file.rows[0]).toMatchObject({ symbol: "S000", buyVolume: 1000 });
  });

  it("does not call the source for a session that is still open", async () => {
    const fetchImpl = vi.fn(async () => answer(apiRows(30)));

    const result = await fetchFinfoForeignSession({
      ...base,
      now: new Date("2026-12-21T06:12:00.000Z"), // 13:12 ICT
      fetchImpl,
    });

    expect(result).toMatchObject({ ok: false, refusal: "session_in_progress" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an all-zero session and a day without rows instead of returning them", async () => {
    expect(
      await fetchFinfoForeignSession({ ...base, fetchImpl: async () => answer(apiRows(400, 0)) })
    ).toMatchObject({ ok: false, refusal: "all_zero_session" });
    expect(
      await fetchFinfoForeignSession({ ...base, fetchImpl: async () => answer([]) })
    ).toMatchObject({ ok: false, refusal: "no_rows" });
  });

  it("retries a server error and a network error, then succeeds", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(answer([], 503))
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(answer(apiRows(30)));

    const result = await fetchFinfoForeignSession({ ...base, fetchImpl });

    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(result.ok).toBe(true);
  });

  it("throws after the last attempt fails", async () => {
    const fetchImpl = vi.fn(async () => answer([], 502));
    await expect(fetchFinfoForeignSession({ ...base, fetchImpl })).rejects.toThrow(
      "finfo foreigns: request failed for 2026-12-21: HTTP 502"
    );
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not retry a client error", async () => {
    const fetchImpl = vi.fn(async () => answer([], 404));
    await expect(fetchFinfoForeignSession({ ...base, fetchImpl })).rejects.toThrow(
      "finfo foreigns: HTTP 404 for 2026-12-21"
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not retry a changed response format", async () => {
    const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ rows: [] }) }));
    await expect(fetchFinfoForeignSession({ ...base, fetchImpl })).rejects.toBeInstanceOf(
      FinfoFormatError
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
