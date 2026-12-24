"use client";

import Link from "next/link";
import { useState } from "react";
import { Drawer, KeyValues } from "@/components/light/drawer";
import { Sparkline } from "@/components/terminal/sparkline";
import { GAP, fmtNum, fmtPct, fmtPctSigned, valueToneVar } from "@/lib/format/vn";
import type {
  F3AgentRow,
  F3BattleDetail,
  F3ViewModel,
} from "@/lib/paper-lab/terminal/f3-view-model";
import {
  ADJUSTMENT_CAVEAT,
  FRACTION_EXPLAINER,
  type ArenaSessionNotices,
} from "@/lib/paper-lab/terminal/session-notices";

export type ArenaScreenProps = {
  model: F3ViewModel;
  loadError: string | null;
  /** Số đo bảng xếp hạng thuộc một phiên cũ hơn phiên thị trường gần nhất. */
  stale: { sessionLabel: string; consequence: string } | null;
  /**
   * Những điều làm số liệu của phiên mới nhất phải được đọc khác đi (phiên bị
   * đóng thiếu quyết định, vị thế chưa điều chỉnh giá). `null` ở phiên thường.
   */
  notices?: ArenaSessionNotices | null;
};

type Open =
  | { kind: "agent"; row: F3AgentRow }
  | { kind: "battle"; id: string }
  | { kind: "missing" }
  | { kind: "unadjusted" }
  | null;

/** Dấu cạnh tên tác tử có chú thích về phiên; nội dung nằm trong ngăn chi tiết. */
function NoteMark({ notes }: { notes: string[] | undefined }) {
  if (!notes || notes.length === 0) return null;
  return (
    <span className="lt-pl-mark" data-testid="arena-agent-mark">
      <span aria-hidden="true">※</span>
      <span className="lt-sr-only">Có chú thích về phiên: {notes.join(" ")}</span>
    </span>
  );
}

