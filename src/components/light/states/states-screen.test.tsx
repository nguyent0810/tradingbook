import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { TERMINAL_SCREENS } from "@/lib/terminal/nav";
import { COLOR_TOKENS, METRICS, PROVENANCE, StatesScreen, TYPE_TOKENS, sentenceCase } from "./states-screen";

const html = renderToStaticMarkup(<StatesScreen />);

describe("StatesScreen", () => {
  it("dựng bằng lớp giao diện nhẹ, không còn primitive terminal F8", () => {
    expect(html).toContain('data-testid="states-screen"');
    expect(html).toContain('class="lt-page"');
    expect(html).toContain("lt-card");
    expect(html).not.toMatch(/class="[^"]*\b(f8|tm-)[\w-]*/);
    expect(html.match(/<h1 /g)).toHaveLength(1);
  });

  it("đủ các mẫu trạng thái: đang tải, lỗi kèm bằng chứng, dữ liệu cũ, 4 trạng thái rỗng", () => {
    expect(html).toContain('aria-busy="true"');
    expect(html.match(/class="lt-sts-skel__row"/g)).toHaveLength(5);
    expect(html).toContain('class="lt-banner lt-banner--error" role="alert"');
    expect(html).toContain("connection refused");
    expect(html).toContain('href="/dashboard"');
    // Bốn mẫu của băng độ trễ dùng chung; mức ok không dựng băng.
    expect(html.match(/data-testid="session-lag-banner"/g)?.length).toBe(3);
    for (const level of ["ok", "late", "stalled", "unknown"]) {
      expect(html).toContain(`data-testid="lag-sample-${level}"`);
    }
    expect(html).not.toContain("24/08/2026");
    expect(html.match(/class="lt-sts-empty"/g)).toHaveLength(4);
  });

  it("giữ nguyên dữ liệu tham chiếu: mọi token, kích thước, nguồn và màn", () => {
    for (const row of COLOR_TOKENS) {
      expect(html).toContain(row.token);
      expect(html).toContain(`background:var(${row.token})`);
    }
    for (const row of [...TYPE_TOKENS, ...METRICS]) expect(html).toContain(row.key);
    for (const row of PROVENANCE) expect(html).toContain(`<span class="lt-pill">${row.value}</span>`);
    for (const screen of TERMINAL_SCREENS) {
      expect(html).toContain(screen.href);
      expect(html).toContain(sentenceCase(screen.label));
    }
  });

  it("phán quyết theo PLAYBOOK §9b: TRADE xanh, PROBE hổ phách, NO-TRADE đỏ", () => {
    expect(html).toContain('<span class="lt-pill lt-pill--up">TRADE</span>');
    expect(html).toContain('<span class="lt-pill lt-pill--warn">PROBE</span>');
    expect(html).toContain('<span class="lt-pill lt-pill--down">NO-TRADE</span>');
  });

  it("nhãn sentence case, không còn chữ in hoa toàn bộ của terminal", () => {
    expect(sentenceCase("CHI TIẾT MÃ")).toBe("Chi tiết mã");
    for (const caps of ["TẢI LẠI", "XEM ĐƯỜNG ỐNG", "TOKEN MÀU", "TRONG NAV", "ĐIỀU KHIỂN", "KHÔNG PHẢI MÀN"]) {
      expect(html).not.toContain(caps);
    }
  });
});
