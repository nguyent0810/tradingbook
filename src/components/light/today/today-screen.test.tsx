import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { F1ViewModel } from "@/lib/dashboard/terminal/f1-view-model";
import { TodayScreen } from "./today-screen";
import { toSessionCommentaryView } from "@/lib/commentary/commentary-view";

const MODEL: F1ViewModel = {
  verdict: {
    level: "PROBE",
    code: "PROBE",
    color: "var(--tm-accent)",
    headBg: "var(--tm-head-probe)",
    headline: "Thăm dò khối lượng nhỏ",
    bookStance: "PROBE · giới hạn thăm dò",
    explanation: "Độ rộng thị trường suy yếu.",
    allocation: "20-40%",
    perTrade: "0,5%",
    confidenceLabel: "Trung bình",
    confidenceBars: 3,
    evidence: { label: "Chưa kiểm chứng (7/100)", href: "/docs/adr/0001" },
    provenance: "derived",
    untrusted: null,
  },
  blockers: [
    {
      tag: "Thị trường",
      title: "Độ rộng suy yếu",
      note: "42% mã trên MA20",
      color: "var(--tm-down)",
    },
  ],
  blockersEmptyReason: null,
  gate1Rows: [
    { key: "Cổng 1 · trực tiếp", value: "Cảnh báo", color: "var(--tm-accent)" },
    { key: "Cổng 1 · lần quét", value: "Đạt", color: "var(--tm-up)" },
    { key: "Nguồn chuẩn", value: "Trực tiếp (xấu hơn)", color: "var(--tm-down)" },
    { key: "Phán quyết dùng", value: "Cảnh báo", color: "var(--tm-accent)" },
  ],
  gate1Note: "Chế độ trực tiếp xấu hơn lần quét.",
  setups: [
    {
      symbol: "FPT",
      tier: "A",
      rankScore: 92.4,
      close: 138.2,
      changePct: 1.62,
      zoneLow: 133.5,
      zoneHigh: 136.8,
      stop: 129.4,
      target2R: 153.6,
      topRisk: { label: "CAO", text: "Một phiên giảm sàn đi xuyên vùng SL.", color: "var(--tm-down)" },
      suggestionUnavailable: null,
      rs20: 18.6,
      rsColor: "var(--tm-up)",
      healthLabel: "Tốt",
      healthScore: 88,
      healthColor: "var(--tm-up)",
      actionHint: "Chờ về vùng mua",
      spark: [130, 132, 136, 138.2],
    },
  ],
  setupsEmptyReason: null,
  setupsEvidence: { label: "Chưa kiểm chứng (12/100)", href: "https://example.test/adr-0001" },
  nearMiss: [
    {
      symbol: "SSI",
      status: "Gần thiết lập, chưa xác thực",
      statusColor: "var(--tm-accent)",
      reason: "rs20_below_threshold",
      reasonLabel: "RS20 chưa đủ ngưỡng",
      distancePct: -1.8,
      rs20: 4.2,
      rsColor: "var(--tm-ref)",
      waitFor: "RS20 ≥ 6",
    },
  ],
  nearMissEmptyReason: null,
  funnel: [
    { key: "Vũ trụ đã quét", value: 1605, pctOfUniverse: 100, barWidth: 100, color: "var(--tm-floor)" },
    { key: "Đạt cổng 2 · A/B", value: 5, pctOfUniverse: 0.31, barWidth: 6, color: "var(--tm-up)" },
  ],
  index: {
    latestClose: 1284.62,
    changePct: 0.84,
    points: [1273.88, 1284.62],
    firstLabel: "2026-08-24",
    lastLabel: "25/08/2026",
    error: null,
  },
  plan: [{ n: "1", title: "Theo dõi FPT", note: "Chờ về 133,5–136,8" }],
  watch: [
    {
      symbol: "FPT",
      state: "Sẵn sàng",
      stateColor: "var(--tm-up)",
      stateRank: 2,
      close: 138.2,
      changePct: null,
      rs20: 18.6,
      rsColor: "var(--tm-up)",
    },
  ],
  watchColumns: { changePct: false, rs20: true },
  watchTruncated: false,
  evidence: [
    { id: "e1", label: "VNINDEX vs MA50", display: "+3,5%", hint: null, provenance: "real" },
  ],
  scanRunId: "run_4182",
};

