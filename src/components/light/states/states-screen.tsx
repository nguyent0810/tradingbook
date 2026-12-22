import Link from "next/link";
import { SessionLagBanner } from "@/components/light/shell/session-lag-banner";
import type { SessionLagDto } from "@/lib/market/session-lag";
import { TERMINAL_SCREENS } from "@/lib/terminal/nav";
import { verdictTokens } from "@/lib/terminal/verdict-tokens";

/**
 * Màn "Trạng thái & token bàn giao" (thay F8 terminal) — trang tham chiếu nội bộ
 * cho DEV/QA, **không phải màn sản phẩm** (bàn giao §4) và không có trong nav;
 * mở thẳng bằng đường dẫn /states.
 *
 * Cùng dữ liệu với F8 cũ, chỉ đổi lớp trình bày sang giao diện nhẹ: các mẫu
 * trạng thái (đang tải, lỗi, dữ liệu cũ, rỗng) dựng bằng đúng lớp `lt-` mà các
 * màn thật dùng, nên sửa hỏng primitive là thấy ngay ở đây.
 */

export const COLOR_TOKENS: { token: string; hex: string; note: string }[] = [
  { token: "--tm-bg-base", hex: "#0A0E11", note: "nền ứng dụng, cột chứa panel" },
  { token: "--tm-bg-panel", hex: "#0E1216", note: "thân panel, thân bảng" },
  { token: "--tm-bg-head", hex: "#141B21", note: "tiêu đề panel, thanh trạng thái" },
  { token: "--tm-bg-cell", hex: "#111720", note: "ô KPI, thead dính" },
  { token: "--tm-bg-sel", hex: "#16212A", note: "hàng đang chọn" },
  { token: "--tm-bg-btn", hex: "#1A222A", note: "nút phụ, input group" },
  { token: "--tm-line-panel", hex: "#1C242B", note: "viền panel và khe chia 1px" },
  { token: "--tm-line-row", hex: "#161D23", note: "viền dưới hàng bảng" },
  { token: "--tm-line-input", hex: "#29333C", note: "viền input, nút phụ" },
  { token: "--tm-text-hi", hex: "#F2F7FA", note: "mã cổ phiếu, số chính" },
  { token: "--tm-text-base", hex: "#DBE4EA", note: "nội dung, nhãn nút" },
  { token: "--tm-text-mute", hex: "#9DABB6", note: "diễn giải, ghi chú" },
  { token: "--tm-text-dim", hex: "#69757F", note: "nhãn 9–10px, thead" },
  { token: "--tm-accent", hex: "#FFA62B", note: "thương hiệu, PROBE, nhấn, focus" },
  { token: "--tm-up", hex: "#2BD47D", note: "tăng giá, ĐẠT, TRADE" },
  { token: "--tm-down", hex: "#FF4D5E", note: "giảm giá, FAIL, NO_TRADE" },
  { token: "--tm-ref", hex: "#F5D90A", note: "giá tham chiếu, cảnh báo nhẹ" },
  { token: "--tm-ceil", hex: "#B95CFF", note: "giá trần, nhóm chẩn đoán" },
  { token: "--tm-floor", hex: "#4CC2FF", note: "giá sàn, thông tin, liên kết" },
];

export const TYPE_TOKENS: { key: string; spec: string; note: string }[] = [
  { key: "display/num", spec: "Mono 600 · 19–28px", note: "mã phán quyết, giá chính màn chi tiết" },
  { key: "kpi/num", spec: "Mono 600 · 17–19px", note: "ô KPI, phễu bộ quét" },
  { key: "data/num", spec: "Mono 400–600 · 12px", note: "ô bảng — tabular-nums, căn phải" },
  { key: "data/small", spec: "Mono 400 · 10–11px", note: "log, blotter, phụ đề kỹ thuật" },
  { key: "ui/label", spec: "Sans 600–700 · 11–12px", note: "nhãn hàng, nút, tiêu đề mục" },
  { key: "ui/eyebrow", spec: "Sans 700 · 9–10px · +0,1em · UPPER", note: "tiêu đề panel, thead" },
  { key: "body", spec: "Sans 400 · 11–12px · 1,45", note: "diễn giải, ghi chú" },
];