function Chevron() {
  return (
    <svg className="lt-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

function Signed({ value }: { value: number | null }) {
  return (
    <span className="lt-num" style={{ color: valueToneVar(value, 2) }}>
      {fmtPctSigned(value)}
    </span>
  );
}

/**
 * Màn Đấu trường mô phỏng (thay F3 terminal), cùng F3ViewModel.
 * Bảng xếp hạng và trận đấu là danh sách bấm được; chi tiết mở trong ngăn bên.
 */
export function ArenaScreen({ model, loadError, stale, notices = null }: ArenaScreenProps) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const battle: F3BattleDetail | null =
    open?.kind === "battle" ? (model.battleDetails[open.id] ?? null) : null;
  const { disclaimer } = model;
  const missing = notices?.missingDecisions ?? null;
  const unadjusted = notices?.unadjusted ?? null;
  const agentNotes = notices?.agentNotes ?? {};
  const openAgentId = open?.kind === "agent" ? open.row.agentId : null;
  const realized = openAgentId ? (notices?.agentRealized[openAgentId] ?? null) : null;
  const adjustments = openAgentId ? (notices?.agentAdjustments[openAgentId] ?? []) : [];

  return (
    <div className="lt-page" data-testid="f3-arena">
      <div>
        <div className="lt-head__kicker">Đấu trường mô phỏng</div>
        <h1 className="lt-head__title">Các tác tử cạnh tranh trên cùng dữ liệu thị trường</h1>
      </div>

      <div className="lt-pl-sim" role="note">
        <span className="lt-pill lt-pill--warn">Mô phỏng</span>
        <span className="lt-pl-sim__text">
          Không dùng vốn thật — mọi danh mục, lệnh và kết quả ở đây đều là giả lập.
        </span>
        <dl className="lt-pl-sim__stats" data-testid="arena-counts">
          <div>
            <dt>Tác tử</dt>
            <dd>{fmtNum(disclaimer.agentCount, 0)}</dd>
          </div>
          <div>
            <dt>Trận</dt>
            <dd>{fmtNum(disclaimer.battleCount, 0)}</dd>
          </div>
          <div>
            <dt>Quyết định</dt>
            <dd>{fmtNum(disclaimer.decisionCount, 0)}</dd>
          </div>
        </dl>
      </div>

      {stale ? (
        <div className="lt-banner" role="status">
          <strong>Số đo đang ở phiên {stale.sessionLabel}</strong>
          {stale.consequence}
        </div>
      ) : null}
      {missing ? (
        <div className="lt-banner lt-pl-notice" role="status" data-testid="arena-notice-missing">
          <div>
            <strong>{missing.title}</strong>
            {missing.body}
          </div>
          <button type="button" className="lt-linkbtn" onClick={() => setOpen({ kind: "missing" })}>
            Xem các quyết định →
          </button>
        </div>
      ) : null}
      {unadjusted ? (
        <div className="lt-banner lt-pl-notice" role="status" data-testid="arena-notice-unadjusted">
          <div>
            <strong>{unadjusted.title}</strong>
            {unadjusted.body}
          </div>
          <button type="button" className="lt-linkbtn" onClick={() => setOpen({ kind: "unadjusted" })}>
            Xem các vị thế →
          </button>
        </div>
      ) : null}
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu đấu trường không nạp được</strong>
          Các thẻ bên dưới có thể trống hoặc thiếu.
          <code>{loadError}</code>
        </div>
      ) : null}

      <div className="lt-row">
        <div className="lt-grow lt-col">
      <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-board">
        <div className="lt-card__head">
          <div>
            <h2 id="lt-pl-board" className="lt-card__title">
              Bảng xếp hạng
            </h2>
            <div className="lt-card__sub">Xếp theo hiệu quả trên danh mục mô phỏng.</div>
          </div>
          <Link href="/paper-lab/ops" className="lt-more">
            Vận hành →
          </Link>
        </div>
        {model.agents.length === 0 ? (
          <div className="lt-empty">
            {model.agentsEmptyReason ?? "Chưa có danh mục mô phỏng nào được khởi tạo."}
          </div>
        ) : (
          <>
          <table className="lt-wtable" data-testid="arena-board-table">
            <caption className="lt-sr-only">Bảng xếp hạng tác tử. Bấm tên để xem chi tiết.</caption>
            <thead>
              <tr>
                <th scope="col" className="lt-wtable__num">#</th>
                <th scope="col">Tác tử</th>
                <th scope="col">Lớp</th>
                <th scope="col" className="lt-wtable__num">Lệnh</th>
                <th scope="col" className="lt-wtable__num">Thắng</th>
                <th scope="col" className="lt-wtable__num">Sharpe</th>
                <th scope="col" className="lt-wtable__num">Sụt tối đa</th>
                <th scope="col">NAV</th>
                <th scope="col" className="lt-wtable__num">Lãi/lỗ</th>
              </tr>
            </thead>
            <tbody>
              {model.agents.map((row) => (
                <tr key={row.agentId}>
                  <td className="lt-wtable__num">{row.rank}</td>
                  <th scope="row">
                    <button
                      type="button"
                      className="lt-rowbtn"
                      onClick={() => setOpen({ kind: "agent", row })}
                      aria-label={`Chi tiết tác tử ${row.name}`}
                    >
                      {row.name}
                    </button>
                    <NoteMark notes={agentNotes[row.agentId]} />
                  </th>
                  <td>
                    <span className="lt-pl-class" style={{ color: row.classColor }}>
                      {row.classLabel}
                    </span>
                  </td>
                  <td className="lt-wtable__num">{fmtNum(row.tradeCount, 0)}</td>
                  <td className="lt-wtable__num">{fmtPct(row.winRatePct, 0)}</td>
                  <td className="lt-wtable__num">{fmtNum(row.sharpeLike, 2)}</td>
                  <td className="lt-wtable__num">{fmtPct(row.maxDrawdownPct, 1)}</td>
                  <td>
                    {row.navSparkline.length >= 2 ? (
                      <Sparkline
                        values={row.navSparkline}
                        width={80}
                        height={20}
                        tone="var(--lt-accent)"
                        label={`NAV ${row.name}`}
                      />
                    ) : (
                      GAP
                    )}
                  </td>
                  <td className="lt-wtable__num" style={{ fontWeight: 600 }}>
                    <Signed value={row.pnlPct} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="lt-list lt-watch-list">
            {model.agents.map((row) => (
              <li key={row.agentId} className="lt-item">
                <button
                  type="button"
                  className="lt-pl-agent"
                  onClick={() => setOpen({ kind: "agent", row })}
                >
                  <span className="lt-pl-rank lt-num">{row.rank}</span>
                  <span className="lt-item__main">
                    <span style={{ fontWeight: 600, color: "var(--lt-ink)" }}>{row.name}</span>
                    <NoteMark notes={agentNotes[row.agentId]} />{" "}
                    <span className="lt-pl-class" style={{ color: row.classColor }}>
                      {row.classLabel}
                    </span>
                    <div className="lt-item__note lt-num">
                      {fmtNum(row.tradeCount, 0)} lệnh · thắng {fmtPct(row.winRatePct, 0)} · sụt tối
                      đa {fmtPct(row.maxDrawdownPct, 1)}
                    </div>
                  </span>
                  <span className="lt-item__end lt-pl-spark">
                    {row.navSparkline.length >= 2 ? (
                      <span className="lt-pl-spark__chart">
                        <Sparkline
                          values={row.navSparkline}
                          width={72}
                          height={22}
                          tone="var(--lt-accent)"
                          label={`NAV ${row.name}`}
                        />
                      </span>
                    ) : null}
                    <Signed value={row.pnlPct} />
                  </span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
          </>
        )}
      </section>

      <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-battles">
        <div className="lt-card__head">
          <div>
            <h2 id="lt-pl-battles" className="lt-card__title">
              Trận đấu cùng mã
            </h2>
            <div className="lt-card__sub">Đối chiếu với chuẩn 5 phiên. Bấm để xem từng tác tử.</div>
          </div>
        </div>
        {model.battles.length === 0 ? (
          <div className="lt-empty">
            {model.battlesEmptyReason ??
              "Trận được tạo khi tối thiểu 2 tác tử cùng ra quyết định trên một mã trong cùng phiên."}
          </div>
        ) : (
          <>
          <table className="lt-wtable" data-testid="arena-battles-table">
            <caption className="lt-sr-only">Trận đấu cùng mã. Bấm mã để xem từng tác tử.</caption>
            <thead>
              <tr>
                <th scope="col">Mã</th>
                <th scope="col">Trạng thái</th>
                <th scope="col">Thắng</th>
                <th scope="col">Phiên</th>
                <th scope="col">Ghi chú</th>
                <th scope="col" className="lt-wtable__num">Chuẩn 5 phiên</th>
              </tr>
            </thead>
            <tbody>
              {model.battles.map((row) => (
                <tr key={row.id}>
                  <th scope="row">
                    <button
                      type="button"
                      className="lt-rowbtn"
                      onClick={() => setOpen({ kind: "battle", id: row.id })}
                      aria-label={`Chi tiết trận ${row.symbol} phiên ${row.session}`}
                    >
                      {row.symbol}
                    </button>
                  </th>
                  <td style={{ fontWeight: 600, color: row.statusColor }}>{row.status}</td>
                  <td>{row.winner ?? `${GAP} (${fmtNum(row.agentCount, 0)} tác tử)`}</td>
                  <td className="lt-pl-date">{row.session}</td>
                  <td className="lt-wtable__wrap">{row.insight || GAP}</td>
                  <td className="lt-wtable__num">
                    <Signed value={row.benchmarkPct} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="lt-list lt-watch-list">
            {model.battles.map((row) => (
              <li key={row.id} className="lt-item">
                <button type="button" onClick={() => setOpen({ kind: "battle", id: row.id })}>
                  <span className="lt-item__sym">{row.symbol}</span>
                  <span className="lt-item__main">
                    <span style={{ fontWeight: 600, color: row.statusColor }}>{row.status}</span>
                    {" · "}
                    {row.winner ? `thắng: ${row.winner}` : `${fmtNum(row.agentCount, 0)} tác tử`}
                    <div className="lt-item__note">
                      {row.session}
                      {row.insight ? ` · ${row.insight}` : ""}
                    </div>
                  </span>
                  <span className="lt-item__end">
                    <span className="lt-note">chuẩn </span>
                    <Signed value={row.benchmarkPct} />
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

        <div className="lt-side lt-col">
        <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-hof">
          <div className="lt-card__head">
            <h2 id="lt-pl-hof" className="lt-card__title">
              Bảng vàng
            </h2>
          </div>
          {model.hof.length === 0 ? (
            <div className="lt-empty">{model.hofEmptyReason ?? "Chưa có thành tích nào."}</div>
          ) : (
            <ul className="lt-list">
              {model.hof.map((h) => (
                <li key={h.id} className="lt-item lt-pl-static">
                  <span className="lt-item__sym">{h.symbol}</span>
                  <span className="lt-item__main">
                    {h.type}
                    <div className="lt-item__note">
                      {h.agent} · {h.session}
                    </div>
                  </span>
                  <span className="lt-item__end lt-num" style={{ fontWeight: 600 }}>
                    {h.value}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="lt-card" aria-labelledby="lt-pl-human">
          <div className="lt-card__head">
            <h2 id="lt-pl-human" className="lt-card__title">
              Người và tác tử
            </h2>
          </div>
          {model.humanLog.length === 0 ? (
            <div className="lt-note">{model.humanLogEmptyReason ?? "Chưa có quyết định nào."}</div>
          ) : (
            <ul className="lt-pl-log">
              {model.humanLog.map((h) => (
                <li key={h.id}>
                  <span className="lt-pl-class" style={{ color: h.tagColor }}>
                    {h.tag}
                  </span>
                  <span>{h.message}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        </div>
      </div>

      {/* ── Ngăn chi tiết ─────────────────────────────────────────────── */}
      <Drawer
        open={open?.kind === "agent"}
        title={open?.kind === "agent" ? open.row.name : ""}
        subtitle={open?.kind === "agent" ? `Hạng ${open.row.rank} · ${open.row.classLabel}` : undefined}
        onClose={close}
      >
        {open?.kind === "agent" ? (
          <>
            {open.row.navSparkline.length >= 2 ? (
              // Khung riêng: thân ngăn là cột flex nên một svg đặt trực tiếp sẽ bị
              // ép dẹt khi nội dung dài hơn ngăn; và 420 chỉ là hệ toạ độ của
              // hình, bề ngang thật do CSS co theo ngăn.
              <div className="lt-pl-navchart" data-testid="arena-agent-navchart">
                <Sparkline
                  values={open.row.navSparkline}
                  width={420}
                  height={120}
                  tone="var(--lt-accent)"
                  label={`NAV mô phỏng ${open.row.name}`}
                />
              </div>
            ) : null}
            <KeyValues
              rows={[
                { k: "Lãi/lỗ mô phỏng", v: <Signed value={open.row.pnlPct} /> },
                { k: "Số lệnh", v: fmtNum(open.row.tradeCount, 0) },
                { k: "Tỉ lệ thắng", v: fmtPct(open.row.winRatePct, 0) },
                { k: "Chỉ số kiểu Sharpe", v: fmtNum(open.row.sharpeLike, 2) },
                { k: "Sụt giảm tối đa", v: fmtPct(open.row.maxDrawdownPct, 1) },
              ]}
            />
            {(agentNotes[open.row.agentId] ?? []).length > 0 ? (
              <div className="lt-pl-notes" data-testid="arena-agent-notes">
                <div className="lt-pl-notes__title">Về phiên {notices?.sessionLabel}</div>
                <ul>
                  {(agentNotes[open.row.agentId] ?? []).map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {realized ? (
              <section className="lt-pl-split" data-testid="arena-agent-realized">
                <h3 className="lt-pl-split__title">
                  Lãi/lỗ đã thực hiện
                  {realized.asOfLabel ? <span className="lt-note"> · {realized.asOfLabel}</span> : null}
                </h3>
                <KeyValues
                  rows={[
                    {
                      k: "Tổng",
                      v: (
                        <span className="lt-num" style={{ fontWeight: 600, color: valueToneVar(realized.totalVnd, 0) }}>
                          {realized.totalLabel}
                        </span>
                      ),
                    },
                    {
                      k: "Từ các lệnh",
                      v: (
                        <span className="lt-num" style={{ color: valueToneVar(realized.fromTradesVnd, 0) }}>
                          {realized.fromTradesLabel}
                        </span>
                      ),
                    },
                    {
                      k: "Từ phần lẻ khi điều chỉnh giá",
                      v: (
                        <span className="lt-num" style={{ color: valueToneVar(realized.fromFractionVnd, 0) }}>
                          {realized.fromFractionLabel}
                        </span>
                      ),
                    },
                  ]}
                />
                <p className="lt-note">{FRACTION_EXPLAINER}</p>
              </section>
            ) : null}
            {adjustments.length > 0 ? (
              <section className="lt-pl-split" data-testid="arena-agent-adjustments">
                <h3 className="lt-pl-split__title">Điều chỉnh giá ở phiên {notices?.sessionLabel}</h3>
                <ul className="lt-pl-adjust">
                  {adjustments.map((a) => (
                    <li key={a.key}>
                      <span style={{ fontWeight: 600 }}>{a.symbol}</span>
                      <span className="lt-num">{a.quantityLabel}</span>
                      <span className="lt-note lt-num">
                        {a.cashLabel}
                        {a.realizedLabel ? `, ${a.realizedLabel}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="lt-note">{ADJUSTMENT_CAVEAT}</p>
              </section>
            ) : null}
            <div className="lt-actions">
              <Link
                href={`/paper-lab/agents/${encodeURIComponent(open.row.agentId)}`}
                className="lt-btn lt-btn--primary"
              >
                Hồ sơ tác tử
              </Link>
            </div>
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={open?.kind === "missing"}
        title="Quyết định không lưu được"
        subtitle={missing ? `Phiên ${notices?.sessionLabel} · ${missing.count} quyết định` : undefined}
        onClose={close}
      >
        {open?.kind === "missing" && missing ? (
          <>
            <p className="lt-note">{missing.body}</p>
            <p className="lt-note">
              Kết quả phiên này của các tác tử dưới đây không gồm những quyết định đó. Đây là mô tả, không
              phải chỉ dẫn giao dịch.
            </p>
            <KeyValues rows={missing.groups.map((g) => ({ k: g.agentName, v: g.symbols.join(", ") }))} />
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={open?.kind === "unadjusted"}
        title="Vị thế chưa điều chỉnh giá"
        subtitle={unadjusted ? `Phiên ${notices?.sessionLabel} · ${unadjusted.count} vị thế` : undefined}
        onClose={close}
      >
        {open?.kind === "unadjusted" && unadjusted ? (
          <>
            <p className="lt-note">{unadjusted.body}</p>
            <p className="lt-note">{unadjusted.consequence}</p>
            {unadjusted.rows.map((row) => (
              <div key={row.key} className="lt-pl-entry">
                <div className="lt-pl-entry__head">
                  <span style={{ fontWeight: 600 }}>{row.symbol}</span>
                  <span className="lt-note">{row.agentName}</span>
                </div>
                <KeyValues
                  rows={[
                    { k: "Vì sao chưa điều chỉnh", v: row.reasonLabel },
                    { k: "Hệ số (giá mới ÷ giá cũ)", v: <span className="lt-num">{row.factorLabel}</span> },
                    ...(row.valuationLabel ? [{ k: "Giá trị ở phiên này", v: row.valuationLabel }] : []),
                    ...(row.markLabel
                      ? [{ k: "Giá dùng để ước tính", v: <span className="lt-num">{row.markLabel}</span> }]
                      : []),
                  ]}
                />
              </div>
            ))}
          </>
        ) : null}
      </Drawer>

      <Drawer
        open={open?.kind === "battle"}
        title={battle ? `${battle.symbol} · ${battle.session}` : "Trận đấu"}
        subtitle={
          battle ? (
            <>
              {battle.status} · chuẩn 5 phiên <Signed value={battle.benchmarkPct} />
            </>
          ) : undefined
        }
        onClose={close}
      >
        {open?.kind === "battle" && !battle ? (
          <p className="lt-note">Không tìm thấy chi tiết trận này.</p>
        ) : null}
        {battle && battle.rows.length === 0 ? (
          <p className="lt-note">Trận được tạo nhưng chưa tác tử nào ghi quyết định cho mã này.</p>
        ) : null}
        {battle
          ? battle.rows.map((row, i) => (
              <div key={`${row.agent}-${i}`} className="lt-pl-entry">
                <div className="lt-pl-entry__head">
                  <span style={{ fontWeight: 600 }}>{row.agent}</span>
                  <span className="lt-pl-class" style={{ color: row.classColor }}>
                    {row.classLabel}
                  </span>
                  <span style={{ marginLeft: "auto", fontWeight: 600, color: row.verdictColor }}>
                    {row.verdict}
                  </span>
                </div>
                <div className="lt-note lt-num">
                  {row.action} · tin cậy {fmtNum(row.confidence, 2)} · 5 phiên{" "}
                  <Signed value={row.forwardReturn5dPct} />
                  {row.rMultiple != null ? ` · ${fmtNum(row.rMultiple, 2)}R` : ""}
                </div>
                <p className="lt-pl-entry__why">{row.reasoning || GAP}</p>
              </div>
            ))
          : null}
        {battle ? (
          <div className="lt-actions">
            <Link
              href={`/paper-lab/battles/${encodeURIComponent(battle.id)}`}
              className="lt-btn"
            >
              Trang trận đấu
            </Link>
          </div>
        ) : null}
      </Drawer>
    </div>
  );
}
