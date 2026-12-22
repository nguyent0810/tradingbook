import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AgentProfileView, BattleDetailView, OpsView, TimelineView } from "./sub-views";

describe("trang con Đấu trường", () => {
  it("hồ sơ tác tử thiếu dữ liệu thì hiện dấu gạch và lời giải thích, không hiện số 0", () => {
    const html = renderToStaticMarkup(
      <AgentProfileView name="Kiên nhẫn" style="swing" slug="kien-nhan" dna={null} calibration={null} evolution={null} />
    );
    expect(html).toContain("Chưa đủ quyết định");
    expect(html).not.toContain("0,000");
    expect(html).toContain('href="/paper-lab"');
  });

  it("hồ sơ tác tử đổi tỉ lệ sang phần trăm", () => {
    const html = renderToStaticMarkup(
      <AgentProfileView
        name="Kiên nhẫn"
        style="swing"
        slug="kien-nhan"
        dna={{ avgConfidence: 0.62, tradeFrequency: 0.4, specializationScore: 0.5, loves: ["breakout"], avoids: [] }}
        calibration={{ brierScore: 0.213, overconfidence: 0.081 }}
        evolution={{ score: 0.5, trend: "UP" }}
      />
    );
    expect(html).toContain("62%");
    expect(html).toContain("8,1%");
    expect(html).toContain("0,213");
    expect(html).toContain("breakout");
  });

  it("trận đấu dịch kết quả sang tiếng Việt và giữ test id cũ", () => {
    const row = { id: "1", agent: "A", action: "BUY", confidence: 0.7, explanation: "vì lý do" };
    const html = renderToStaticMarkup(
      <BattleDetailView
        symbol="FPT"
        sessionLabel="15/12/2026"
        rows={[
          { ...row, result: "WIN" },
          { ...row, id: "2", result: "LOSS" },
          { ...row, id: "3", result: "PENDING" },
        ]}
      />
    );
    expect(html).toContain('data-testid="battle-replay-detail"');
    expect(html).toContain("lt-pill--up");
    expect(html).toContain(">Sai<");
    expect(html).toContain("Chờ kết quả");
    expect(html).not.toContain(">WIN<");
  });

  it("vận hành tô đỏ job có lỗi, job không lỗi thì không", () => {
    const html = renderToStaticMarkup(
      <OpsView
        eventsLast24h={12}
        lastPaperLabRun={null}
        lastAnalyticsRun="21/12/2026 18:00:00"
        jobs={[
          { jobName: "ok-job", count: 5, errors: 0, avgLatencyMs: 120 },
          { jobName: "bad-job", count: 7, errors: 2, avgLatencyMs: 900 },
        ]}
      />
    );
    expect(html.match(/var\(--lt-down\)/g)).toHaveLength(1);
    expect(html).toContain("21/12/2026 18:00:00");
  });

  it("phiên nói rõ khi danh sách quyết định bị cắt bớt", () => {
    const html = renderToStaticMarkup(
      <TimelineView
        sessionLabel="15/12/2026"
        regime={null}
        decisions={[{ agent: "a", symbol: "FPT", action: "BUY", confidence: 0.5 }]}
        decisionTotal={55}
        rankings={[]}
      />
    );
    expect(html).toContain("Hiện 1 trên 55 quyết định.");
    expect(html).toContain("Phiên này chưa có xếp hạng.");
  });
});