export const METRICS: { key: string; value: string }[] = [
  { key: "Hàng bảng chính", value: "26–27px" },
  { key: "Hàng bảng phụ / danh sách", value: "23–24px" },
  { key: "Chiều cao thead", value: "21–22px" },
  { key: "Tiêu đề panel", value: "24px" },
  { key: "Thanh trên / dòng lệnh / trạng thái", value: "34 / 29 / 21px" },
  { key: "Băng giá / nav phím F", value: "25px / 29px" },
  { key: "Đệm ngang ô bảng", value: "6–8px" },
  { key: "Đệm thân panel", value: "9–13px" },
  { key: "Bo góc", value: "2px nút & ô · 3px panel & modal" },
  { key: "Bề rộng tối thiểu", value: "1000px (cài đặt) – 1160px (bảng điều khiển)" },
];

export const PROVENANCE: { value: "real" | "derived" | "static_copy" | "config" | "gap"; note: string }[] = [
  { value: "real", note: "Đọc thẳng từ cơ sở dữ liệu, không biến đổi." },
  { value: "derived", note: "Tính ra từ dữ liệu thật; công thức nằm trong view model." },
  { value: "static_copy", note: "Chữ cố định, không phụ thuộc dữ liệu." },
  { value: "config", note: "Người dùng đặt trong Cài đặt (F5)." },
  { value: "gap", note: "Không có dữ liệu — hiện `—`, không được dùng để tính phán quyết." },
];

const EMPTY_STATES: { icon: string; title: string; note: string; cta: string }[] = [
  {
    icon: "◴",
    title: "Bộ quét chưa chạy phiên hôm nay",
    note: "Lần quét gần nhất 24/08 · 09:15:02. Hệ thống tự quét lúc 09:15 phiên tới.",
    cta: "Xem đường ống",
  },
  {
    icon: "∅",
    title: "Không có ứng viên đạt Cổng 2",
    note: "612 mã qua thanh khoản, 0 mã đạt đủ tiêu chí. Xem 12 mã suýt đạt để biết vướng ở đâu.",
    cta: "Xem suýt đạt",
  },
  {
    icon: "▤",
    title: "Sổ lệnh còn trống",
    note: "Chưa có lệnh nào được ghi nhận. Ghi lệnh tay hoặc chốt kế hoạch từ bảng thiết lập.",
    cta: "+ Ghi lệnh tay",
  },
  {
    icon: "◇",
    title: "Chưa có trận đấu nào",
    note: "Cần tối thiểu 2 tác tử ra quyết định cùng một mã trong cùng phiên để tạo trận đấu.",
    cta: "Cấu hình tác tử",
  },
];

/** Cùng ánh xạ mức → viên thuốc với màn Thiết lập (PLAYBOOK §9b). */
const LEVEL_PILL: Record<string, string> = {
  TRADE: "lt-pill lt-pill--up",
  PROBE: "lt-pill lt-pill--warn",
  NO_TRADE: "lt-pill lt-pill--down",
};

/** Cột skeleton mẫu (px) — giữ đúng tỉ lệ cột của mẫu F8 cũ. */
/** Mẫu trình bày cho băng độ trễ dữ liệu — không đọc từ DB. */
const LAG_BASE: SessionLagDto = {
  expectedSession: "2026-12-21",
  benchmarkSession: "2026-12-21",
  equitySession: "2026-12-21",
  benchmarkLagSessions: 0,
  equityLagSessions: 0,
  lagSessions: 0,
  level: "ok",
  lagIsLowerBound: false,
  behind: null,
  missing: null,
  message: null,
  holidaysKnown: true,
};
const LAG_SAMPLES: SessionLagDto[] = [
  LAG_BASE,
  {
    ...LAG_BASE,
    benchmarkSession: "2026-12-18",
    equitySession: "2026-12-18",
    benchmarkLagSessions: 1,
    equityLagSessions: 1,
    lagSessions: 1,
    level: "late",
    behind: "both",
    message: "Dữ liệu mới tới phiên 18/12/2026, chậm 1 phiên so với phiên 21/12/2026.",
  },
  {
    ...LAG_BASE,
    benchmarkSession: "2026-12-15",
    equitySession: "2026-12-15",
    benchmarkLagSessions: 4,
    equityLagSessions: 4,
    lagSessions: 4,
    level: "stalled",
    behind: "both",
    message: "Dữ liệu dừng ở phiên 15/12/2026, đã chậm 4 phiên so với phiên 21/12/2026.",
  },
  {
    ...LAG_BASE,
    benchmarkSession: null,
    equitySession: null,
    benchmarkLagSessions: null,
    equityLagSessions: null,
    lagSessions: null,
    level: "unknown",
    missing: "both",
    message: "Chưa có nến nào để đối chiếu với phiên 21/12/2026.",
  },
];

