"use client";

import { FreshnessBanner } from "@/components/light/shell/session-lag-banner";
import type { SessionLagDto } from "@/lib/market/session-lag";
import Link from "next/link";
import { useMemo, useState, useSyncExternalStore } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { keepWhileUrlUnchanged, resolveSelected, scopedValue, type Scoped } from "./selection";
import { SortableTh } from "../sortable-th";
import { ariaSortFor, nextWatchSort, sortWatchRows, type WatchSort } from "@/lib/setups/terminal/sort-watch-rows";
import { OrderTicketModal } from "@/components/setups/terminal/order-ticket-modal";
import type { F2Detail, F2NearMissRow, F2ViewModel } from "@/lib/setups/terminal/f2-view-model";
import { GAP, fmtNum, fmtPctSigned, valueToneVar } from "@/lib/format/vn";
import { symbolHref } from "@/lib/terminal/nav";
import { Drawer, KeyValues } from "../drawer";

export type SetupsScreenProps = {
  model: F2ViewModel;
  stale: { sessionLabel: string; consequence: string } | null;
  /** Độ trễ dữ liệu so với phiên đáng lẽ đã nhập (`MarketFreshnessDto.sessionLag`). */
  sessionLag?: SessionLagDto | null;
  loadError: string | null;
  equityVnd: number | null;
};

type Open = { kind: "setup"; symbol: string } | { kind: "scan" } | null;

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

function Change({ value }: { value: number | null }) {
  return (
    <span className="lt-num" style={{ color: valueToneVar(value, 2) }}>
      {fmtPctSigned(value)}
    </span>
  );
}

function TierPill({ tier }: { tier: "A" | "B" }) {
  return <span className={tier === "A" ? "lt-pill lt-pill--accent" : "lt-pill"}>Hạng {tier}</span>;
}

/** Cùng ngưỡng với CSS: từ 1101px hồ sơ mã nằm cố định bên phải, không mở ngăn. */
const WIDE_QUERY = "(min-width: 1101px)";

