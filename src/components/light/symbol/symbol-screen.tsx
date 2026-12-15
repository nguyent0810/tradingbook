"use client";

import Link from "next/link";
import { useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { dateLabels, legendItems, linePath, priceTicks, type LegendKey } from "@/lib/symbol/terminal/chart-axis";
import { nearestSessionIndex, sessionTooltip, stepSession, tooltipLeft } from "@/lib/symbol/terminal/chart-crosshair";
import { OrderTicketModal } from "@/components/setups/terminal/order-ticket-modal";
import type { VerdictUxLevel } from "@/lib/dashboard/decision-cockpit-dto";
import { GAP, fmtNum, fmtPctSigned, valueToneVar } from "@/lib/format/vn";
import type { F7ViewModel } from "@/lib/symbol/terminal/f7-view-model";
import { Drawer, KeyValues } from "../drawer";

export type SymbolScreenProps = {
  model: F7ViewModel;
  /** Sàn đang lưu (HOSE/HNX/UPCOM); `null` khi chưa rõ. */
  exchange: string | null;
  verdict: VerdictUxLevel | null;
  equityVnd: number | null;
  /** Lỗi nạp từng phần, kèm bằng chứng thật. */
  loadError: string | null;
  /** Nến mới nhất của mã cũ hơn phiên thị trường gần nhất. */
  stale: { sessionLabel: string; consequence: string } | null;
};

type Open = "chart" | "plan" | "quote" | "tech" | "history" | null;

/** Nhãn của view model là chữ in hoa kiểu terminal — đổi sang chữ thường dễ đọc. */
const LABEL: Record<string, string> = {
  "Mở cửa": "Mở cửa",
  "Cao nhất": "Cao nhất",
  "Thấp nhất": "Thấp nhất",
  "Tham chiếu": "Tham chiếu",
  "Trần": "Trần",
  "Sàn": "Sàn",
  "KL khớp": "Khối lượng khớp",
  GTGD: "Giá trị giao dịch",
  "GTGD 20N": "GTGD bình quân 20 phiên",
  "Khối ngoại": "Khối ngoại ròng",
  "Phiên": "Phiên",
  "Sức khoẻ": "Sức khoẻ thiết lập",
  "RS20 vs VNINDEX": "RS20 so với VN-Index",
  "KL vs B/Q 20N": "Khối lượng so với BQ 20 phiên",
  "Số phiên nền": "Số phiên nền",
};

function label(key: string): string {
  if (LABEL[key]) return LABEL[key];
  // MA20, RSI14, ATR14… giữ nguyên.
  if (/^[A-Z]+\d+$/.test(key)) return key;
  return sentence(key);
}

function sentence(text: string): string {
  if (!text || text === GAP) return text;
  // Chỉ đổi khi cả chuỗi là chữ in hoa (status kiểu "TRÊN", "CHƯA ĐỦ").
  if (text !== text.toLocaleUpperCase("vi")) return text;
  const lower = text.toLocaleLowerCase("vi");
  return lower.charAt(0).toLocaleUpperCase("vi") + lower.slice(1);
}

/** Ô bảng giá hiện trên thẻ; phần còn lại nằm trong ngăn chi tiết. */
const QUOTE_SUMMARY = ["Tham chiếu", "Trần", "Sàn", "GTGD 20N"];

function Chevron() {
  return (
    <svg className="lt-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

const W = 780;
const H = 300;

/** Phần cao của vùng giá (phần còn lại là dải khối lượng) — khớp f7-view-model. */
const PRICE_AREA = 0.78;

/** Bề rộng cố định của tooltip (px) — khớp `.lt-sy-tip` — để kẹp trong khung mà không cần đo. */
const TIP_WIDTH = 176;

function maLine(ys: (number | null)[], model: F7ViewModel): string {
  return linePath(ys.map((y, i) => (y == null ? null : { x: model.candles[i].x * W, y: y * H })));
}

function drawnLayers(model: F7ViewModel): Record<LegendKey, boolean> {
  return {
    ma20: maLine(model.ma20, model) !== "",
    ma50: maLine(model.ma50, model) !== "",
    zone: model.zoneBand != null,
    stopZone: model.stopZoneBand != null || model.stopY != null,
    rLines: model.rLines.length > 0,
    volume: model.candles.some((c) => c.volumeHeight > 0),
  };
}

function CandleChart({ model, height }: { model: F7ViewModel; height: number }) {
  const [active, setActive] = useState<number | null>(null);
  // Chỉ đọc to phiên được chọn bằng bàn phím; rê chuột không phát luồng thông báo.
  const [announce, setAnnounce] = useState(false);
  const [plotWidth, setPlotWidth] = useState(0);
  const plotRef = useRef<HTMLDivElement>(null);
  const tipId = useId();

  const count = model.candles.length;
  const barWidth = count > 1 ? (W / count) * 0.62 : 6;
  const ma20Path = maLine(model.ma20, model);
  const ma50Path = maLine(model.ma50, model);

  const hasRange = model.priceMin != null && model.priceMax != null;
  const pMin = model.priceMin ?? 0;
  const pMax = model.priceMax ?? 1;
  const ticks = hasRange ? priceTicks(pMin, pMax) : [];
  const tickY = (v: number) => ((pMax - v) / (pMax - pMin || 1)) * PRICE_AREA;
  const dates = dateLabels(model.candleDates, 4);
  const legend = legendItems(drawnLayers(model));

  const session = active != null ? model.sessions[active] : undefined;
  const tip = session ? sessionTooltip(session) : null;
  const activeX = active != null && model.candles[active] ? model.candles[active].x : null;
  const closeY = session ? tickY(session.close) : null;

  const measure = () => {
    const w = plotRef.current?.getBoundingClientRect().width ?? 0;
    if (w !== plotWidth) setPlotWidth(w);
    return w;
  };

  const pick = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    if (rect.width !== plotWidth) setPlotWidth(rect.width);
    const next = nearestSessionIndex((e.clientX - rect.left) / rect.width, count);
    if (next !== active) setActive(next);
    if (announce) setAnnounce(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const { handled, next } = stepSession(active, e.key, count);
    if (!handled) return;
    // Esc chỉ bỏ chọn phiên — không để nó đóng ngăn chi tiết bao ngoài.
    e.preventDefault();
    e.stopPropagation();
    measure();
    setAnnounce(true);
    setActive(next);
  };

  const tipLeft = activeX != null ? tooltipLeft(activeX * plotWidth, TIP_WIDTH, plotWidth) : 0;

  return (
    <div className="lt-sy-chartwrap">
    <div className="lt-sy-chartrow" style={{ height }}>
    <div
      ref={plotRef}
      className="lt-sy-plot"
      tabIndex={0}
      role="group"
      aria-roledescription="biểu đồ"
      aria-label={`${model.symbol}: nến ngày ${count} phiên. Dùng phím mũi tên trái, phải để xem từng phiên; Esc để bỏ chọn.`}
      // Chuột: rê để xem. Chạm: chạm hoặc kéo ngang (cuộn dọc vẫn để trình duyệt).
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={(e) => {
        // Chạm trên di động: giữ tooltip sau khi nhấc tay; chuột rời khung thì ẩn.
        if (e.pointerType !== "touch") setActive(null);
      }}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
    >
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      fill="none"
      className="lt-sy-chart"
      role="img"
      aria-label={`${model.symbol}: nến ngày ${count} phiên, giá từ ${fmtNum(model.priceMin, 2)} đến ${fmtNum(model.priceMax, 2)} nghìn đồng; lớp đang vẽ: ${legend.map((l) => l.label).join(", ")}`}
    >
      {ticks.map((t) => (
        <line key={t.value} x1="0" y1={tickY(t.value) * H} x2={W} y2={tickY(t.value) * H} stroke="var(--lt-muted)" strokeOpacity="0.18" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      ))}
      {model.stopZoneBand ? (
        <rect x="0" y={model.stopZoneBand.topY * H} width={W} height={model.stopZoneBand.height * H} fill="var(--lt-down)" fillOpacity="0.08" />
      ) : null}
      {model.zoneBand ? (
        <rect x="0" y={model.zoneBand.topY * H} width={W} height={model.zoneBand.height * H} fill="var(--lt-up)" fillOpacity="0.1" />
      ) : null}
      {model.stopY != null ? (
        <line x1="0" y1={model.stopY * H} x2={W} y2={model.stopY * H} stroke="var(--lt-down)" strokeWidth="1" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" />
      ) : null}
      {model.rLines.map((line) => (
        <line key={line.r} x1="0" y1={line.y * H} x2={W} y2={line.y * H} stroke="var(--lt-up)" strokeWidth="1" strokeDasharray="2 4" opacity="0.7" vectorEffect="non-scaling-stroke" />
      ))}
      {model.candles.map((c, i) => {
        const tone = c.rising ? "var(--lt-up)" : "var(--lt-down)";
        const x = c.x * W;
        return (
          <g key={i}>
            <line x1={x} y1={c.highY * H} x2={x} y2={c.lowY * H} stroke={tone} strokeWidth="1" vectorEffect="non-scaling-stroke" />
            <rect x={x - barWidth / 2} y={c.bodyTopY * H} width={barWidth} height={Math.max(c.bodyHeight * H, 0.8)} fill={tone} />
            <rect x={x - barWidth / 2} y={H - c.volumeHeight * H} width={barWidth} height={c.volumeHeight * H} fill={tone} fillOpacity="0.28" />
          </g>
        );
      })}
      {ma50Path ? <path d={ma50Path} stroke="var(--lt-ink-2)" strokeOpacity="0.7" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /> : null}
      {ma20Path ? <path d={ma20Path} stroke="var(--lt-accent)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" /> : null}
      {activeX != null ? (
        <g className="lt-sy-cross" aria-hidden="true">
          <line x1={activeX * W} y1="0" x2={activeX * W} y2={H} />
          {closeY != null ? <line x1="0" y1={closeY * H} x2={W} y2={closeY * H} /> : null}
        </g>
      ) : null}
    </svg>
    {tip ? (
      <div className="lt-sy-tip" style={{ left: tipLeft }} aria-hidden="true">
        <div className="lt-sy-tip__title lt-num">{tip.title}</div>
        {tip.rows.map((r) => (
          <div key={r.key} className="lt-sy-tip__row">
            <span>{r.label}</span>
            <span className="lt-num" style={r.tone ? { color: r.tone } : undefined}>{r.value}</span>
          </div>
        ))}
      </div>
    ) : null}
    </div>
    <div className="lt-sy-yaxis" aria-hidden="true">
      {ticks.map((t) => (
        <span key={t.value} style={{ top: `${tickY(t.value) * 100}%` }}>{t.label}</span>
      ))}
      {session && closeY != null ? (
        <span className="lt-sy-yaxis__cur lt-num" style={{ top: `${closeY * 100}%` }}>{fmtNum(session.close, 2)}</span>
      ) : null}
    </div>
    </div>
    <p id={tipId} className="lt-sy-sr" aria-live="polite">
      {announce ? (tip?.summary ?? "") : ""}
    </p>
    <div className="lt-sy-xaxis" aria-hidden="true">
      {dates.map((d, i) => (
        <span
          key={d.index}
          style={{
            left: `${model.candles[d.index].x * 100}%`,
            transform: i === 0 ? "none" : i === dates.length - 1 ? "translateX(-100%)" : "translateX(-50%)",
          }}
        >
          {d.label}
        </span>
      ))}
    </div>
    </div>
  );
}

const LEGEND_SWATCH: Record<LegendKey, CSSProperties | undefined> = {
  ma20: { background: "var(--lt-accent)", height: 3 },
  ma50: { background: "var(--lt-ink-2)", opacity: 0.7, height: 3 },
  zone: { background: "var(--lt-up)", opacity: 0.35 },
  stopZone: { background: "var(--lt-down)", opacity: 0.35 },
  rLines: undefined,
  volume: { background: "linear-gradient(90deg, var(--lt-up) 50%, var(--lt-down) 50%)", opacity: 0.4 },
};

function Legend({ model }: { model: F7ViewModel }) {
  return (
    <div className="lt-sy-legend">
      {legendItems(drawnLayers(model)).map((item) => (
        <span key={item.key}>
          <i className={item.key === "rLines" ? "lt-sy-legend__dash" : undefined} style={LEGEND_SWATCH[item.key]} /> {item.label}
        </span>
      ))}
    </div>
  );
}

/**
 * Màn Chi tiết mã (thay F7 terminal). Cùng view model với F7: tiêu đề mã,
 * biểu đồ nến lớn, rồi các thẻ gợi ý · bảng giá · chỉ báo · lịch sử quét —
 * bấm vào thẻ để mở ngăn chi tiết.
 */
export function SymbolScreen({ model, exchange, verdict, equityVnd, loadError, stale }: SymbolScreenProps) {
  const [open, setOpen] = useState<Open>(null);
  const [ticketOpen, setTicketOpen] = useState(false);
  const close = () => setOpen(null);

  const quoteSummary = QUOTE_SUMMARY.map((k) => model.quote.find((q) => q.key === k)).filter(
    (q): q is NonNullable<typeof q> => q != null
  );
  const target2R = model.rLines.find((l) => l.r === 2)?.price ?? null;
  const hasPlan = model.zone != null || model.stop != null;
  // `evidence` chỉ có khi mã là ứng viên; không ứng viên ⇒ không có gợi ý nào để nói.
  const planEmpty = !hasPlan && model.evidence == null && model.suggestionUnavailable == null;

  return (
    <div className="lt-page" data-testid="symbol-screen">
      {/* ── Tiêu đề mã ─────────────────────────────────────────────────── */}
      <div className="lt-sy-head">
        <div className="lt-sy-ident">
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <h1 className="lt-head__title" style={{ margin: 0 }}>
              {model.symbol}
            </h1>
            {exchange ? <span className="lt-pill">{exchange}</span> : null}
            {model.tier ? (
              <span className={model.tier === "A" ? "lt-pill lt-pill--up" : "lt-pill"}>
                Hạng {model.tier} · {fmtNum(model.rankScore, 1)}
              </span>
            ) : (
              <span className="lt-pill">Chưa đạt Cổng 2</span>
            )}
          </div>
          <div className="lt-sy-price">
            <span className="lt-num lt-sy-price__v">{fmtNum(model.close, 2)}</span>
            <span className="lt-num" style={{ color: valueToneVar(model.changePct, 2), fontWeight: 600 }}>
              {fmtPctSigned(model.changePct)}
            </span>
          </div>
        </div>
        <div className="lt-actions">
          <button
            type="button"
            className="lt-btn lt-btn--primary"
            onClick={() => setTicketOpen(true)}
            disabled={model.setupId == null}
            title={model.setupId == null ? "Chỉ ghi lệnh được từ mã đang là ứng viên Cổng 2" : undefined}
          >
            Ghi lệnh
          </button>
          <Link href={`/setups?symbol=${encodeURIComponent(model.symbol)}`} className="lt-btn">
            Hồ sơ thiết lập
          </Link>
        </div>
      </div>
      {model.setupId == null ? (
        <p className="lt-note" style={{ margin: "-12px 0 0" }}>
          Ghi lệnh chỉ mở với mã đang là ứng viên Cổng 2.
        </p>
      ) : null}

      {stale ? (
        <div className="lt-banner" role="status">
          <strong>Nến của mã đang dừng ở phiên {stale.sessionLabel}</strong>
          {stale.consequence}
        </div>
      ) : null}
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu mã này không nạp được</strong>
          Ô trống vì lỗi khác ô trống vì mã chưa đủ dữ liệu — đọc bằng chứng để phân biệt.
          <code>{loadError}</code>
        </div>
      ) : null}

      {/* ── Biểu đồ ────────────────────────────────────────────────────── */}
      <section className="lt-card" aria-labelledby="lt-sy-chart">
        {/* Chỉ phần tiêu đề mở ngăn chú giải: biểu đồ có tương tác riêng
            (rê chuột, chạm, phím mũi tên) nên không nằm trong nút. */}
        <button type="button" className="lt-tap" onClick={() => setOpen("chart")}>
          <div className="lt-card__head">
            <h2 id="lt-sy-chart" className="lt-card__title">
              Nến ngày · {fmtNum(model.candles.length, 0)} phiên
            </h2>
            <span className="lt-more">Chú giải →</span>
          </div>
        </button>
        {model.chartEmptyReason ? (
          <div className="lt-empty" style={{ padding: 0 }}>
            Chưa đủ dữ liệu để vẽ nến. {model.chartEmptyReason}
          </div>
        ) : (
          <CandleChart model={model} height={300} />
        )}
        {!model.chartEmptyReason ? <Legend model={model} /> : null}
      </section>

      {/* ── Gợi ý · Bảng giá ───────────────────────────────────────────── */}
      {planEmpty ? (
        // Mã chưa là thiết lập: một dòng toàn chiều rộng; Bảng giá chuyển sang cột phải bên dưới.
          // Mã chưa là thiết lập: không có gì để tham khảo — một dòng, không chiếm cả khối.
          <section className="lt-card lt-grow lt-sy-planline" aria-labelledby="lt-sy-plan">
            <button type="button" className="lt-tap" onClick={() => setOpen("plan")}>
              <div className="lt-sy-planline__row">
                <h2 id="lt-sy-plan" className="lt-card__title">
                  Gợi ý tham khảo
                </h2>
                <span className="lt-note lt-sy-planline__text">Mã chưa là thiết lập — không có vùng vào hay cắt lỗ.</span>
                <span className="lt-more">Chi tiết →</span>
              </div>
            </button>
          </section>
      ) : (
      <div className="lt-row">
        <section className="lt-card lt-grow" aria-labelledby="lt-sy-plan">
          <button type="button" className="lt-tap" onClick={() => setOpen("plan")}>
            <div className="lt-card__head">
              <h2 id="lt-sy-plan" className="lt-card__title">
                Gợi ý tham khảo
              </h2>
              <span className="lt-more">Chi tiết →</span>
            </div>
            {hasPlan ? (
              <div className="lt-stats">
                <div className="lt-stat">
                  <div className="lt-stat__k">Vùng vào</div>
                  <div className="lt-stat__v lt-num lt-sy-stat-sm">
                    {model.zone ? `${fmtNum(model.zone.low, 2)}–${fmtNum(model.zone.high, 2)}` : GAP}
                  </div>
                </div>
                <div className="lt-stat">
                  <div className="lt-stat__k">Cắt lỗ</div>
                  <div className="lt-stat__v lt-num lt-sy-stat-sm" style={{ color: "var(--lt-down)" }}>
                    {fmtNum(model.stop, 2)}
                  </div>
                </div>
                <div className="lt-stat">
                  <div className="lt-stat__k">Mốc 2R</div>
                  <div className="lt-stat__v lt-num lt-sy-stat-sm" style={{ color: "var(--lt-up)" }}>
                    {fmtNum(target2R, 2)}
                  </div>
                </div>
              </div>
            ) : (
              <p className="lt-note" style={{ margin: 0 }}>
                {model.suggestionUnavailable ??
                  (model.tier ? "Không có gợi ý cho ứng viên này." : "Mã chưa là thiết lập — không có vùng vào hay cắt lỗ tham khảo.")}
              </p>
            )}
          </button>
          {model.evidence ? (
            <div className="lt-foot">
              <a href={model.evidence.href} target="_blank" rel="noreferrer">
                {model.evidence.label}
              </a>{" "}
              · Mức giá tham khảo, không phải chỉ dẫn giao dịch.
            </div>
          ) : null}
        </section>

        <section className="lt-card lt-side" aria-labelledby="lt-sy-quote">
          <button type="button" className="lt-tap" onClick={() => setOpen("quote")}>
            <div className="lt-card__head">
              <h2 id="lt-sy-quote" className="lt-card__title">
                Bảng giá phiên
              </h2>
              <span className="lt-more">Đủ →</span>
            </div>
            <div className="lt-kv" style={{ width: "100%" }}>
              {quoteSummary.map((q) => (
                <div key={q.key}>
                  <span>{label(q.key)}</span>
                  <span className="lt-num" style={{ color: q.color }}>
                    {q.value}
                  </span>
                </div>
              ))}
            </div>
          </button>
        </section>
      </div>
      )}

      {/* ── Chỉ báo · Lịch sử quét ─────────────────────────────────────── */}
      <div className="lt-row">
        <section className="lt-card lt-card--flush lt-grow" aria-labelledby="lt-sy-tech">
          <div className="lt-card__head">
            <h2 id="lt-sy-tech" className="lt-card__title">
              Chỉ báo kỹ thuật
            </h2>
          </div>
          <ul className="lt-list">
            {model.tech.map((t) => (
              <li key={t.key} className="lt-item">
                <button type="button" onClick={() => setOpen("tech")} className="lt-sy-techrow">
                  <span className="lt-item__main">{label(t.key)}</span>
                  <span className="lt-num" style={{ fontWeight: 600 }}>{t.value}</span>
                  <span className="lt-sy-status" style={{ color: t.color }}>
                    {sentence(t.status)}
                  </span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <div className="lt-side lt-sy-sidestack">
          {planEmpty ? (
        <section className="lt-card" aria-labelledby="lt-sy-quote">
          <button type="button" className="lt-tap" onClick={() => setOpen("quote")}>
            <div className="lt-card__head">
              <h2 id="lt-sy-quote" className="lt-card__title">
                Bảng giá phiên
              </h2>
              <span className="lt-more">Đủ →</span>
            </div>
            <div className="lt-kv" style={{ width: "100%" }}>
              {quoteSummary.map((q) => (
                <div key={q.key}>
                  <span>{label(q.key)}</span>
                  <span className="lt-num" style={{ color: q.color }}>
                    {q.value}
                  </span>
                </div>
              ))}
            </div>
          </button>
        </section>
          ) : null}
        <section className="lt-card lt-card--flush" aria-labelledby="lt-sy-history">
          <div className="lt-card__head">
            <h2 id="lt-sy-history" className="lt-card__title">
              Lịch sử bộ quét
            </h2>
            {model.history.length > 4 ? (
              <button type="button" className="lt-btn lt-btn--ghost" onClick={() => setOpen("history")}>
                Tất cả {model.history.length} →
              </button>
            ) : null}
          </div>
          {model.history.length === 0 ? (
            <div className="lt-empty">
              {model.historyEmptyReason ?? "Chưa có lần quét nào ghi nhận mã này."}{" "}
              <Link href="/setups">Mở Thiết lập</Link>
            </div>
          ) : (
            <ul className="lt-list">
              {model.history.slice(0, 4).map((h) => (
                <li key={`${h.time}-${h.message}`} className="lt-item lt-sy-hist">
                  <span className="lt-num lt-note">{h.time || GAP}</span>
                  <span style={{ color: h.color, fontSize: 14 }}>{h.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        </div>
      </div>

      {/* ── Ngăn chi tiết ─────────────────────────────────────────────── */}
      <Drawer open={open === "chart"} title={`${model.symbol} · biểu đồ`} subtitle={`${model.candles.length} phiên gần nhất`} onClose={close}>
        {!model.chartEmptyReason ? <CandleChart model={model} height={220} /> : null}
        <Legend model={model} />
        <p className="lt-note">
          Thân nến xanh là phiên tăng, đỏ là phiên giảm. Cột nhạt dưới đáy là khối lượng, cùng màu với nến của phiên. MA20
          (xanh dương) và MA50 (xám đậm) là giá đóng cửa trung bình 20 và 50 phiên. Rê chuột, chạm, hoặc chọn biểu đồ rồi dùng
          phím mũi tên để xem giá mở/cao/thấp/đóng và khối lượng từng phiên. Vùng vào, vùng cắt lỗ và các mốc R lấy từ gợi ý
          tham khảo; mã không phải thiết lập thì không vẽ các mức này.
        </p>
      </Drawer>

      <Drawer open={open === "plan"} title="Gợi ý tham khảo" subtitle={model.evidence?.label} onClose={close}>
        {model.suggestionUnavailable ? <div className="lt-banner">{model.suggestionUnavailable}</div> : null}
        <KeyValues
          rows={[
            { k: "Vùng vào", v: model.zone ? `${fmtNum(model.zone.low, 2)}–${fmtNum(model.zone.high, 2)}` : GAP },
            { k: "Cắt lỗ (đáy vùng SL)", v: fmtNum(model.stop, 2) },
            ...model.rLines.map((l) => ({ k: `Mốc ${l.r}R`, v: fmtNum(l.price, 2) })),
            { k: "Hạng", v: model.tier ? `${model.tier} · điểm ${fmtNum(model.rankScore, 1)}` : "Chưa đạt Cổng 2" },
          ]}
        />
        {model.evidence ? (
          <p className="lt-note">
            <a href={model.evidence.href} target="_blank" rel="noreferrer">
              {model.evidence.label}
            </a>{" "}
            — các mức giá là tham khảo, chưa được kiểm chứng đủ mẫu; không phải chỉ dẫn giao dịch.
          </p>
        ) : null}
        <div className="lt-actions">
          <Link href={`/setups?symbol=${encodeURIComponent(model.symbol)}`} className="lt-btn">
            Hồ sơ thiết lập
          </Link>
        </div>
      </Drawer>

      <Drawer open={open === "quote"} title="Bảng giá phiên" onClose={close}>
        <KeyValues
          rows={model.quote.map((q) => ({
            k: label(q.key),
            v: (
              <span className="lt-num" style={{ color: q.color }}>
                {sentence(q.value)}
              </span>
            ),
          }))}
        />
        <p className="lt-note">Trần và sàn tính theo biên độ của sàn niêm yết; không rõ sàn thì để trống.</p>
      </Drawer>

      <Drawer open={open === "tech"} title="Chỉ báo kỹ thuật" onClose={close}>
        <KeyValues
          rows={model.tech.map((t) => ({
            k: label(t.key),
            v: (
              <span>
                <span className="lt-num">{t.value}</span>
                {t.status && t.status !== GAP ? (
                  <span style={{ color: t.color, marginLeft: 8 }}>{sentence(t.status)}</span>
                ) : null}
              </span>
            ),
          }))}
        />
      </Drawer>

      <Drawer open={open === "history"} title="Lịch sử bộ quét" subtitle={`${model.history.length} lần ghi nhận`} onClose={close}>
        <KeyValues rows={model.history.map((h) => ({ k: h.time || GAP, v: <span style={{ color: h.color }}>{h.message}</span> }))} />
      </Drawer>

      {ticketOpen && model.setupId ? (
        <OrderTicketModal
          target={{
            setupId: model.setupId,
            symbol: model.symbol,
            tier: model.tier === "A" ? "A" : "B",
            equityVnd,
          }}
          verdict={verdict}
          onClose={() => setTicketOpen(false)}
        />
      ) : null}
    </div>
  );
}
