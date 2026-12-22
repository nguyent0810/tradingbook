import Link from "next/link";
import { KeyValues } from "@/components/light/drawer";
import { GAP, fmtNum, fmtPct } from "@/lib/format/vn";
import "@/styles/light-paper-lab.css";

/**
 * Các trang con của Đấu trường (hồ sơ tác tử, trận đấu, vận hành, phiên).
 * Chỉ là lớp trình bày: trang nạp dữ liệu rồi truyền vào dưới dạng props thuần,
 * nên kiểm thử được mà không cần cơ sở dữ liệu.
 */

function SubPage({
  kicker,
  title,
  sub,
  testId,
  children,
}: {
  kicker: string;
  title: string;
  sub?: string | null;
  testId?: string;
  children: React.ReactNode;
}) {
  return (
    // `paper-lab-command-shell` giữ lại cho các bài e2e đang dò khung trang con.
    <div className="lt-page" data-testid="paper-lab-command-shell">
      <div>
        <Link href="/paper-lab" className="lt-pl-back">
          ← Đấu trường mô phỏng
        </Link>
        <div className="lt-head__kicker">{kicker}</div>
        <h1 className="lt-head__title" data-testid={testId}>
          {title}
        </h1>
        {sub ? <p className="lt-pl-sub">{sub}</p> : null}
      </div>
      {children}
    </div>
  );
}

const pct0 = (ratio: number | null | undefined) =>
  ratio == null ? GAP : fmtPct(ratio * 100, 0);

/* ── Hồ sơ tác tử ───────────────────────────────────────────────────────── */

export type AgentProfileViewProps = {
  name: string;
  style: string;
  slug: string;
  dna: {
    avgConfidence: number;
    tradeFrequency: number;
    specializationScore: number;
    loves: string[];
    avoids: string[];
  } | null;
  calibration: { brierScore: number; overconfidence: number } | null;
  evolution: { score: number; trend: string } | null;
};

export function AgentProfileView({ name, style, slug, dna, calibration, evolution }: AgentProfileViewProps) {
  return (
    <SubPage kicker="Hồ sơ tác tử" title={name} sub={`${style} · ${slug}`}>
      <div className="lt-pl-two">
        <section className="lt-card" aria-labelledby="lt-pl-dna">
          <h2 id="lt-pl-dna" className="lt-card__title">
            Thói quen ra quyết định
          </h2>
          {dna ? (
            <KeyValues
              rows={[
                { k: "Độ tin cậy trung bình", v: pct0(dna.avgConfidence) },
                { k: "Tần suất giao dịch", v: `${fmtNum(dna.tradeFrequency, 2)} lệnh/ngày` },
                { k: "Mức chuyên biệt", v: pct0(dna.specializationScore) },
                { k: "Ưa thích", v: dna.loves.join(", ") || GAP },
                { k: "Tránh", v: dna.avoids.join(", ") || GAP },
              ]}
            />
          ) : (
            <p className="lt-note">Chưa đủ quyết định để tính thói quen của tác tử này.</p>
          )}
        </section>
        <section className="lt-card" aria-labelledby="lt-pl-cal">
          <h2 id="lt-pl-cal" className="lt-card__title">
            Hiệu chỉnh và tiến hoá
          </h2>
          <KeyValues
            rows={[
              { k: "Điểm Brier", v: calibration ? fmtNum(calibration.brierScore, 3) : GAP },
              {
                k: "Tự tin thái quá",
                v: calibration ? fmtPct(calibration.overconfidence * 100, 1) : GAP,
              },
              { k: "Điểm tiến hoá", v: evolution ? fmtNum(evolution.score, 3) : GAP },
              { k: "Xu hướng", v: evolution?.trend || GAP },
            ]}
          />
          <p className="lt-note">Điểm Brier càng thấp thì độ tin cậy tự báo càng sát kết quả.</p>
        </section>
      </div>
    </SubPage>
  );
}

/* ── Trận đấu ───────────────────────────────────────────────────────────── */