function subscribeWide(onChange: () => void) {
  const mq = window.matchMedia(WIDE_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

function useIsWide(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false
  );
}

/**
 * Màn "Thiết lập" (thay F2 terminal). Danh sách ứng viên A/B bên trái, hồ sơ
 * của mã đang chọn (gợi ý lệnh tham khảo, định cỡ, tiêu chí Cổng 2, ghi vào sổ
 * lệnh) cố định bên phải. Màn hẹp hơn 1101px không đủ chỗ cho hai cột nên hồ sơ
 * mở trong ngăn chi tiết. Cùng view model với F2 — chỉ đổi lớp trình bày.
 * `?symbol=XXX` chọn sẵn mã đó.
 */
export function SetupsScreen({ model, stale, loadError, equityVnd, sessionLag = null }: SetupsScreenProps) {
  const searchParams = useSearchParams();
  const requested = searchParams.get("symbol")?.toUpperCase() ?? null;
  const initialOpen = useMemo<Open>(
    () => (requested && model.details[requested] ? { kind: "setup", symbol: requested } : null),
    [requested, model.details]
  );
  // Mọi lựa chọn của người dùng gắn với `?symbol=` lúc chọn; URL đổi thì theo URL mới.
  const [openState, setOpenState] = useState<Scoped<Open> | null>(null);
  const setOpen = (value: Open) => setOpenState({ value, at: requested });
  const userOpen = scopedValue(openState, requested);
  const current = userOpen === undefined ? initialOpen : userOpen;
  const [ticketFor, setTicketFor] = useState<F2Detail | null>(null);
  const close = () => setOpen(null);

  const isWide = useIsWide();
  const [picked, setPicked] = useState<Scoped<string> | null>(null);
  // URL đã đổi kể từ lúc bấm → xoá hẳn lựa chọn khỏi state (không chỉ ẩn), để nó
  // không sống lại khi URL quay về giá trị cũ. Đặt state ngay trong lúc render là
  // cách React khuyên cho "state phụ thuộc prop": render lại ngay, không qua effect.
  if (keepWhileUrlUnchanged(openState, requested) !== openState) setOpenState(null);
  if (keepWhileUrlUnchanged(picked, requested) !== picked) setPicked(null);
  const n = model.candidates.length;
  // Mã đang chọn cho khung hồ sơ: mã vừa bấm, không thì mã trên URL, không thì dòng đầu.
  const selected = resolveSelected({
    picked,
    requested,
    has: (symbol) => Boolean(model.details[symbol]),
    first: model.candidates[0]?.symbol ?? null,
  });
  const paneDetail = selected ? (model.details[selected] ?? null) : null;
  const detail = current?.kind === "setup" ? (model.details[current.symbol] ?? null) : null;
  const pick = (symbol: string) => {
    setPicked({ value: symbol, at: requested });
    setOpen(window.matchMedia(WIDE_QUERY).matches ? null : { kind: "setup", symbol });
  };

  return (
    <div className="lt-page" data-testid="setups-screen">
      <div>
        <div className="lt-head__kicker">Lần quét {model.scanLabel}</div>
        <h1 className="lt-head__title">
          {n > 0 ? `${n} thiết lập Hạng A/B` : "Chưa có thiết lập Hạng A/B"}
        </h1>
      </div>

      <FreshnessBanner
        lag={sessionLag}
        stale={stale}
        fallbackConsequence="Ứng viên, vùng mua, cắt lỗ và khối lượng đề xuất bên dưới có thể chưa tính phiên gần nhất."
      />
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu không nạp được</strong>
          Các thẻ bên dưới có thể thiếu.
          <code>{loadError}</code>
        </div>
      ) : null}

      <section className="lt-card lt-card--flush" aria-labelledby="lt-su-funnel">
        <div className="lt-card__head">
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <h2 id="lt-su-funnel" className="lt-card__title">
              Đường ống bộ quét
            </h2>
            {model.verdict ? (
              <span className={LEVEL_PILL[model.verdict.level] ?? "lt-pill"}>
                Phân bổ tham khảo {model.verdict.allocation}
              </span>
            ) : null}
          </div>
          <button type="button" className="lt-linkbtn" onClick={() => setOpen({ kind: "scan" })}>
            Nhật ký quét →
          </button>
        </div>
        <div className="lt-kpis lt-su-funnel">
          {model.funnel.map((cell) => (
            <div key={cell.key} className="lt-kpi">
              <span className="lt-kpi__k">{cell.key}</span>
              <span className="lt-kpi__v lt-num">{fmtNum(cell.value, 0)}</span>
              <span className="lt-kpi__u">{cell.sub}</span>
            </div>
          ))}
        </div>
        {model.verdictBlockedReason ? <div className="lt-kpis__foot lt-note">{model.verdictBlockedReason}</div> : null}
      </section>

      <div className={`lt-su-split${paneDetail ? " lt-su-split--pane" : ""}`}>
        <div className="lt-col">
          <section className="lt-card lt-card--flush" aria-labelledby="lt-su-cands">
            <div className="lt-card__head">
              <div>
                <h2 id="lt-su-cands" className="lt-card__title">
                  Ứng viên đã lọc
                </h2>
                <div className="lt-card__sub">Bấm một mã để xem hồ sơ, gợi ý tham khảo và định cỡ.</div>
              </div>
            </div>
            {n === 0 ? (
              <div className="lt-empty">
                {model.candidatesEmptyReason ?? "Lần quét gần nhất không đưa mã nào qua đủ tiêu chí Cổng 2."}
              </div>
            ) : (
              <>
                <table className="lt-wtable lt-su-cands" data-testid="setups-candidates">
                  <caption className="lt-sr-only">Ứng viên đã lọc. Bấm mã để xem hồ sơ bên cạnh.</caption>
                  <thead>
                    <tr>
                      <th scope="col">Mã</th>
                      <th scope="col">Hạng</th>
                      <th scope="col" className="lt-wtable__num">Vùng vào</th>
                      <th scope="col" className="lt-wtable__num">Cắt lỗ</th>
                      <th scope="col" className="lt-wtable__num">% ngày</th>
                      <th scope="col" className="lt-wtable__num">Điểm</th>
                      <th scope="col">Ghi chú</th>
                    </tr>
                  </thead>
                  <tbody>
                    {model.candidates.map((row) => {
                      const d = model.details[row.symbol];
                      const hasZone = d != null && !d.suggestion.unavailable;
                      const on = row.symbol === selected;
                      return (
                        <tr key={row.symbol} className={on ? "lt-su-row--on" : undefined}>
                          <th scope="row">
                            <button
                              type="button"
                              className="lt-rowbtn"
                              aria-pressed={on}
                              onClick={() => pick(row.symbol)}
                            >
                              {row.symbol}
                            </button>
                          </th>
                          <td>
                            <TierPill tier={row.tier} />
                          </td>
                          <td className="lt-wtable__num lt-num">
                            {hasZone ? `${fmtNum(d.zoneLow, 2)}–${fmtNum(d.zoneHigh, 2)}` : GAP}
                          </td>
                          <td className="lt-wtable__num lt-num">{hasZone ? fmtNum(d.stop, 2) : GAP}</td>
                          <td className="lt-wtable__num">
                            <Change value={row.changePct} />
                          </td>
                          <td className="lt-wtable__num lt-num">{fmtNum(row.rankScore, 1)}</td>
                          <td className="lt-wtable__wrap">{row.hint}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <ul className="lt-list lt-watch-list">
                  {model.candidates.map((row) => {
                    const d = model.details[row.symbol];
                    return (
                      <li key={row.symbol} className="lt-item">
                        <button type="button" onClick={() => pick(row.symbol)}>
                          <span className="lt-item__sym">{row.symbol}</span>
                          <span className="lt-item__main">
                            <span style={{ display: "inline-flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                              <TierPill tier={row.tier} />
                              {d && !d.suggestion.unavailable ? (
                                <span className="lt-num">
                                  vùng {fmtNum(d.zoneLow, 2)}–{fmtNum(d.zoneHigh, 2)} · SL {fmtNum(d.stop, 2)}
                                </span>
                              ) : null}
                            </span>
                            <div className="lt-item__note">{row.hint}</div>
                          </span>
                          <span className="lt-item__end">
                            <Change value={row.changePct} />
                            <div className="lt-item__note lt-num">điểm {fmtNum(row.rankScore, 1)}</div>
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

          <WatchCard
            id="lt-su-near"
            title="Suýt đạt"
            sub="Gần qua Cổng 2. Không phải thiết lập."
            rows={model.nearMiss}
            emptyReason={model.nearMissEmptyReason ?? "Không có mã suýt đạt."}
          />
          <WatchCard
            id="lt-su-rs"
            title="RS dẫn dắt · trượt Cổng 2"
            sub="Mạnh hơn VN-Index nhưng chưa đủ tiêu chí."
            rows={model.rsWatch}
            emptyReason={model.rsWatchEmptyReason ?? "Không có mã nào."}
            plainStatus
          />
        </div>

        {paneDetail ? (
          <section className="lt-card lt-su-pane" aria-labelledby="lt-su-pane-title" data-testid="setups-pane">
            <div className="lt-card__head">
              <div>
                <h2 id="lt-su-pane-title" className="lt-card__title">
                  Hồ sơ {paneDetail.symbol}
                </h2>
                <div className="lt-card__sub">Điểm Cổng 2 {fmtNum(paneDetail.rankScore, 1)}</div>
              </div>
            </div>
            <div className="lt-su-pane__body">
              <SetupDetail
                detail={paneDetail}
                verdictNote={paneDetail.sizingNote ?? model.verdictBlockedReason}
                onLogTrade={() => setTicketFor(paneDetail)}
              />
            </div>
          </section>
        ) : null}
      </div>

      {/* ── Ngăn chi tiết ─────────────────────────────────────────────── */}
      <Drawer
        open={current?.kind === "scan"}
        title="Đường ống bộ quét"
        subtitle={model.scanId ? `Lần quét ${model.scanLabel}` : "Chưa có lần quét"}
        onClose={close}
      >
        <KeyValues
          rows={model.funnel.map((c) => ({
            k: c.key,
            v: (
              <span className="lt-num">
                {fmtNum(c.value, 0)} <span className="lt-note">· {c.sub}</span>
              </span>
            ),
          }))}
        />
        <div>
          <h3 className="lt-section-title">Nhật ký bộ quét</h3>
          {model.scanLog.length === 0 ? (
            <p className="lt-note">Chưa có nhật ký.</p>
          ) : (
            <ol className="lt-su-log">
              {model.scanLog.map((r, i) => (
                <li key={i}>
                  <span className="lt-num lt-note">{r.time || GAP}</span>
                  <span>{r.message}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </Drawer>

      <Drawer
        open={!isWide && current?.kind === "setup" && detail != null}
        title={detail ? `${detail.symbol} · Hạng ${detail.tier}` : ""}
        subtitle={detail ? `Điểm Cổng 2 ${fmtNum(detail.rankScore, 1)}` : undefined}
        onClose={close}
      >
        {detail ? (
          <SetupDetail
            detail={detail}
            verdictNote={detail.sizingNote ?? model.verdictBlockedReason}
            onLogTrade={() => {
              setTicketFor(detail);
              setOpen(null);
            }}
          />
        ) : null}
      </Drawer>

      {ticketFor ? (
        <OrderTicketModal
          target={{
            setupId: ticketFor.setupId,
            symbol: ticketFor.symbol,
            tier: ticketFor.tier,
            equityVnd,
          }}
          verdict={model.verdict?.level ?? null}
          onClose={() => setTicketFor(null)}
        />
      ) : null}
    </div>
  );
}

function WatchCard({
  id,
  title,
  sub,
  rows,
  emptyReason,
  plainStatus = false,
}: {
  id: string;
  title: string;
  sub: string;
  rows: F2NearMissRow[];
  emptyReason: string;
  plainStatus?: boolean;
}) {
  const router = useRouter();
  const [sort, setSort] = useState<WatchSort | null>(null);
  const sorted = useMemo(() => sortWatchRows(rows, sort), [rows, sort]);
  return (
    <section className="lt-card lt-card--flush" aria-labelledby={id}>
      <div className="lt-card__head">
        <div>
          <h2 id={id} className="lt-card__title">
            {title}
          </h2>
          <div className="lt-card__sub">{sub}</div>
        </div>
      </div>
      {rows.length === 0 ? (
        <div className="lt-empty">{emptyReason}</div>
      ) : (
        <table className="lt-su-table">
          <thead>
            <tr>
              <SortableTh label="Mã" sort={ariaSortFor(sort, "symbol")} onSort={() => setSort(nextWatchSort(sort, "symbol"))} />
              <th scope="col">{plainStatus ? "Lý do" : "Trạng thái"}</th>
              <SortableTh label="RS" className="lt-su-table__rs" sort={ariaSortFor(sort, "rs")} onSort={() => setSort(nextWatchSort(sort, "rs"))} />
              <th scope="col" className="lt-su-table__go">
                <span className="lt-sr-only">Mở</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr
                key={r.symbol}
                onClick={(e) => {
                  // Chuột trái thường mới điều hướng cả dòng; giữ Ctrl/Cmd/Shift/chuột giữa
                  // và thao tác bôi đen chữ cho trình duyệt.
                  if ((e.target as HTMLElement).closest("a")) return;
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  if (window.getSelection()?.toString()) return;
                  router.push(symbolHref(r.symbol));
                }}
              >
                <td>
                  <Link href={symbolHref(r.symbol)} className="lt-su-table__link lt-item__sym">
                    {r.symbol}
                  </Link>
                </td>
                <td
                  className={plainStatus ? "lt-su-reason" : undefined}
                  title={plainStatus ? r.status : undefined}
                  style={plainStatus ? undefined : { color: r.statusColor }}
                >
                  {r.status}
                </td>
                <td className="lt-su-table__rs lt-num" style={{ color: r.rsColor }}>
                  {fmtPctSigned(r.rs20)}
                </td>
                <td className="lt-su-table__go">
                  <Chevron />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

const CHART_W = 420;
const CHART_H = 140;

function ProfileChart({ detail }: { detail: F2Detail }) {
  const closes = detail.closes;
  if (closes.length < 2) return <p className="lt-note">Chưa đủ lịch sử giá để vẽ.</p>;
  const lo = Math.min(...closes, detail.stop, detail.zoneLow);
  const hi = Math.max(...closes, detail.zoneHigh);
  const span = hi - lo || 1;
  const y = (v: number) => CHART_H - 6 - ((v - lo) / span) * (CHART_H - 12);
  const x = (i: number) => (i / (closes.length - 1)) * CHART_W;
  const path = closes.map((c, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(c).toFixed(1)}`).join(" ");
  const zoneTop = y(detail.zoneHigh);
  return (
    <figure style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        width="100%"
        height={CHART_H}
        fill="none"
        role="img"
        aria-label={`${detail.symbol}: giá ${closes.length} phiên, vùng vào và đáy vùng SL`}
      >
        <rect x="0" y={zoneTop} width={CHART_W} height={Math.max(2, y(detail.zoneLow) - zoneTop)} fill="var(--lt-up)" fillOpacity="0.1" />
        <line x1="0" y1={y(detail.stop)} x2={CHART_W} y2={y(detail.stop)} stroke="var(--lt-down)" strokeWidth="1.2" strokeDasharray="5 4" />
        <path d={path} stroke="var(--lt-accent)" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <figcaption className="lt-note">
        {closes.length} phiên · dải xanh: vùng vào tham khảo · nét đứt đỏ: đáy vùng SL
      </figcaption>
    </figure>
  );
}

function SetupDetail({
  detail,
  verdictNote,
  onLogTrade,
}: {
  detail: F2Detail;
  verdictNote: string | null;
  onLogTrade: () => void;
}) {
  const s = detail.suggestion;
  return (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" }}>
        <span className="lt-num" style={{ fontSize: 26, fontWeight: 700 }}>
          {fmtNum(detail.close, 2)}
        </span>
        <Change value={detail.changePct} />
        <TierPill tier={detail.tier} />
      </div>

      <ProfileChart detail={detail} />

      {detail.kpis.length > 0 ? (
        <div className="lt-su-kpis">
          {detail.kpis.map((k) => (
            <div key={k.key} className="lt-stat">
              <div className="lt-stat__k">{k.key}</div>
              <div className="lt-num" style={{ fontWeight: 600, color: k.color }}>
                {k.value}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
          <h3 className="lt-section-title">Gợi ý lệnh · vùng tham khảo</h3>
          <a href={s.evidence.href} target="_blank" rel="noreferrer" style={{ fontSize: 13 }}>
            {s.evidence.label}
          </a>
        </div>
        {s.unavailable ? (
          <div className="lt-banner">{s.unavailable}</div>
        ) : (
          <>
            <KeyValues
              rows={[...s.rows, ...s.targets].map((r) => ({
                k: r.note ? `${r.key} · ${r.note}` : r.key,
                v: (
                  <span className="lt-num" style={{ color: r.color }}>
                    {r.value}
                  </span>
                ),
              }))}
            />
            {s.asOf ? <p className="lt-note" style={{ marginTop: 6 }}>{s.asOf}</p> : null}
          </>
        )}
      </div>

      {!s.unavailable && s.risks.length > 0 ? (
        <div>
          <h3 className="lt-section-title">Rủi ro</h3>
          <ul className="lt-su-risks">
            {s.risks.map((r, i) => (
              <li key={`${i}-${r.code}`}>
                <span style={{ fontWeight: 600, color: r.color }}>{r.label}</span>
                <span>{r.text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <h3 className="lt-section-title">Định cỡ vị thế đề xuất</h3>
        {detail.sizingBlocked ? (
          <div className="lt-banner">{detail.sizingBlocked}</div>
        ) : (
          <KeyValues
            rows={detail.sizing.map((r) => ({
              k: r.key,
              v: (
                <span className="lt-num" style={{ color: r.color }}>
                  {r.value}
                </span>
              ),
            }))}
          />
        )}
        {detail.sizingWarnings.map((w) => (
          <p key={w} className="lt-note" style={{ color: "var(--lt-warn)", marginTop: 6 }}>
            {w}
          </p>
        ))}
        {verdictNote ? <p className="lt-note" style={{ marginTop: 6 }}>{verdictNote}</p> : null}
      </div>

      {detail.gate2.length > 0 ? (
        <div>
          <h3 className="lt-section-title">Tiêu chí Cổng 2</h3>
          <KeyValues
            rows={detail.gate2.map((g) => ({
              k: `${g.mark === "✓" ? "✓" : "!"} ${g.label}`,
              v: <span style={{ color: g.color }}>{g.value}</span>,
            }))}
          />
        </div>
      ) : null}

      <div className="lt-actions">
        <button
          type="button"
          className="lt-btn lt-btn--primary"
          onClick={onLogTrade}
          disabled={detail.sizingBlocked != null}
        >
          Ghi vào sổ lệnh
        </button>
        <Link href={symbolHref(detail.symbol)} className="lt-btn">
          Chi tiết mã
        </Link>
      </div>
    </>
  );
}
