"use client";

import type { BreadthContext } from "@/lib/market/breadth-context";
import { MarketBreadthCard } from "@/components/light/today/market-breadth-card";
import { FreshnessBanner } from "@/components/light/shell/session-lag-banner";
import type { SessionLagDto } from "@/lib/market/session-lag";
import Link from "next/link";
import { useState } from "react";
import { Sparkline } from "@/components/terminal/sparkline";
import type {
  F1NearMissRow,
  F1SetupRow,
  F1ViewModel,
} from "@/lib/dashboard/terminal/f1-view-model";
import { GAP, fmtNum, fmtPct, fmtPctSigned, fmtSessionDate, valueToneVar } from "@/lib/format/vn";
import { symbolHref } from "@/lib/terminal/nav";
import {
  COMMENTARY_EMPTY_TEXT,
  type SessionCommentaryView,
} from "@/lib/commentary/commentary-view";
import { Drawer, KeyValues } from "../drawer";
import { WatchTable } from "./watch-table";

export type TodayScreenProps = {
  model: F1ViewModel;
  /** Banner dữ liệu cũ — `null` khi dữ liệu bám đúng phiên gần nhất. */
  stale: { sessionLabel: string; consequence: string } | null;
  /** Độ trễ dữ liệu so với phiên đáng lẽ đã nhập (`MarketFreshnessDto.sessionLag`). */
  sessionLag?: SessionLagDto | null;
  /** Lỗi nạp từng phần, kèm bằng chứng thật. */
  loadError: string | null;
  /** Nhận định phiên mới nhất (#31) — `null`/thiếu thì hiện "Chưa có nhận định". */
  commentary?: SessionCommentaryView | null;
  /** Bối cảnh đa trục (độ rộng, chế độ, mã nằm sàn); thiếu thì không dựng thẻ. */
  breadth?: BreadthContext | null;
};

type Open =
  | { kind: "market" }
  | { kind: "index" }
  | { kind: "scan" }
  | { kind: "setup"; row: F1SetupRow }
  | { kind: "near"; row: F1NearMissRow }
  | null;

const LEVEL_PILL: Record<string, string> = {
  TRADE: "lt-pill lt-pill--up",
  PROBE: "lt-pill lt-pill--warn",
  NO_TRADE: "lt-pill lt-pill--down",
};

function Chevron() {
  return (
    <svg className="lt-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Price({ value, digits = 2 }: { value: number | null; digits?: number }) {
  return <span className="lt-num">{fmtNum(value, digits)}</span>;
}

function Change({ value }: { value: number | null }) {
  return (
    <span className="lt-num" style={{ color: valueToneVar(value, 2) }}>
      {fmtPctSigned(value)}
    </span>
  );
}

function headline(model: F1ViewModel): string {
  if (model.verdict.untrusted) return "Chưa đánh giá được thị trường hôm nay";
  const n = model.setups.length;
  if (n > 0) return `${n} thiết lập đủ điều kiện hôm nay`;
  return "Hôm nay chưa có thiết lập nào đủ điều kiện";
}

/**
 * Màn "Hôm nay" (thay F1 terminal). Ba câu hỏi, mỗi câu một thẻ; bấm vào thẻ
 * hoặc vào một dòng để mở ngăn chi tiết. Cùng view model với F1 — chỉ đổi lớp
 * trình bày, không đổi số liệu hay phán quyết.
 */
/**
 * Nhãn tiếng Việt cho các dòng khối ngoại của "Nguồn số liệu". Nhãn gốc của chip
 * ("Foreign 1D"…) còn được view model cũ so khớp nguyên văn nên đổi ở lớp hiển thị.
 */
const FOREIGN_EVIDENCE_LABEL: Record<string, string> = {
  market_foreign_1d: "Khối ngoại ròng 1 phiên",
  market_foreign_5d: "Khối ngoại ròng 5 phiên",
  market_foreign_10d: "Khối ngoại ròng 10 phiên",
  market_foreign_coverage: "Số mã có dữ liệu khối ngoại",
};

/** Nhãn phiên của view model là chuỗi ISO ("2026-12-21") — hiện theo dd/mm/yyyy. */
function sessionLabel(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}/.test(iso) ? fmtSessionDate(iso) : iso;
}

