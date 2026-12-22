import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionLagDto } from "@/lib/market/session-lag";
import {
  FreshnessBanner,
  SessionLagBanner,
  lagCoversEquity,
  resolveFreshnessBanner,
  sessionLagTone,
} from "./session-lag-banner";

const OK: SessionLagDto = {
  expectedSession: "2026-12-21",
  benchmarkSession: "2026-12-21",
  equitySession: "2026-12-21",
  benchmarkLagSessions: 0,
  equityLagSessions: 0,
  lagSessions: 0,
  level: "ok",
  lagIsLowerBound: false,
  behind: null,
  missing: null,
  message: null,
  holidaysKnown: true,
};
const LATE: SessionLagDto = {
  ...OK,
  equitySession: "2026-12-18",
  equityLagSessions: 1,
  lagSessions: 1,
  level: "late",
  behind: "equity",
  message: "Nến cổ phiếu mới tới phiên 18/12/2026, chậm 1 phiên.",
};
const STALLED: SessionLagDto = {
  ...LATE,
  lagSessions: 4,
  level: "stalled",
  behind: "both",
  message: "Dữ liệu đã chậm 4 phiên so với phiên 21/12/2026.",
};
const UNKNOWN: SessionLagDto = {
  ...OK,
  benchmarkSession: null,
  equitySession: null,
  benchmarkLagSessions: null,
  equityLagSessions: null,
  lagSessions: null,
  level: "unknown",
  missing: "both",
  message: "Chưa có nến nào để đối chiếu với phiên 21/12/2026.",
};

const html = (lag: SessionLagDto | null, consequence?: string) =>
  renderToStaticMarkup(<SessionLagBanner lag={lag} consequence={consequence} />);

describe("SessionLagBanner", () => {
  it("ok và null: không hiện gì", () => {
    expect(html(OK)).toBe("");
    expect(html(null)).toBe("");
  });

  it("late: băng mức thường, câu của BE hiện nguyên văn", () => {
    const out = html(LATE);
    expect(out).toContain('class="lt-banner"');
    expect(out).toContain('role="status"');
    expect(out).toContain('data-level="late"');
    expect(out).toContain(LATE.message);
    expect(out).not.toContain("lt-banner--error");
  });

  it("stalled: băng mức lỗi", () => {
    const out = html(STALLED);
    expect(out).toContain("lt-banner--error");
    expect(out).toContain('role="alert"');
    expect(out).toContain(STALLED.message);
  });

  it("stalled vì một chuỗi không có nến: tiêu đề nói thiếu, không nói đã ngừng", () => {
    const out = html({
      ...STALLED,
      benchmarkSession: null,
      benchmarkLagSessions: null,
      behind: "equity",
      missing: "benchmark",
      message: "Chưa có nến VN-Index nào.",
    });
    expect(out).toContain("lt-banner--error");
    expect(out).toContain("Thiếu dữ liệu thị trường");
    expect(out).not.toContain("đã ngừng cập nhật");
    expect(html(STALLED)).toContain("đã ngừng cập nhật");
  });

  it("unknown: băng mức lỗi, không khẳng định là dữ liệu đã dừng", () => {
    const out = html(UNKNOWN);
    expect(out).toContain("lt-banner--error");
    expect(out).toContain("Chưa xác định được độ trễ");
    expect(out).not.toContain("đã ngừng cập nhật");
  });

  it("trễ mà thiếu câu hiển thị: vẫn hiện băng, không bịa số phiên", () => {
    const out = html({ ...STALLED, message: null });
    expect(out).toContain("lt-banner--error");
    expect(out).toContain("Chưa có mô tả chi tiết");
    expect(out).not.toMatch(/\d+ phiên/);
  });

  it("câu hệ quả của màn đi sau câu của BE", () => {
    const out = html(LATE, "Đừng dùng các con số này cho hôm nay.");
    expect(out.indexOf(LATE.message!)).toBeLessThan(out.indexOf("Đừng dùng các con số này"));
  });
});

describe("resolveFreshnessBanner", () => {
  const stale = { sessionLabel: "18/12/2026", consequence: "Thiết lập bên dưới chưa tính phiên mới." };

  it("BE báo trễ: chỉ băng dùng chung, mượn câu hệ quả của màn", () => {
    expect(resolveFreshnessBanner(LATE, stale)).toEqual({ kind: "lag", lag: LATE, consequence: stale.consequence });
    expect(resolveFreshnessBanner(STALLED, null)).toEqual({ kind: "lag", lag: STALLED, consequence: null });
  });

  it("BE báo ok hoặc chưa có dữ liệu độ trễ: băng của màn hiện như cũ", () => {
    expect(resolveFreshnessBanner(OK, stale)).toEqual({ kind: "screen", stale });
    expect(resolveFreshnessBanner(null, stale)).toEqual({ kind: "screen", stale });
  });

  it("không có gì để báo", () => {
    expect(resolveFreshnessBanner(OK, null)).toBeNull();
    expect(resolveFreshnessBanner(undefined, null)).toBeNull();
  });
});

describe("FreshnessBanner", () => {
  const stale = { sessionLabel: "18/12/2026", consequence: "Thiết lập bên dưới chưa tính phiên mới." };
  const out = (lag: SessionLagDto | null, s: typeof stale | null, fb?: string) =>
    renderToStaticMarkup(<FreshnessBanner lag={lag} stale={s} fallbackConsequence={fb} />);

  it("không bao giờ dựng hai băng cho cùng một ý", () => {
    const both = out(LATE, stale);
    expect(both.match(/lt-banner"|lt-banner /g)?.length).toBe(1);
    expect(both).toContain("session-lag-banner");
    expect(both).toContain(stale.consequence);
    expect(both).not.toContain("Dữ liệu đang dừng ở phiên");
  });

  it("BE báo ok: băng của màn hiện như cũ", () => {
    const o = out(OK, stale);
    expect(o).toContain("Dữ liệu đang dừng ở phiên 18/12/2026");
    expect(o).not.toContain("session-lag-banner");
  });

  it("màn không có stale riêng: dùng câu hệ quả dự phòng của màn", () => {
    expect(out(STALLED, null, "Giá hiện tại có thể chưa tính phiên gần nhất.")).toContain(
      "Giá hiện tại có thể chưa tính phiên gần nhất."
    );
    expect(out(OK, null, "Giá hiện tại có thể chưa tính phiên gần nhất.")).toBe("");
  });
});

describe("sessionLagTone", () => {
  it("bốn mức", () => {
    expect([OK, LATE, STALLED, UNKNOWN].map(sessionLagTone)).toEqual([null, "warn", "error", "error"]);
  });
});

describe("lagCoversEquity", () => {
  it("đúng khi băng đang bật và nến cổ phiếu chậm hoặc không có", () => {
    expect(lagCoversEquity(LATE)).toBe(true); // behind: equity
    expect(lagCoversEquity(STALLED)).toBe(true); // behind: both
    expect(lagCoversEquity(UNKNOWN)).toBe(true); // missing: both
    expect(lagCoversEquity({ ...STALLED, behind: null, missing: "equity" })).toBe(true);
  });

  it("sai khi chỉ VN-Index chậm, khi ok, hoặc khi chưa có dữ liệu độ trễ", () => {
    expect(lagCoversEquity({ ...LATE, behind: "benchmark" })).toBe(false);
    expect(lagCoversEquity({ ...STALLED, behind: null, missing: "benchmark" })).toBe(false);
    expect(lagCoversEquity(OK)).toBe(false);
    expect(lagCoversEquity(null)).toBe(false);
  });
});