const SKELETON_COLUMNS = [34, 160, 52, 40];
const SKELETON_ROWS = 5;

/** "ĐIỀU KHIỂN" → "Điều khiển": nhãn phím F trong nav.ts viết hoa cho terminal. */
export function sentenceCase(label: string): string {
  const lower = label.toLocaleLowerCase("vi");
  return lower.charAt(0).toLocaleUpperCase("vi") + lower.slice(1);
}

export function StatesScreen() {
  return (
    <div className="lt-page" data-testid="states-screen">
      <div>
        <div className="lt-head__kicker">Dùng cho DEV/QA · không phải màn chức năng · không có trong nav</div>
        <h1 className="lt-head__title">Trạng thái hệ thống &amp; token bàn giao</h1>
      </div>

      <div className="lt-banner" role="note">
        <strong>Đang hiển thị qua skin sáng</strong>
        Cột mã màu ghi giá trị gốc của giao diện terminal; ô mẫu bên cạnh tô theo token hiện hành, tức bảng
        màu sáng (light-skin.css).
      </div>

      <div className="lt-sts-pair">
        <section className="lt-card" aria-labelledby="lt-sts-loading">
          <h2 id="lt-sts-loading" className="lt-card__title">
            Đang tải · skeleton
          </h2>
          <div className="lt-sts-skel" aria-busy="true" aria-label="Ví dụ skeleton">
            {Array.from({ length: SKELETON_ROWS }, (_, r) => (
              <div key={r} className="lt-sts-skel__row">
                {SKELETON_COLUMNS.map((w, c) => (
                  <span key={c} className="lt-sts-skel__cell" style={{ flexBasis: w, flexGrow: w }} />
                ))}
              </div>
            ))}
          </div>
          <p className="lt-note" style={{ margin: 0 }}>
            Không dùng spinner. Khối xám đặt đúng vị trí và chiều cao của nội dung thật để bố cục không nhảy.
          </p>
        </section>

        <section className="lt-card" aria-labelledby="lt-sts-error">
          <h2 id="lt-sts-error" className="lt-card__title">
            Lỗi · kèm bằng chứng
          </h2>
          <div className="lt-banner lt-banner--error" role="alert">
            <strong>Một phần dữ liệu bảng điều khiển không nạp được</strong>
            Truy vấn Prisma thất bại. Các thẻ bên dưới có thể trống hoặc thiếu cột.
            <code>
              {"src/app/(light)/dashboard/page.tsx\nprepareSurfacedCandidatesHealthView() → connection refused"}
            </code>
          </div>
          <div className="lt-actions">
            <Link href="/dashboard" className="lt-btn">
              Tải lại
            </Link>
          </div>
        </section>
      </div>

      <section className="lt-card" aria-labelledby="lt-sts-stale">
        <h2 id="lt-sts-stale" className="lt-card__title">
          Dữ liệu cũ
        </h2>
        <div className="lt-note">
          Bốn mức của băng độ trễ dữ liệu dùng chung. Mức <code>ok</code> không dựng gì.
        </div>
        <div className="lt-col">
          {LAG_SAMPLES.map((sample) => (
            <div key={sample.level} data-testid={`lag-sample-${sample.level}`}>
              <div className="lt-note">
                <code>{sample.level}</code>
                {sample.level === "ok" ? " · không hiện băng" : null}
              </div>
              <SessionLagBanner
                lag={sample}
                consequence="Phán quyết và định cỡ vị thế bên dưới có thể chưa tính phiên gần nhất."
              />
            </div>
          ))}
        </div>
      </section>

      <section className="lt-card" aria-labelledby="lt-sts-empty">
        <h2 id="lt-sts-empty" className="lt-card__title">
          Trạng thái rỗng · 4 biến thể
        </h2>
        <div className="lt-sts-empties">
          {EMPTY_STATES.map((state) => (
            <div key={state.title} className="lt-sts-empty">
              <span className="lt-sts-empty__icon" aria-hidden="true">
                {state.icon}
              </span>
              <div className="lt-sts-empty__title">{state.title}</div>
              <div className="lt-note">{state.note}</div>
              <div className="lt-sts-empty__cta">{state.cta}</div>
            </div>
          ))}
        </div>
      </section>

      <div className="lt-sts-pair">
        <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-prov">
          <div className="lt-card__head">
            <h2 id="lt-sts-prov" className="lt-card__title">
              Nhãn nguồn dữ liệu (provenance)
            </h2>
          </div>
          <table className="lt-sts-table">
            <tbody>
              {PROVENANCE.map((row) => (
                <tr key={row.value}>
                  <td className="lt-sts-table__key">
                    <span className="lt-pill">{row.value}</span>
                  </td>
                  <td className="lt-sts-muted">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-verdict">
          <div className="lt-card__head">
            <h2 id="lt-sts-verdict" className="lt-card__title">
              Phán quyết · 3 mức
            </h2>
          </div>
          <table className="lt-sts-table">
            <thead>
              <tr>
                <th scope="col">Mức</th>
                <th scope="col">Mã</th>
                <th scope="col" className="lt-sts-num">
                  Khối lượng
                </th>
                <th scope="col">Ý nghĩa</th>
              </tr>
            </thead>
            <tbody>
              {(["NO_TRADE", "PROBE", "TRADE"] as const).map((level) => {
                const t = verdictTokens(level);
                return (
                  <tr key={level}>
                    <td className="lt-sts-muted" data-label="Mức">
                      {level}
                    </td>
                    <td data-label="Mã">
                      <span className={LEVEL_PILL[level] ?? "lt-pill"}>{t.code}</span>
                    </td>
                    <td className="lt-sts-num lt-num" data-label="Khối lượng" style={{ color: t.color }}>
                      {t.sizeLabel}
                    </td>
                    <td className="lt-sts-muted" data-label="Ý nghĩa">
                      {t.sizeReason}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      </div>

      <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-colors">
        <div className="lt-card__head">
          <h2 id="lt-sts-colors" className="lt-card__title">
            Token màu
          </h2>
        </div>
        <table className="lt-sts-table">
          <thead>
            <tr>
              <th scope="col">Token</th>
              <th scope="col">Hex</th>
              <th scope="col" className="lt-sts-table__swatch">
                Mẫu
              </th>
              <th scope="col">Dùng ở đâu</th>
            </tr>
          </thead>
          <tbody>
            {COLOR_TOKENS.map((row) => (
              <tr key={row.token}>
                <td className="lt-sts-strong" data-label="Token">
                  {row.token}
                </td>
                <td className="lt-sts-muted lt-num" data-label="Hex">
                  {row.hex}
                </td>
                <td className="lt-sts-table__swatch" data-label="Mẫu">
                  <span className="lt-sts-swatch" style={{ background: `var(${row.token})` }} />
                </td>
                <td className="lt-sts-muted" data-label="Dùng ở đâu">
                  {row.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="lt-sts-pair">
        <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-type">
          <div className="lt-card__head">
            <h2 id="lt-sts-type" className="lt-card__title">
              Token chữ
            </h2>
          </div>
          <table className="lt-sts-table">
            <tbody>
              {TYPE_TOKENS.map((row) => (
                <tr key={row.key}>
                  <td className="lt-sts-strong lt-sts-table__key">{row.key}</td>
                  <td className="lt-sts-muted lt-num">{row.spec}</td>
                  <td className="lt-sts-muted">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-metrics">
          <div className="lt-card__head">
            <h2 id="lt-sts-metrics" className="lt-card__title">
              Kích thước
            </h2>
          </div>
          <table className="lt-sts-table">
            <tbody>
              {METRICS.map((row) => (
                <tr key={row.key}>
                  <td className="lt-sts-muted">{row.key}</td>
                  <td className="lt-sts-num lt-num">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </div>

      <section className="lt-card lt-card--flush" aria-labelledby="lt-sts-screens">
        <div className="lt-card__head">
          <h2 id="lt-sts-screens" className="lt-card__title">
            Bản đồ màn → đường dẫn
          </h2>
        </div>
        <table className="lt-sts-table">
          <thead>
            <tr>
              <th scope="col">Phím</th>
              <th scope="col">Màn</th>
              <th scope="col">Đường dẫn</th>
              <th scope="col">Lệnh</th>
              <th scope="col">Trong nav</th>
            </tr>
          </thead>
          <tbody>
            {TERMINAL_SCREENS.map((screen) => (
              <tr key={screen.key}>
                <td className="lt-sts-strong" data-label="Phím">
                  {screen.key}
                </td>
                <td data-label="Màn">{sentenceCase(screen.label)}</td>
                <td className="lt-sts-muted" data-label="Đường dẫn">
                  {screen.href}
                </td>
                <td className="lt-sts-muted" data-label="Lệnh">
                  {screen.commands.join(" · ")}
                </td>
                <td className="lt-sts-muted" data-label="Trong nav">
                  {screen.inNav ? "Có" : "Không"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