export function TodayScreen({ model, stale, loadError, commentary = null, breadth, sessionLag = null }: TodayScreenProps) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const { verdict, index } = model;
  const pillClass = verdict.untrusted ? "lt-pill" : (LEVEL_PILL[verdict.level] ?? "lt-pill");
  const universe = model.funnel[0]?.value ?? null;
  // Nhãn trạng thái chỉ có nghĩa khi các dòng khác nhau; giống nhau ở mọi dòng
  // thì là nhiễu và chiếm chỗ của giá trên điện thoại.
  const showWatchState = new Set(model.watch.map((w) => w.state)).size > 1;
  // Cột "cách vùng" chỉ dựng khi có ít nhất một dòng có số; không dựng cột `—`.
  const showNearDistance = model.nearMiss.some((r) => r.distancePct != null);
  const lastFunnel = model.funnel[model.funnel.length - 1] ?? null;

  return (
    <div className="lt-page" data-testid="today-screen">
      <div>
        <div className="lt-head__kicker">
          {index.lastLabel ? `Dữ liệu phiên ${sessionLabel(index.lastLabel)}` : "Chưa rõ phiên dữ liệu"}
        </div>
        <h1 className="lt-head__title">{headline(model)}</h1>
      </div>

      <FreshnessBanner
        lag={sessionLag}
        stale={stale}
        fallbackConsequence="Phán quyết, danh sách thiết lập và định cỡ vị thế bên dưới có thể chưa tính phiên gần nhất."
      />
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu không nạp được</strong>
          Các thẻ bên dưới có thể thiếu. Phán quyết vẫn tính trên phần đọc được.
          <code>{loadError}</code>
        </div>
      ) : null}

      <section className="lt-card lt-card--flush" aria-labelledby="lt-market">
        <div className="lt-kpis">
          <button type="button" className="lt-kpi lt-kpi--tap" onClick={() => setOpen({ kind: "market" })}>
            <h2 id="lt-market" className="lt-kpi__k">
              Thị trường
            </h2>
            <span className="lt-kpi__v">
              <span className={pillClass}>{verdict.untrusted ? "Chưa đo được" : verdict.headline}</span>
            </span>
            <span className="lt-more">Vì sao? →</span>
          </button>
          <button type="button" className="lt-kpi lt-kpi--tap" onClick={() => setOpen({ kind: "index" })}>
            <span className="lt-kpi__k">VN-Index · {index.points.length || GAP} phiên</span>
            <span className="lt-kpi__v lt-kpi__v--row">
              <span className="lt-num">{fmtNum(index.latestClose, 2)}</span>
              {index.error || index.points.length < 2 ? null : (
                <Sparkline
                  values={index.points}
                  width={84}
                  height={28}
                  tone="var(--lt-accent)"
                  label={`VN-Index ${index.points.length} phiên gần nhất`}
                />
              )}
            </span>
            <span className="lt-kpi__u">
              <Change value={index.changePct} />
              {index.error ? " · không đọc được lịch sử" : index.points.length < 2 ? " · chưa đủ dữ liệu để vẽ" : null}
            </span>
          </button>
          <div className="lt-kpi">
            <span className="lt-kpi__k">Phân bổ tham khảo</span>
            <span className="lt-kpi__v lt-num">{verdict.allocation}</span>
            <span className="lt-kpi__u">rủi ro/lệnh {verdict.perTrade}</span>
          </div>
          <div className="lt-kpi">
            <span className="lt-kpi__k">Điều kiện đầu vào</span>
            <span className="lt-kpi__v">{verdict.confidenceLabel}</span>
            <span className="lt-kpi__u">không phải xác suất thắng</span>
          </div>
        </div>
        <div className="lt-kpis__foot">
          <p className="lt-lead">{verdict.explanation}</p>
          <div className="lt-note">
            <Link href={verdict.evidence.href}>{verdict.evidence.label}</Link> · Mô tả điều kiện thị trường, không
            phải chỉ dẫn giao dịch.
          </div>
        </div>
      </section>

      <div className="lt-row">
        <div className="lt-grow lt-col">
          {/* Cột chính, không phải cột bên: tám ô số cần bề ngang để xếp 4 ô một hàng.
              Dưới 1101px thẻ lùi xuống cuối cột này (xem .lt-today-breadth). */}
          {breadth !== undefined ? (
            <div className="lt-today-breadth">
              <MarketBreadthCard breadth={breadth} />
            </div>
          ) : null}
      {model.setups.length === 0 ? (
        // Rỗng thì một dòng: tiêu đề · lý do · lối sang Thiết lập. Không dựng cả
        // một khối chỉ để nói "không có".
        <section className="lt-card lt-card--line" aria-labelledby="lt-setups" data-testid="setups-empty">
          <h2 id="lt-setups" className="lt-card__title">
            Thiết lập đủ điều kiện
          </h2>
          <span className="lt-card__line-note">
            {model.setupsEmptyReason ?? "Không có thiết lập nào trong lần quét gần nhất."}
          </span>
          <Link href="/setups" className="lt-more">
            Mở Thiết lập →
          </Link>
        </section>
      ) : (
        <section className="lt-card lt-card--flush" aria-labelledby="lt-setups">
          <div className="lt-card__head">
            <div>
              <h2 id="lt-setups" className="lt-card__title">
                Thiết lập đủ điều kiện
              </h2>
              <div className="lt-card__sub">
                Hạng A/B qua cả hai cổng · <Link href={model.setupsEvidence.href}>{model.setupsEvidence.label}</Link>
              </div>
            </div>
            <Link href="/setups" className="lt-more">
              Mở Thiết lập →
            </Link>
          </div>
          <table className="lt-wtable" data-testid="setups-table">
            <caption className="lt-sr-only">Thiết lập đủ điều kiện. Bấm mã để xem chi tiết.</caption>
            <thead>
              <tr>
                <th scope="col">Mã</th>
                <th scope="col">Hạng</th>
                <th scope="col" className="lt-wtable__num">Vùng vào</th>
                <th scope="col" className="lt-wtable__num">Cắt lỗ</th>
                <th scope="col" className="lt-wtable__num">Mốc 2R</th>
                <th scope="col" className="lt-wtable__num">Giá đóng</th>
                <th scope="col" className="lt-wtable__num">% ngày</th>
                <th scope="col" className="lt-wtable__num">Điểm</th>
                <th scope="col">Rủi ro chính</th>
              </tr>
            </thead>
            <tbody>
              {model.setups.map((row) => (
                <tr key={row.symbol}>
                  <th scope="row">
                    <button type="button" className="lt-rowbtn" onClick={() => setOpen({ kind: "setup", row })}>
                      {row.symbol}
                    </button>
                  </th>
                  <td>
                    <span className={row.tier === "A" ? "lt-pill lt-pill--accent" : "lt-pill"}>Hạng {row.tier}</span>
                  </td>
                  <td className="lt-wtable__num lt-num">
                    {row.zoneLow != null && row.zoneHigh != null
                      ? `${fmtNum(row.zoneLow, 2)}–${fmtNum(row.zoneHigh, 2)}`
                      : GAP}
                  </td>
                  <td className="lt-wtable__num lt-num">{fmtNum(row.stop, 2)}</td>
                  <td className="lt-wtable__num lt-num">{fmtNum(row.target2R, 2)}</td>
                  <td className="lt-wtable__num lt-num" style={{ fontWeight: 600 }}>
                    {fmtNum(row.close, 2)}
                  </td>
                  <td className="lt-wtable__num">
                    <Change value={row.changePct} />
                  </td>
                  <td className="lt-wtable__num lt-num">{fmtNum(row.rankScore, 1)}</td>
                  <td className="lt-wtable__wrap">{row.suggestionUnavailable ?? row.topRisk?.text ?? row.actionHint}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="lt-list lt-watch-list">
            {model.setups.map((row) => (
              <li key={row.symbol} className="lt-item">
                <button type="button" onClick={() => setOpen({ kind: "setup", row })}>
                  <span className="lt-item__sym">{row.symbol}</span>
                  <span className="lt-item__main">
                    Hạng {row.tier}
                    {row.zoneLow != null && row.zoneHigh != null ? (
                      <>
                        {" · vùng "}
                        <Price value={row.zoneLow} />–<Price value={row.zoneHigh} />
                        {" · SL "}
                        <Price value={row.stop} />
                      </>
                    ) : null}
                    <div className="lt-item__note">
                      {row.suggestionUnavailable ?? row.topRisk?.text ?? row.actionHint}
                    </div>
                  </span>
                  <span className="lt-item__end">
                    <Price value={row.close} /> <Change value={row.changePct} />
                  </span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="lt-card lt-card--flush" aria-labelledby="lt-near">
        <div className="lt-card__head">
          <div>
            <h2 id="lt-near" className="lt-card__title">
              Đáng theo dõi
            </h2>
            <div className="lt-card__sub">Mã suýt đạt và điều còn chờ. Không phải thiết lập.</div>
          </div>
        </div>
        {model.nearMiss.length === 0 ? (
          <div className="lt-empty">{model.nearMissEmptyReason ?? "Không có mã suýt đạt."}</div>
        ) : (
          <ul className="lt-list">
            {model.nearMiss.map((row) => (
              <li key={row.symbol} className={`lt-item${showNearDistance ? "" : " lt-item--noend"}`}>
                <button type="button" onClick={() => setOpen({ kind: "near", row })}>
                  <span className="lt-item__sym">{row.symbol}</span>
                  <span className="lt-item__main">
                    <span style={{ color: row.statusColor }}>{row.status}</span>
                  </span>
                  {showNearDistance ? (
                    <span className="lt-item__end lt-num" style={{ color: "var(--lt-muted)" }}>
                      {row.distancePct == null ? null : `cách vùng ${fmtPct(row.distancePct)}`}
                    </span>
                  ) : null}
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

        <section className="lt-card lt-card--flush" aria-labelledby="lt-watch">
          <div className="lt-card__head">
            <h2 id="lt-watch" className="lt-card__title">
              Danh mục theo dõi
            </h2>
            {model.watchTruncated ? <span className="lt-card__sub">20 mã đầu</span> : null}
          </div>
          {model.watch.length === 0 ? (
            <div className="lt-empty">Chưa theo dõi mã nào. Thêm từ trang Thiết lập hoặc trang chi tiết mã.</div>
          ) : (
            <>
              <WatchTable rows={model.watch} columns={model.watchColumns} />
              <ul className="lt-list lt-watch-list">
                {model.watch.map((w) => (
                  <li key={w.symbol} className="lt-item">
                    <Link href={symbolHref(w.symbol)} className={`lt-watch-row${showWatchState ? " lt-watch-row--state" : ""}`}>
                      <span className="lt-item__sym">{w.symbol}</span>
                      {showWatchState ? (
                        <span className="lt-item__main" style={{ color: w.stateColor }}>
                          {w.state}
                        </span>
                      ) : null}
                      <span className="lt-item__end lt-watch-row__price">
                        <Price value={w.close} />
                        {w.changePct != null ? (
                          <>
                            {" "}
                            <Change value={w.changePct} />
                          </>
                        ) : null}
                      </span>
                      <Chevron />
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
        </div>

        <div className="lt-side lt-col">

      <SessionCommentaryCard commentary={commentary} />

        <section className="lt-card" aria-labelledby="lt-plan">
          <h2 id="lt-plan" className="lt-card__title">
            Kế hoạch phiên tới
          </h2>
          {model.plan.length === 0 ? (
            <div className="lt-note">Chưa có mục nào.</div>
          ) : (
            <ol style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 10 }}>
              {model.plan.map((p) => (
                <li key={p.n} style={{ fontSize: 14 }}>
                  <div style={{ fontWeight: 600 }}>{p.title}</div>
                  <div className="lt-note">{p.note}</div>
                </li>
              ))}
            </ol>
          )}
        </section>

          <section className="lt-card" aria-labelledby="lt-scan">
            <div className="lt-card__head">
              <h2 id="lt-scan" className="lt-card__title">
                Chi tiết bộ quét
              </h2>
              <button type="button" className="lt-linkbtn" onClick={() => setOpen({ kind: "scan" })}>
                Nguồn số liệu →
              </button>
            </div>
            {model.funnel.length === 0 ? (
              <div className="lt-note">Chưa có lần quét.</div>
            ) : (
              <div className="lt-funnel">
                {model.funnel.map((f) => (
                  <div key={f.key} className="lt-funnel__row">
                    <span className="lt-funnel__k">{f.key}</span>
                    <span className="lt-bar" aria-hidden="true">
                      <span style={{ width: `${f.barWidth}%` }} />
                    </span>
                    <span className="lt-funnel__v lt-num">{fmtNum(f.value, 0)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* ── Ngăn chi tiết ─────────────────────────────────────────────── */}
      <Drawer open={open?.kind === "market"} title="Thị trường hôm nay" subtitle={verdict.headline} onClose={close}>
        {verdict.untrusted ? <div className="lt-banner">{verdict.untrusted.reason}</div> : null}
        <p className="lt-lead" style={{ fontSize: 15 }}>
          {verdict.explanation}
        </p>
        <KeyValues
          rows={[
            { k: "Trạng thái sổ lệnh", v: verdict.bookStance },
            { k: "Phân bổ tham khảo", v: verdict.allocation },
            { k: "Rủi ro mỗi lệnh", v: verdict.perTrade },
            { k: "Điều kiện đầu vào", v: verdict.confidenceLabel },
          ]}
        />
        <div>
          <h3 className="lt-section-title">Cổng 1 · chế độ thị trường</h3>
          <KeyValues
            rows={model.gate1Rows.map((g) => ({ k: g.key, v: <span style={{ color: g.color }}>{g.value}</span> }))}
          />
          <p className="lt-note">{model.gate1Note}</p>
        </div>
        <div>
          <h3 className="lt-section-title">Yếu tố đang chặn</h3>
          {model.blockers.length === 0 ? (
            <p className="lt-note">{model.blockersEmptyReason ?? "Không có yếu tố chặn."}</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
              {model.blockers.map((b, i) => (
                <li key={`${b.tag}-${i}`} style={{ fontSize: 14 }}>
                  <span style={{ fontWeight: 600, color: b.color }}>{b.title}</span>
                  <div className="lt-note">{b.note}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="lt-note">
          <Link href={verdict.evidence.href}>{verdict.evidence.label}</Link> — phán quyết mô tả điều kiện thị trường,
          không phải chỉ dẫn giao dịch.
        </p>
      </Drawer>

      <Drawer open={open?.kind === "index"} title="VN-Index" subtitle={`${sessionLabel(index.firstLabel)} → ${sessionLabel(index.lastLabel)}`} onClose={close}>
        {index.points.length >= 2 ? (
          <Sparkline values={index.points} width={420} height={140} tone="var(--lt-accent)" label="VN-Index" />
        ) : null}
        <KeyValues
          rows={[
            { k: "Đóng cửa gần nhất", v: fmtNum(index.latestClose, 2) },
            { k: "Thay đổi phiên", v: <Change value={index.changePct} /> },
            { k: "Số phiên", v: String(index.points.length) },
          ]}
        />
        {index.error ? <div className="lt-banner lt-banner--error"><code>{index.error}</code></div> : null}
      </Drawer>

      <Drawer open={open?.kind === "scan"} title="Chi tiết bộ quét" subtitle={model.scanRunId ? "Lần quét gần nhất" : "Chưa có lần quét"} onClose={close}>
        <div>
          <h3 className="lt-section-title">Phễu</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {model.funnel.map((f) => (
              <div key={f.key}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}>
                  <span>{f.key}</span>
                  <span className="lt-num" style={{ fontWeight: 600 }}>
                    {fmtNum(f.value, 0)}
                    {f.pctOfUniverse != null ? <span className="lt-note"> · {fmtPct(f.pctOfUniverse)}</span> : null}
                  </span>
                </div>
                <div className="lt-bar" style={{ marginTop: 6 }}>
                  <span style={{ width: `${f.barWidth}%` }} />
                </div>
              </div>
            ))}
          </div>
          {universe != null && lastFunnel ? (
            <p className="lt-note" style={{ marginTop: 10 }}>
              {fmtNum(lastFunnel.value, 0)} trên {fmtNum(universe, 0)} mã còn lại sau bước cuối.
            </p>
          ) : null}
        </div>
        <div>
          <h3 className="lt-section-title">Nguồn số liệu</h3>
          <KeyValues
            rows={[
              ...model.evidence.map((e) => ({
                k: FOREIGN_EVIDENCE_LABEL[e.id] ?? e.label,
                v: (
                  <span title={e.hint ?? undefined}>
                    {e.display}
                  </span>
                ),
              })),
              // Phiên không có số khối ngoại: nói rõ là thiếu, để không bị đọc là bằng 0.
              ...(model.evidence.some((e) => e.id === "market_foreign_1d")
                ? []
                : [
                    {
                      k: "Khối ngoại",
                      v: <span data-testid="foreign-missing">Chưa có dữ liệu phiên này</span>,
                    },
                  ]),
            ]}
          />
          {model.evidence.some((e) => e.id in FOREIGN_EVIDENCE_LABEL) ? (
            <p className="lt-note" style={{ marginTop: 10 }} data-testid="foreign-scope-note">
              Số khối ngoại gồm cả giao dịch thoả thuận và lô lẻ, không chỉ khớp lệnh.
            </p>
          ) : null}
        </div>
      </Drawer>

      <Drawer
        open={open?.kind === "setup"}
        title={open?.kind === "setup" ? `${open.row.symbol} · Hạng ${open.row.tier}` : ""}
        subtitle={model.setupsEvidence.label}
        onClose={close}
      >
        {open?.kind === "setup" ? <SetupDetail row={open.row} /> : null}
      </Drawer>

      <Drawer
        open={open?.kind === "near"}
        title={open?.kind === "near" ? open.row.symbol : ""}
        subtitle="Suýt đạt — không phải thiết lập"
        onClose={close}
      >
        {open?.kind === "near" ? (
          <>
            <KeyValues
              rows={[
                { k: "Trạng thái", v: <span style={{ color: open.row.statusColor }}>{open.row.status}</span> },
                { k: "Cách vùng", v: open.row.distancePct == null ? GAP : fmtPct(open.row.distancePct) },
                { k: "RS20 so với VN-Index", v: <span style={{ color: open.row.rsColor }}>{fmtPctSigned(open.row.rs20)}</span> },
              ]}
            />
            <div>
              <h3 className="lt-section-title">Vì sao chưa đạt</h3>
              <p className="lt-lead" style={{ fontSize: 15 }}>{open.row.status}</p>
              <p className="lt-note">Mã điều kiện: <code>{open.row.reason}</code></p>
            </div>
            <div>
              <h3 className="lt-section-title">Đang chờ</h3>
              <p className="lt-lead" style={{ fontSize: 15 }}>{open.row.waitFor}</p>
            </div>
            <div className="lt-actions">
              <Link href={symbolHref(open.row.symbol)} className="lt-btn lt-btn--primary">
                Chi tiết mã
              </Link>
            </div>
          </>
        ) : null}
      </Drawer>
    </div>
  );
}

/**
 * Nhận định phiên (#31). Chỉ hiển thị bản ghi đã lưu; nhãn nguồn và
 * "Chưa kiểm chứng" luôn đi kèm. Nhãn trung tính (xám): đây không phải cảnh báo.
 */
function SessionCommentaryCard({ commentary }: { commentary: SessionCommentaryView | null }) {
  if (!commentary) {
    return (
      <section className="lt-card lt-card--line" aria-labelledby="lt-commentary" data-testid="session-commentary">
        <h2 id="lt-commentary" className="lt-card__title">
          Nhận định phiên
        </h2>
        <span className="lt-card__line-note">{COMMENTARY_EMPTY_TEXT}</span>
      </section>
    );
  }
  return (
    <section className="lt-card" aria-labelledby="lt-commentary" data-testid="session-commentary">
      <div className="lt-card__head">
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
          <h2 id="lt-commentary" className="lt-card__title">
            Nhận định phiên
          </h2>
          <span className="lt-pill">{commentary.sourceLabel}</span>
          <span className="lt-pill">{commentary.verificationLabel}</span>
        </div>
        <span className="lt-card__sub">Phiên {commentary.sessionLabel}</span>
      </div>
      <p className="lt-lead">{commentary.text}</p>
      <div className="lt-foot">Mô tả số liệu phiên, không phải chỉ dẫn giao dịch.</div>
    </section>
  );
}

function SetupDetail({ row }: { row: F1SetupRow }) {
  return (
    <>
      {row.suggestionUnavailable ? <div className="lt-banner">{row.suggestionUnavailable}</div> : null}
      <KeyValues
        rows={[
          { k: "Giá đóng cửa", v: <><Price value={row.close} /> <Change value={row.changePct} /></> },
          {
            k: "Vùng vào tham khảo",
            v:
              row.zoneLow != null && row.zoneHigh != null ? (
                <>
                  <Price value={row.zoneLow} />–<Price value={row.zoneHigh} />
                </>
              ) : (
                GAP
              ),
          },
          { k: "Cắt lỗ (đáy vùng SL)", v: <Price value={row.stop} /> },
          { k: "Mốc chốt 2R", v: <Price value={row.target2R} /> },
          { k: "Điểm xếp hạng", v: fmtNum(row.rankScore, 1) },
          { k: "RS20 so với VN-Index", v: <span style={{ color: row.rsColor }}>{fmtPctSigned(row.rs20)}</span> },
          {
            k: "Sức khoẻ thiết lập",
            v: (
              <span style={{ color: row.healthColor }}>
                {row.healthLabel}
                {row.healthScore != null ? ` · ${fmtNum(row.healthScore, 0)}` : ""}
              </span>
            ),
          },
        ]}
      />
      {row.topRisk ? (
        <div>
          <h3 className="lt-section-title">Rủi ro chính</h3>
          <p className="lt-lead" style={{ fontSize: 15 }}>
            <span style={{ fontWeight: 600, color: row.topRisk.color }}>{row.topRisk.label}: </span>
            {row.topRisk.text}
          </p>
        </div>
      ) : null}
      <p className="lt-note">{row.actionHint}</p>
      <div className="lt-actions">
        <Link href="/setups" className="lt-btn lt-btn--primary">
          Mở trong Thiết lập
        </Link>
        <Link href={symbolHref(row.symbol)} className="lt-btn">
          Chi tiết mã
        </Link>
      </div>
    </>
  );
}
