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

export type ArenaScreenProps = {
  model: F3ViewModel;
  loadError: string | null;
  /** Số đo bảng xếp hạng thuộc một phiên cũ hơn phiên thị trường gần nhất. */
  stale: { sessionLabel: string; consequence: string } | null;
};

type Open = { kind: "agent"; row: F3AgentRow } | { kind: "battle"; id: string } | null;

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
export function ArenaScreen({ model, loadError, stale }: ArenaScreenProps) {
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  const battle: F3BattleDetail | null =
    open?.kind === "battle" ? (model.battleDetails[open.id] ?? null) : null;
  const { disclaimer } = model;

  return (
    <div className="lt-page" data-testid="f3-arena">
      <div>
        <div className="lt-head__kicker">Đấu trường mô phỏng</div>
        <h1 className="lt-head__title">Các tác tử cạnh tranh trên cùng dữ liệu thị trường</h1>
      </div>

      <div className="lt-pl-sim" role="note">
        <span className="lt-pill lt-pill--warn">Mô phỏng</span>
        <span>Không dùng vốn thật — mọi danh mục, lệnh và kết quả ở đây đều là giả lập.</span>
        <span className="lt-pl-sim__meta lt-num">
          {fmtNum(disclaimer.agentCount, 0)} tác tử · {fmtNum(disclaimer.battleCount, 0)} trận ·{" "}
          {fmtNum(disclaimer.decisionCount, 0)} quyết định
        </span>
      </div>

      {stale ? (
        <div className="lt-banner" role="status">
          <strong>Số đo đang ở phiên {stale.sessionLabel}</strong>
          {stale.consequence}
        </div>
      ) : null}
      {loadError ? (
        <div className="lt-banner lt-banner--error" role="alert">
          <strong>Một phần dữ liệu đấu trường không nạp được</strong>
          Các thẻ bên dưới có thể trống hoặc thiếu.
          <code>{loadError}</code>
        </div>
      ) : null}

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
          <ul className="lt-list">
            {model.agents.map((row) => (
              <li key={row.agentId} className="lt-item">
                <button
                  type="button"
                  className="lt-pl-agent"
                  onClick={() => setOpen({ kind: "agent", row })}
                >
                  <span className="lt-pl-rank lt-num">{row.rank}</span>
                  <span className="lt-item__main">
                    <span style={{ fontWeight: 600, color: "var(--lt-ink)" }}>{row.name}</span>{" "}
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
                      <Sparkline
                        values={row.navSparkline}
                        width={72}
                        height={22}
                        tone="var(--lt-accent)"
                        label={`NAV ${row.name}`}
                      />
                    ) : null}
                    <Signed value={row.pnlPct} />
                  </span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>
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
          <ul className="lt-list">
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
        )}
      </section>

      <div className="lt-row">
        <section className="lt-card lt-card--flush lt-grow" aria-labelledby="lt-pl-hof">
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

        <section className="lt-card lt-side" aria-labelledby="lt-pl-human">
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
              <Sparkline
                values={open.row.navSparkline}
                width={420}
                height={120}
                tone="var(--lt-accent)"
                label={`NAV mô phỏng ${open.row.name}`}
              />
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
