"use client";

import { FreshnessBanner, lagCoversEquity } from "@/components/light/shell/session-lag-banner";
import type { SessionLagDto } from "@/lib/market/session-lag";
import Link from "next/link";
import { useState } from "react";
import { Sparkline } from "@/components/terminal/sparkline";
import {
  ClosedTradeModal,
  ManualTradeModal,
  PositionModal,
} from "@/components/book/terminal/f4-modals";
import { GAP, fmtNum, fmtPct, fmtPctSigned, fmtVndCompactSigned, valueToneVar } from "@/lib/format/vn";
import type {
  F4ClosedRow,
  F4OpenRow,
  F4ViewModel,
} from "@/lib/trades/terminal/f4-view-model";
import { symbolHref } from "@/lib/terminal/nav";
import { Drawer, KeyValues } from "../drawer";
import type { RiskLockView } from "@/lib/risk-locks/view";
import { RiskLockPanel } from "./risk-lock-panel";

export type BookScreenProps = {
  model: F4ViewModel;
  loadError: string | null;
  /** Độ trễ dữ liệu so với phiên đáng lẽ đã nhập (`MarketFreshnessDto.sessionLag`). */
  sessionLag?: SessionLagDto | null;
  /** Ghi chú sau lệnh theo id, để form ghi chú điền sẵn. */
  exitNotesById: Record<string, string>;
  /** Khoá tạo lệnh tiền thật (ADR 0005). */
  riskLock: RiskLockView;
};

type Open =
  | { kind: "position"; id: string }
  | { kind: "closed"; id: string }
  | { kind: "stats" }
  | { kind: "log" }
  | null;

/** Modal thao tác (dùng lại form của F4 — server action không đổi). */
type Modal = { kind: "manual" } | { kind: "manage"; id: string } | { kind: "note"; id: string } | null;

const RISK_KEY = "Rủi ro đang mở";
const LOG_PREVIEW = 5;

/** "LÃI/LỖ THÁNG" → "Lãi/lỗ tháng": nhãn KPI của view model viết hoa kiểu terminal. */
function sentence(label: string): string {
  const lower = label.toLocaleLowerCase("vi");
  return lower.charAt(0).toLocaleUpperCase("vi") + lower.slice(1);
}

/** "MUA"/"BÁN" của view model → "Mua"/"Bán" (không in hoa như một mệnh lệnh). */
function side(direction: string): string {
  return sentence(direction);
}

function fmtR(r: number | null): string {
  return r == null ? GAP : `${r >= 0 ? "+" : ""}${fmtNum(r, 2)}R`;
}

/** Khoảng cách từ giá hiện tại tới cắt lỗ, theo chiều lệnh; dương = còn đệm. */
function stopDistancePct(row: F4OpenRow): number | null {
  if (row.markPrice == null || row.stopLoss == null || row.markPrice <= 0) return null;
  const long = row.direction === "MUA";
  const gap = long ? row.markPrice - row.stopLoss : row.stopLoss - row.markPrice;
  return (gap / row.markPrice) * 100;
}