const WAIT = "RS20 ≥ 6 và đóng trên MA20";

function render(model: F1ViewModel) {
  return renderToStaticMarkup(<TodayScreen model={model} stale={null} loadError={null} />);
}

describe("TodayScreen — danh mục theo dõi và điều kiện chờ", () => {
  const near = { ...MODEL.nearMiss[0], waitFor: WAIT };
  const base: F1ViewModel = {
    ...MODEL,
    nearMiss: [near],
    plan: [{ n: "1", title: `Theo dõi ${near.symbol}`, note: "Điều kiện chờ từng mã: bấm vào mã ở “Đáng theo dõi”." }],
    watch: [
      { symbol: "AAA", state: "Theo dõi", stateColor: "red", stateRank: 1, close: 10.5, changePct: null, rs20: null, rsColor: "grey" },
      { symbol: "BBB", state: "Theo dõi", stateColor: "red", stateRank: 1, close: 20.25, changePct: null, rs20: null, rsColor: "grey" },
    ],
  };

  it("mỗi dòng danh mục có mã và giá; bỏ nhãn khi mọi dòng giống nhau", () => {
    const html = render(base);
    expect(html).toContain("10,50");
    expect(html).toContain("20,25");
    expect(html).not.toContain("THEO DÕI</span>");
  });

  it("giữ nhãn khi các dòng khác nhau", () => {
    const html = render({
      ...base,
      watch: [base.watch[0], { ...base.watch[1], state: "Sẵn sàng" }],
    });
    expect(html).toContain("Sẵn sàng");
  });

  it("câu điều kiện chờ không lặp ở danh sách hay kế hoạch, chỉ nằm trong ngăn mở khi bấm", () => {
    const html = render(base);
    expect(html.split(WAIT).length - 1).toBe(0);
  });
});

describe("TodayScreen — bảng danh mục theo dõi (màn rộng)", () => {
  it("dựng <table> có <th> cho từng cột, mỗi cột là nút sắp xếp có aria-sort", () => {
    const html = render(MODEL);
    expect(html).toContain('data-testid="watch-table"');
    for (const label of ["Mã", "Giá", "RS20", "Trạng thái"]) {
      expect(html).toMatch(new RegExp(`<th scope="col"[^>]*aria-sort="none"[^>]*><button type="button" class="lt-sort-btn">${label}`));
    }
    // Danh sách di động vẫn còn, CSS chọn cái nào hiện theo bề rộng.
    expect(html).toContain("lt-watch-list");
  });

  it("ẩn cột không có dữ liệu ở mọi dòng", () => {
    // Chỉ xét bảng danh mục: bảng thiết lập phía trên có cột "% ngày" riêng.
    const watchTable = (html: string) => {
      const start = html.indexOf('data-testid="watch-table"');
      return html.slice(start, html.indexOf("</table>", start));
    };
    const html = watchTable(render({ ...MODEL, watchColumns: { changePct: false, rs20: false } }));
    expect(html).toContain("Trạng thái");
    expect(html).not.toContain("% ngày");
    expect(html).not.toContain("RS20");
    const withChange = watchTable(render({ ...MODEL, watchColumns: { changePct: true, rs20: false } }));
    expect(withChange).toContain("% ngày");
  });
});

describe("TodayScreen — ngày phiên", () => {
  it("dòng phiên dữ liệu hiện dd/mm/yyyy, không hiện chuỗi ISO", () => {
    const html = render(MODEL);
    expect(html).toContain("Dữ liệu phiên 25/08/2026");
    expect(html).not.toContain("2026-08-25");
  });
});

