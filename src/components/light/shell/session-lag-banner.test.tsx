import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  SessionLagBanner,
  resolveFreshnessBanner,
  sessionLagTone,
  type SessionLagDto,
} from "./session-lag-banner";

const OK: SessionLagDto = {
  expectedSession: "2026-12-21",
  benchmarkSession: "2026-12-21",
  equitySession: "2026-12-21",
  benchmarkLagSessions: 0,
  equityLagSessions: 0,
  lagSessions: 0,
  level: "ok",
  behind: null,
  message: null,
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

describe("sessionLagTone", () => {
  it("bốn mức", () => {
    expect([OK, LATE, STALLED, UNKNOWN].map(sessionLagTone)).toEqual([null, "warn", "error", "error"]);
  });
});
