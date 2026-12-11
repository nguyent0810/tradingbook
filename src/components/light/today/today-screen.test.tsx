import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { F1ViewModel } from "@/lib/dashboard/terminal/f1-view-model";
import { TodayScreen } from "./today-screen";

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
      reason: "RS20 chưa đủ ngưỡng",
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
    lastLabel: "2026-08-25",
    error: null,
  },
  plan: [{ n: "1", title: "Theo dõi FPT", note: "Chờ về 133,5–136,8" }],
  watch: [
    {
      symbol: "FPT",
      state: "Sẵn sàng",
      stateColor: "var(--tm-up)",
      close: 138.2,
      changePct: null,
    },
  ],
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
      { symbol: "AAA", state: "Theo dõi", stateColor: "red", close: 10.5, changePct: null },
      { symbol: "BBB", state: "Theo dõi", stateColor: "red", close: 20.25, changePct: null },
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