describe("TodayScreen — thẻ rỗng và cột vô nghĩa", () => {
  it("không có thiết lập thì thu gọn một dòng, vẫn giữ lối Mở Thiết lập", () => {
    const html = render({ ...MODEL, setups: [], setupsEmptyReason: "Cổng 2 không có mã đạt." });
    expect(html).toContain('data-testid="setups-empty"');
    expect(html).toContain("Cổng 2 không có mã đạt.");
    expect(html).toContain('href="/setups"');
    expect(html).not.toContain("lt-empty\">Cổng 2");
  });

  it("Đáng theo dõi không dựng cột “—” khi không dòng nào có khoảng cách", () => {
    const html = render({ ...MODEL, nearMiss: [{ ...MODEL.nearMiss[0], distancePct: null }] });
    expect(html).toContain("lt-item lt-item--noend");
    const near = html.slice(html.indexOf('id="lt-near"'), html.indexOf('id="lt-watch"'));
    expect(near).not.toContain("—");
    expect(near).not.toContain("lt-item__end");
  });

  it("có khoảng cách thì vẫn hiện cột cách vùng", () => {
    const html = render(MODEL);
    expect(html).toContain("cách vùng");
  });
});

describe("TodayScreen — nhận định phiên (#31)", () => {
  const card = (html: string) => {
    const start = html.indexOf('data-testid="session-commentary"');
    return html.slice(start, html.indexOf("</section>", start));
  };

  it("không có bản ghi thì hiện “Chưa có nhận định”, không để trống", () => {
    const html = renderToStaticMarkup(<TodayScreen model={MODEL} stale={null} loadError={null} />);
    expect(card(html)).toContain("Chưa có nhận định");
  });

  it.each([
    ["ai", "Nhận định AI"],
    ["algorithm", "Nhận định tự động"],
  ] as const)("nguồn %s: nhãn nguồn và “Chưa kiểm chứng” luôn đi kèm", (source, label) => {
    const commentary = toSessionCommentaryView({
      sessionDate: new Date("2026-12-14T00:00:00.000Z"),
      text: "VN-Index tăng 0,83%.",
      source,
    });
    const html = card(
      renderToStaticMarkup(
        <TodayScreen model={MODEL} stale={null} loadError={null} commentary={commentary} />
      )
    );
    expect(html).toContain(label);
    expect(html).toContain("Chưa kiểm chứng");
    expect(html).toContain("VN-Index tăng 0,83%.");
    expect(html).toContain("Phiên 14/12/2026");
    // Nhãn trung tính, không tô màu cảnh báo (PLAYBOOK §9b).
    expect(html).not.toContain("lt-pill--warn");
  });

  it("đặt thẻ độ rộng thị trường trong cột chính, trước bảng thiết lập", () => {
    const html = renderToStaticMarkup(<TodayScreen model={MODEL} stale={null} loadError={null} breadth={null} />);
    const card = html.indexOf('data-testid="market-breadth"');
    expect(card).toBeGreaterThan(-1);
    expect(html.indexOf("lt-today-breadth")).toBeLessThan(card);
    expect(card).toBeLessThan(html.indexOf('id="lt-setups"'));
    expect(card).toBeLessThan(html.indexOf("lt-side"));
  });

  it("băng độ trễ dùng chung thay băng của màn, không hiện cả hai", () => {
    const stale = { sessionLabel: "18/12/2026", consequence: "Phán quyết tính trên phiên này." };
    const lag = {
      expectedSession: "2026-12-21",
      benchmarkSession: "2026-12-18",
      equitySession: "2026-12-18",
      benchmarkLagSessions: 1,
      equityLagSessions: 1,
      lagSessions: 1,
      level: "late" as const,
      lagIsLowerBound: false,
      behind: "both" as const,
      missing: null,
      message: "Dữ liệu chậm 1 phiên.",
      holidaysKnown: true,
    };
    const withLag = renderToStaticMarkup(
      <TodayScreen model={MODEL} stale={stale} loadError={null} sessionLag={lag} />
    );
    expect(withLag).toContain("Dữ liệu chậm 1 phiên.");
    expect(withLag).toContain(stale.consequence);
    expect(withLag).not.toContain("Dữ liệu đang dừng ở phiên");

    const noLag = renderToStaticMarkup(<TodayScreen model={MODEL} stale={stale} loadError={null} />);
    expect(noLag).toContain("Dữ liệu đang dừng ở phiên 18/12/2026");
    expect(noLag).not.toContain("session-lag-banner");
  });
});