function Chevron() {
  return (
    <svg className="lt-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Tone({ value, digits, children }: { value: number | null; digits?: number; children: React.ReactNode }) {
  return (
    <span className="lt-num" style={{ color: valueToneVar(value, digits) }}>
      {children}
    </span>
  );
}

/**
 * Màn "Sổ lệnh" (thay F4 terminal). Dải chỉ số (rủi ro đang chịu đứng đầu) và
 * khoá rủi ro ở trên; rồi bảng vị thế đang mở, lệnh đã đóng và nhật ký rủi
 * ro. Bấm mã để mở ngăn chi tiết; thao tác (dời stop, đóng vị thế,
 * ghi chú) mở form có sẵn.
 */
export function BookScreen({ model, loadError, exitNotesById, riskLock, sessionLag = null }: BookScreenProps) {
  const [open, setOpen] = useState<Open>(null);
  const [modal, setModal] = useState<Modal>(null);
  const close = () => setOpen(null);

  const riskKpi = model.kpis.find((k) => k.key === RISK_KEY) ?? null;
  const statKpis = model.kpis.filter((k) => k.key !== RISK_KEY);
  const staleRows = model.openRows.filter((r) => r.stale);
  const staleSymbols = staleRows.map((r) => r.symbol).join(", ");

  const position = open?.kind === "position" ? (model.openRows.find((r) => r.id === open.id) ?? null) : null;
  const closed = open?.kind === "closed" ? (model.closedRows.find((r) => r.id === open.id) ?? null) : null;
  const manageRow = modal?.kind === "manage" ? (model.openRows.find((r) => r.id === modal.id) ?? null) : null;
  const noteRow = modal?.kind === "note" ? (model.closedRows.find((r) => r.id === modal.id) ?? null) : null;

  /** Từ ngăn chi tiết sang form: đóng ngăn trước để hai lớp modal không chồng nhau. */
  const toModal = (m: Modal) => {
    setOpen(null);
    setModal(m);
  };

  const equityRising =
    model.equityCurve.length >= 2 && model.equityCurve[model.equityCurve.length - 1] >= model.equityCurve[0];
  const equityTone = equityRising ? "var(--lt-up)" : "var(--lt-down)";

  return (
    <div className="lt-page" data-testid="book-screen">
      <div className="lt-bk-head">
        <div>
          <div className="lt-head__kicker">{model.openSummary || "Chưa có vị thế đang mở"}</div>
          <h1 className="lt-head__title">Sổ lệnh</h1>
        </div>
        <button type="button" className="lt-btn lt-btn--primary" onClick={() => setModal({ kind: "manual" })}>
          + Ghi lệnh tay
        </button>
      </div>

      {/* Sổ lệnh không có lần quét nào để tự suy "dữ liệu cũ", nên chỉ có băng dùng chung. */}
      <FreshnessBanner
        lag={sessionLag}
        stale={null}
        fallbackConsequence="Giá hiện tại và lãi/lỗ tạm tính của các vị thế đang mở có thể chưa tính phiên gần nhất."
      />
      {staleRows.length > 0 ? (
        <div className="lt-banner" role="status" data-testid="book-stale-positions">
          <strong>
            {staleRows.length}/{model.openRows.length} vị thế đang định giá bằng dữ liệu cũ
          </strong>
          {/* Băng dùng chung phía trên đã nêu nguyên nhân (nến cổ phiếu chậm) và hệ
              quả với giá, lãi/lỗ: ở đây chỉ giữ phần riêng — vị thế nào. */}
          {staleSymbols}
          {lagCoversEquity(sessionLag)
            ? ". "
            : ": lãi/lỗ chưa thực hiện và bội số R tính trên giá cũ hoặc thiếu bar giá. "}
          Bấm vào từng vị thế để xem phiên cụ thể.
        </div>
      ) : null}
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu sổ lệnh không nạp được</strong>
          Các thẻ bên dưới có thể trống hoặc thiếu số.
          <code>{loadError}</code>
        </div>
      ) : null}

      <section className="lt-card lt-card--flush" aria-labelledby="lt-bk-stats">
        <div className="lt-card__head">
          <h2 id="lt-bk-stats" className="lt-card__title">
            Kết quả và rủi ro
          </h2>
          <button type="button" className="lt-linkbtn" onClick={() => setOpen({ kind: "stats" })}>
            Đường vốn và chi tiết →
          </button>
        </div>
        <div className="lt-kpis lt-bk-kpis">
          <div className="lt-kpi">
            <span className="lt-kpi__k">Rủi ro đang chịu</span>
            <span className="lt-kpi__v lt-num" style={{ color: riskKpi?.color }}>
              {riskKpi?.value ?? GAP}
            </span>
            <span className="lt-kpi__u">{riskKpi?.sub ?? "chưa đặt trần"} · nếu mọi vị thế chạm cắt lỗ</span>
          </div>
          {statKpis.map((k) => (
            <div key={k.key} className="lt-kpi">
              <span className="lt-kpi__k">{sentence(k.key)}</span>
              <span className="lt-kpi__v lt-num" style={{ color: k.color }}>
                {k.value}
              </span>
              <span className="lt-kpi__u">{k.sub}</span>
            </div>
          ))}
        </div>
      </section>

      <RiskLockPanel view={riskLock} />

      <div className="lt-col">
        <div className="lt-col">
          <section className="lt-card lt-card--flush" aria-labelledby="lt-bk-open">
            <div className="lt-card__head">
              <div>
                <h2 id="lt-bk-open" className="lt-card__title">
                  Vị thế đang mở
                </h2>
                <div className="lt-card__sub">Giá hiện tại, khoảng cách tới cắt lỗ và bội số R.</div>
              </div>
            </div>
            {model.openRows.length === 0 ? (
              <div className="lt-empty">
                {model.openEmptyReason ?? "Chưa có vị thế nào đang mở."}{" "}
                <Link href="/setups">Xem bảng Thiết lập →</Link>
              </div>
            ) : (
              <>
                <table className="lt-wtable" data-testid="book-open-table">
                  <caption className="lt-sr-only">Vị thế đang mở. Bấm mã để xem chi tiết và thao tác.</caption>
                  <thead>
                    <tr>
                      <th scope="col">Mã</th>
                      <th scope="col">Chiều</th>
                      <th scope="col" className="lt-wtable__num">KL</th>
                      <th scope="col" className="lt-wtable__num">Giá vào</th>
                      <th scope="col" className="lt-wtable__num">Giá hiện tại</th>
                      <th scope="col" className="lt-wtable__num">Cắt lỗ</th>
                      <th scope="col" className="lt-wtable__num">Cách cắt lỗ</th>
                      <th scope="col" className="lt-wtable__num">Lãi/lỗ</th>
                      <th scope="col" className="lt-wtable__num">R</th>
                      <th scope="col">Sức khoẻ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.openRows.map((row) => {
                      const dist = stopDistancePct(row);
                      const note = row.staleReason ?? row.alert;
                      return (
                        <tr key={row.id}>
                          <th scope="row">
                            <button
                              type="button"
                              className="lt-rowbtn"
                              onClick={() => setOpen({ kind: "position", id: row.id })}
                              aria-label={`Chi tiết vị thế ${row.symbol}`}
                            >
                              {row.symbol}
                            </button>
                          </th>
                          <td>{side(row.direction)}</td>
                          <td className="lt-wtable__num lt-num">{fmtNum(row.quantity, 0)}</td>
                          <td className="lt-wtable__num lt-num">{fmtNum(row.entryPrice, 2)}</td>
                          <td className="lt-wtable__num lt-num" style={{ fontWeight: 600 }}>
                            {fmtNum(row.markPrice, 2)}
                          </td>
                          <td className="lt-wtable__num lt-num">{fmtNum(row.stopLoss, 2)}</td>
                          <td className="lt-wtable__num lt-num">{dist == null ? GAP : fmtPct(dist, 1)}</td>
                          <td className="lt-wtable__num">
                            <Tone value={row.unrealizedVnd}>{fmtVndCompactSigned(row.unrealizedVnd)}</Tone>
                          </td>
                          <td className="lt-wtable__num">
                            <Tone value={row.rMultiple}>{fmtR(row.rMultiple)}</Tone>
                          </td>
                          <td className="lt-wtable__wrap">
                            <span style={{ color: row.healthColor, fontWeight: 600 }}>{sentence(row.healthLabel)}</span>
                            {note ? ` · ${note}` : ""}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <ul className="lt-list lt-watch-list">
                  {model.openRows.map((row) => {
                    const dist = stopDistancePct(row);
                    return (
                      <li key={row.id} className="lt-item">
                        <button
                          type="button"
                          onClick={() => setOpen({ kind: "position", id: row.id })}
                          aria-label={`Chi tiết vị thế ${row.symbol}`}
                        >
                          <span className="lt-item__sym">
                            {row.symbol}
                            <span className="lt-bk-dot" style={{ background: row.healthColor }} aria-hidden="true" />
                          </span>
                          <span className="lt-item__main">
                            {side(row.direction)} {fmtNum(row.quantity, 0)} cp · giá{" "}
                            <span className="lt-num" style={{ fontWeight: 600 }}>
                              {fmtNum(row.markPrice, 2)}
                            </span>
                            {" · "}
                            {dist == null ? "chưa có cắt lỗ" : `cách cắt lỗ ${fmtPct(dist, 1)}`}
                            <div className="lt-item__note">
                              <span style={{ color: row.healthColor, fontWeight: 600 }}>{sentence(row.healthLabel)}</span>
                              {row.staleReason ?? row.alert ? ` · ${row.staleReason ?? row.alert}` : ""}
                            </div>
                          </span>
                          <span className="lt-item__end">
                            <Tone value={row.rMultiple}>{fmtR(row.rMultiple)}</Tone>
                            <div className="lt-item__note">
                              <Tone value={row.unrealizedVnd}>{fmtVndCompactSigned(row.unrealizedVnd)}</Tone>
                            </div>
                          </span>
                          <Chevron />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>

          <section className="lt-card lt-card--flush" aria-labelledby="lt-bk-closed">
            <div className="lt-card__head">
              <div>
                <h2 id="lt-bk-closed" className="lt-card__title">
                  Lệnh đã đóng
                </h2>
                {model.closedRows.length > 0 ? (
                  <div className="lt-card__sub">{fmtNum(model.closedRows.length, 0)} lệnh, mới nhất trước.</div>
                ) : null}
              </div>
            </div>
            {model.closedRows.length === 0 ? (
              <div className="lt-empty">{model.closedEmptyReason ?? "Lệnh xuất hiện ở đây sau khi đóng vị thế."}</div>
            ) : (
              <>
                <table className="lt-wtable" data-testid="book-closed-table">
                  <caption className="lt-sr-only">Lệnh đã đóng. Bấm mã để xem chi tiết và ghi chú.</caption>
                  <thead>
                    <tr>
                      <th scope="col">Mã</th>
                      <th scope="col">Vào → ra</th>
                      <th scope="col" className="lt-wtable__num">KL</th>
                      <th scope="col" className="lt-wtable__num">Giá vào</th>
                      <th scope="col" className="lt-wtable__num">Giá ra</th>
                      <th scope="col" className="lt-wtable__num">Lãi/lỗ</th>
                      <th scope="col" className="lt-wtable__num">R</th>
                      <th scope="col">Lý do đóng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.closedRows.map((row) => (
                      <tr key={row.id}>
                        <th scope="row">
                          <button
                            type="button"
                            className="lt-rowbtn"
                            onClick={() => setOpen({ kind: "closed", id: row.id })}
                            aria-label={`Chi tiết lệnh đã đóng ${row.symbol}`}
                          >
                            {row.symbol}
                          </button>
                        </th>
                        <td>
                          {row.entryLabel} → {row.exitLabel}
                        </td>
                        <td className="lt-wtable__num lt-num">{fmtNum(row.quantity, 0)}</td>
                        <td className="lt-wtable__num lt-num">{fmtNum(row.entryPrice, 2)}</td>
                        <td className="lt-wtable__num lt-num">{fmtNum(row.exitPrice, 2)}</td>
                        <td className="lt-wtable__num">
                          <Tone value={row.realizedPnlVnd}>{fmtVndCompactSigned(row.realizedPnlVnd)}</Tone>
                        </td>
                        <td className="lt-wtable__num">
                          <Tone value={row.rMultiple}>{fmtR(row.rMultiple)}</Tone>
                        </td>
                        <td className="lt-wtable__wrap">{row.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ul className="lt-list lt-watch-list">
                  {model.closedRows.map((row) => (
                    <li key={row.id} className="lt-item">
                      <button
                        type="button"
                        onClick={() => setOpen({ kind: "closed", id: row.id })}
                        aria-label={`Chi tiết lệnh đã đóng ${row.symbol}`}
                      >
                        <span className="lt-item__sym">{row.symbol}</span>
                        <span className="lt-item__main">
                          {row.reason}
                          <div className="lt-item__note">
                            {row.entryLabel} → {row.exitLabel}
                          </div>
                        </span>
                        <span className="lt-item__end">
                          <Tone value={row.rMultiple}>{fmtR(row.rMultiple)}</Tone>
                          <div className="lt-item__note">
                            <Tone value={row.realizedPnlVnd}>{fmtVndCompactSigned(row.realizedPnlVnd)}</Tone>
                          </div>
                        </span>
                        <Chevron />
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>

        <section className="lt-card" aria-labelledby="lt-bk-log">
          <div className="lt-card__head">
            <div>
              <h2 id="lt-bk-log" className="lt-card__title">
                Nhật ký rủi ro
              </h2>
              <div className="lt-card__sub">Mốc mở/đóng lệnh và các lần đánh giá sức khoẻ.</div>
            </div>
          </div>
          {model.riskLog.length === 0 ? (
            <div className="lt-note">{model.riskLogEmptyReason ?? "Sự kiện được ghi khi mở hoặc đóng lệnh."}</div>
          ) : (
            <RiskLog rows={model.riskLog.slice(0, LOG_PREVIEW)} />
          )}
          {model.riskLog.length > LOG_PREVIEW ? (
            <div className="lt-actions">
              <button type="button" className="lt-btn lt-btn--ghost" onClick={() => setOpen({ kind: "log" })}>
                Xem cả {fmtNum(model.riskLog.length, 0)} sự kiện →
              </button>
            </div>
          ) : null}
        </section>
      </div>

      {/* ── Ngăn chi tiết ─────────────────────────────────────────────── */}
      <Drawer
        open={position != null}
        title={position ? `${position.symbol} · ${side(position.direction)}` : ""}
        subtitle={position ? `${fmtNum(position.quantity, 0)} cp · giữ ${fmtNum(position.holdingDays, 0)} ngày` : undefined}
        onClose={close}
      >
        {position ? (
          <>
            {position.staleReason ? <div className="lt-banner">{position.staleReason}</div> : null}
            <KeyValues
              rows={[
                { k: "Giá vào", v: fmtNum(position.entryPrice, 2) },
                { k: "Giá hiện tại", v: fmtNum(position.markPrice, 2) },
                { k: "Cắt lỗ", v: fmtNum(position.stopLoss, 2) },
                {
                  k: "Khoảng cách tới cắt lỗ",
                  v: (() => {
                    const d = stopDistancePct(position);
                    return d == null ? GAP : fmtPct(d, 1);
                  })(),
                },
                { k: "Chốt lời", v: fmtNum(position.takeProfit, 2) },
                { k: "Lãi/lỗ chưa thực hiện", v: <Tone value={position.unrealizedVnd}>{fmtVndCompactSigned(position.unrealizedVnd)}</Tone> },
                { k: "Theo %", v: <Tone value={position.unrealizedPct} digits={2}>{fmtPctSigned(position.unrealizedPct)}</Tone> },
                { k: "Bội số R", v: <Tone value={position.rMultiple}>{fmtR(position.rMultiple)}</Tone> },
                {
                  k: "Sức khoẻ",
                  v: <span style={{ color: position.healthColor }}>{sentence(position.healthLabel)}</span>,
                },
              ]}
            />
            {position.alert ? (
              <div>
                <h3 className="lt-section-title">Cảnh báo</h3>
                <p className="lt-lead" style={{ fontSize: 15 }}>{position.alert}</p>
              </div>
            ) : null}
            <div className="lt-actions">
              <button type="button" className="lt-btn lt-btn--primary" onClick={() => toModal({ kind: "manage", id: position.id })}>
                Dời cắt lỗ / đóng vị thế
              </button>
              <Link href={symbolHref(position.symbol)} className="lt-btn">
                Chi tiết mã
              </Link>
            </div>
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={closed != null}
        title={closed ? `${closed.symbol} · đã đóng` : ""}
        subtitle={closed ? `${closed.entryLabel} → ${closed.exitLabel}` : undefined}
        onClose={close}
      >
        {closed ? <ClosedDetail row={closed} note={exitNotesById[closed.id] ?? ""} onNote={() => toModal({ kind: "note", id: closed.id })} /> : null}
      </Drawer>

      <Drawer open={open?.kind === "stats"} title="Kết quả giao dịch" subtitle={model.equityCurveNote} onClose={close}>
        {model.equityCurve.length >= 2 ? (
          <div>
            <h3 className="lt-section-title">Đường vốn thực hiện</h3>
            <Sparkline values={model.equityCurve} width={420} height={120} tone={equityTone} label={model.equityCurveNote} />
          </div>
        ) : (
          <p className="lt-note">Đường vốn xuất hiện sau lệnh đầu tiên được đóng.</p>
        )}
        <KeyValues
          rows={model.kpis.map((k) => ({
            k: sentence(k.key),
            v: (
              <span>
                <span className="lt-num" style={{ color: k.color }}>{k.value}</span>
                {k.sub ? <span className="lt-note"> · {k.sub}</span> : null}
              </span>
            ),
          }))}
        />
      </Drawer>

      <Drawer open={open?.kind === "log"} title="Nhật ký rủi ro" subtitle={`${fmtNum(model.riskLog.length, 0)} sự kiện`} onClose={close}>
        <RiskLog rows={model.riskLog} />
      </Drawer>

      {/* ── Form thao tác (dùng lại của F4) ─────────────────────────────── */}
      {modal?.kind === "manual" ? <ManualTradeModal onClose={() => setModal(null)} /> : null}
      {manageRow ? <PositionModal row={manageRow} onClose={() => setModal(null)} /> : null}
      {noteRow ? (
        <ClosedTradeModal row={noteRow} exitNote={exitNotesById[noteRow.id] ?? ""} onClose={() => setModal(null)} />
      ) : null}
    </div>
  );
}

function RiskLog({ rows }: { rows: F4ViewModel["riskLog"] }) {
  return (
    <ol className="lt-bk-log">
      {rows.map((r) => (
        <li key={r.id}>
          <span className="lt-bk-log__t lt-num">{r.time}</span>
          <span style={{ color: r.color }}>{r.message}</span>
        </li>
      ))}
    </ol>
  );
}

function ClosedDetail({ row, note, onNote }: { row: F4ClosedRow; note: string; onNote: () => void }) {
  return (
    <>
      <KeyValues
        rows={[
          { k: "Khối lượng", v: `${fmtNum(row.quantity, 0)} cp` },
          { k: "Giá vào", v: fmtNum(row.entryPrice, 2) },
          { k: "Giá ra", v: fmtNum(row.exitPrice, 2) },
          { k: "Lãi/lỗ thực hiện", v: <Tone value={row.realizedPnlVnd}>{fmtVndCompactSigned(row.realizedPnlVnd)}</Tone> },
          { k: "Bội số R", v: <Tone value={row.rMultiple}>{fmtR(row.rMultiple)}</Tone> },
          { k: "Lý do đóng", v: row.reason },
        ]}
      />
      <div>
        <h3 className="lt-section-title">Ghi chú sau lệnh</h3>
        <p className="lt-lead" style={{ fontSize: 15, whiteSpace: "pre-wrap" }}>
          {note || <span className="lt-note">Chưa có ghi chú.</span>}
        </p>
      </div>
      <div className="lt-actions">
        <button type="button" className="lt-btn lt-btn--primary" onClick={onNote}>
          {note ? "Sửa ghi chú" : "Thêm ghi chú"}
        </button>
        <Link href={symbolHref(row.symbol)} className="lt-btn">
          Chi tiết mã
        </Link>
      </div>
    </>
  );
}