export type BattleDecisionRow = {
  id: string;
  agent: string;
  action: string;
  confidence: number;
  /** WIN | LOSS | PENDING | OPEN | N/A — từ `battleOutcomeToDisplay`. */
  result: string;
  explanation: string;
};

const RESULT_UI: Record<string, { text: string; tone: "up" | "down" | "warn" | null }> = {
  WIN: { text: "Đúng", tone: "up" },
  LOSS: { text: "Sai", tone: "down" },
  PENDING: { text: "Chờ kết quả", tone: "warn" },
  OPEN: { text: "Đang mở", tone: "warn" },
  "N/A": { text: "Không tính", tone: null },
};

export function BattleDetailView({
  symbol,
  sessionLabel,
  rows,
}: {
  symbol: string;
  sessionLabel: string;
  rows: BattleDecisionRow[];
}) {
  return (
    <SubPage
      kicker="Trận đấu cùng mã"
      title={`${symbol} · ${sessionLabel}`}
      testId="battle-replay-detail"
    >
      <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-bd">
        <div className="lt-card__head">
          <div>
            <h2 id="lt-pl-bd" className="lt-card__title">
              Quyết định của từng tác tử
            </h2>
            <div className="lt-card__sub">{fmtNum(rows.length, 0)} tác tử cùng ra quyết định trên mã này.</div>
          </div>
        </div>
        {rows.length === 0 ? (
          <div className="lt-empty">Trận được tạo nhưng chưa tác tử nào ghi quyết định cho mã này.</div>
        ) : (
          <div className="lt-pl-scroll">
            <table className="lt-wtable lt-pl-table">
              <thead>
                <tr>
                  <th scope="col">Tác tử</th>
                  <th scope="col">Hành động</th>
                  <th scope="col" className="lt-wtable__num">Độ tin cậy</th>
                  <th scope="col">Kết quả</th>
                  <th scope="col">Lý do</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const ui = RESULT_UI[r.result] ?? { text: r.result, tone: null };
                  return (
                    <tr key={r.id}>
                      <th scope="row">{r.agent}</th>
                      <td>{r.action}</td>
                      <td className="lt-wtable__num">{pct0(r.confidence)}</td>
                      <td>
                        <span className={`lt-pill${ui.tone ? ` lt-pill--${ui.tone}` : ""}`}>{ui.text}</span>
                      </td>
                      <td className="lt-wtable__wrap lt-pl-why">{r.explanation || GAP}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </SubPage>
  );
}

/* ── Vận hành ───────────────────────────────────────────────────────────── */

export type OpsViewProps = {
  eventsLast24h: number;
  lastPaperLabRun: string | null;
  lastAnalyticsRun: string | null;
  jobs: { jobName: string; count: number; errors: number; avgLatencyMs: number }[];
};

export function OpsView({ eventsLast24h, lastPaperLabRun, lastAnalyticsRun, jobs }: OpsViewProps) {
  return (
    <SubPage kicker="Vận hành" title="Giám sát các job của Đấu trường">
      <section className="lt-kpis lt-pl-kpis" aria-label="Tổng quan vận hành">
        <div className="lt-kpi">
          <span className="lt-kpi__k">Sự kiện trong 24 giờ</span>
          <span className="lt-kpi__v">{fmtNum(eventsLast24h, 0)}</span>
        </div>
        <div className="lt-kpi">
          <span className="lt-kpi__k">Lần chạy mô phỏng gần nhất</span>
          <span className="lt-kpi__v lt-pl-kpi-sm">{lastPaperLabRun ?? GAP}</span>
        </div>
        <div className="lt-kpi">
          <span className="lt-kpi__k">Lần chạy phân tích gần nhất</span>
          <span className="lt-kpi__v lt-pl-kpi-sm">{lastAnalyticsRun ?? GAP}</span>
        </div>
      </section>

      <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-jobs">
        <div className="lt-card__head">
          <div>
            <h2 id="lt-pl-jobs" className="lt-card__title">
              Đo lường theo job
            </h2>
            <div className="lt-card__sub">Tính trên các sự kiện 24 giờ gần nhất.</div>
          </div>
        </div>
        {jobs.length === 0 ? (
          <div className="lt-empty">Chưa có job nào ghi sự kiện trong 24 giờ qua.</div>
        ) : (
          <div className="lt-pl-scroll">
            <table className="lt-wtable lt-pl-table" data-testid="ops-jobs-table">
              <thead>
                <tr>
                  <th scope="col">Job</th>
                  <th scope="col" className="lt-wtable__num">Sự kiện</th>
                  <th scope="col" className="lt-wtable__num">Lỗi</th>
                  <th scope="col" className="lt-wtable__num">Độ trễ trung bình</th>
                </tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.jobName}>
                    <th scope="row">{j.jobName}</th>
                    <td className="lt-wtable__num">{fmtNum(j.count, 0)}</td>
                    <td
                      className="lt-wtable__num"
                      style={j.errors > 0 ? { color: "var(--lt-down)", fontWeight: 600 } : undefined}
                    >
                      {fmtNum(j.errors, 0)}
                    </td>
                    <td className="lt-wtable__num">{fmtNum(j.avgLatencyMs, 0)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </SubPage>
  );
}

/* ── Phiên ──────────────────────────────────────────────────────────────── */

export type TimelineViewProps = {
  sessionLabel: string;
  regime: string | null;
  decisions: { agent: string; symbol: string; action: string; confidence: number }[];
  /** Tổng số quyết định của phiên; `decisions` có thể đã bị cắt bớt. */
  decisionTotal: number;
  rankings: { agent: string; rank: number; score: number }[];
};

export function TimelineView({ sessionLabel, regime, decisions, decisionTotal, rankings }: TimelineViewProps) {
  return (
    <SubPage kicker="Diễn biến phiên" title={`Phiên ${sessionLabel}`} sub={regime ? `Bối cảnh thị trường: ${regime}` : null}>
      <div className="lt-pl-two lt-pl-two--wide-left">
        <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-tl-dec">
          <div className="lt-card__head">
            <div>
              <h2 id="lt-pl-tl-dec" className="lt-card__title">
                Quyết định
              </h2>
              <div className="lt-card__sub">
                {decisions.length < decisionTotal
                  ? `Hiện ${fmtNum(decisions.length, 0)} trên ${fmtNum(decisionTotal, 0)} quyết định.`
                  : `${fmtNum(decisionTotal, 0)} quyết định.`}
              </div>
            </div>
          </div>
          {decisions.length === 0 ? (
            <div className="lt-empty">Phiên này không có quyết định nào được ghi.</div>
          ) : (
            <div className="lt-pl-scroll">
              <table className="lt-wtable lt-pl-table">
                <thead>
                  <tr>
                    <th scope="col">Tác tử</th>
                    <th scope="col">Mã</th>
                    <th scope="col">Hành động</th>
                    <th scope="col" className="lt-wtable__num">Độ tin cậy</th>
                  </tr>
                </thead>
                <tbody>
                  {decisions.map((d, i) => (
                    <tr key={i}>
                      <td>{d.agent}</td>
                      <th scope="row">{d.symbol}</th>
                      <td>{d.action}</td>
                      <td className="lt-wtable__num">{pct0(d.confidence)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="lt-card lt-card--flush" aria-labelledby="lt-pl-tl-rank">
          <div className="lt-card__head">
            <h2 id="lt-pl-tl-rank" className="lt-card__title">
              Xếp hạng cuối phiên
            </h2>
          </div>
          {rankings.length === 0 ? (
            <div className="lt-empty">Phiên này chưa có xếp hạng.</div>
          ) : (
            <div className="lt-pl-scroll">
              <table className="lt-wtable lt-pl-table">
                <thead>
                  <tr>
                    <th scope="col" className="lt-wtable__num">#</th>
                    <th scope="col">Tác tử</th>
                    <th scope="col" className="lt-wtable__num">Điểm</th>
                  </tr>
                </thead>
                <tbody>
                  {rankings.map((r) => (
                    <tr key={r.agent}>
                      <td className="lt-wtable__num">{r.rank}</td>
                      <th scope="row">{r.agent}</th>
                      <td className="lt-wtable__num">{fmtNum(r.score, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </SubPage>
  );
}
