/**
 * Băng "dữ liệu thị trường đang trễ" dùng chung cho các màn đọc dữ liệu thị
 * trường (Hôm nay, Thiết lập, Chi tiết mã).
 *
 * CHƯA NỐI DỮ LIỆU: chưa trang nào dựng băng này. `SessionLagDto` bên dưới là
 * bản khai báo tạm, chép theo hợp đồng của BE (`MarketFreshnessDto.sessionLag`).
 * Khi phần BE được tích hợp, xoá kiểu cục bộ và import từ `src/lib/market`.
 */
export type SessionLagDto = {
  /** YYYY-MM-DD: phiên gần nhất đã quá hạn nhập. */
  expectedSession: string;
  benchmarkSession: string | null;
  equitySession: string | null;
  benchmarkLagSessions: number | null;
  equityLagSessions: number | null;
  lagSessions: number | null;
  /** 0 phiên · 1–2 phiên · từ 3 phiên · không có nến. */
  level: "ok" | "late" | "stalled" | "unknown";
  behind: "benchmark" | "equity" | "both" | null;
  /** Câu tiếng Việt hiển thị nguyên văn; `null` khi `ok`. */
  message: string | null;
};

/** Băng "Dữ liệu đang dừng ở phiên…" mà từng màn đang tự dựng. */
export type ScreenStale = { sessionLabel: string; consequence: string };

type Tone = "warn" | "error";

const HEADING: Record<Exclude<SessionLagDto["level"], "ok">, string> = {
  late: "Dữ liệu thị trường đang trễ",
  stalled: "Dữ liệu thị trường đã ngừng cập nhật",
  unknown: "Chưa xác định được độ trễ của dữ liệu thị trường",
};

/** Dùng khi BE báo trễ mà không kèm câu hiển thị — không tự suy ra số phiên. */
const FALLBACK = "Chưa có mô tả chi tiết cho tình trạng này.";

/** Mức băng cho một độ trễ; `null` nghĩa là không hiện gì. */
export function sessionLagTone(lag: SessionLagDto | null | undefined): Tone | null {
  if (!lag || lag.level === "ok") return null;
  return lag.level === "late" ? "warn" : "error";
}

/**
 * Quy tắc ưu tiên giữa băng dùng chung và băng "đang dừng ở phiên…" của màn.
 *
 * Hai băng nói cùng một ý (dữ liệu chưa tới phiên mới nhất), nên không bao giờ
 * hiện cả hai. Khi BE báo trễ, băng dùng chung thắng và mượn câu hệ quả của màn
 * (câu đó nói riêng cho màn này: con số nào bị ảnh hưởng). Khi BE báo `ok` hoặc
 * chưa có dữ liệu độ trễ, băng của màn hiện như cũ.
 */
export function resolveFreshnessBanner(
  lag: SessionLagDto | null | undefined,
  stale: ScreenStale | null
): { kind: "lag"; lag: SessionLagDto; consequence: string | null } | { kind: "screen"; stale: ScreenStale } | null {
  if (lag && sessionLagTone(lag)) return { kind: "lag", lag, consequence: stale?.consequence ?? null };
  return stale ? { kind: "screen", stale } : null;
}

export function SessionLagBanner({
  lag,
  consequence = null,
}: {
  lag: SessionLagDto | null | undefined;
  /** Câu hệ quả riêng của màn đang dựng băng; thêm sau câu của BE. */
  consequence?: string | null;
}) {
  const tone = sessionLagTone(lag);
  if (!lag || !tone || lag.level === "ok") return null;
  return (
    <div
      className={tone === "error" ? "lt-banner lt-banner--error" : "lt-banner"}
      role={tone === "error" ? "alert" : "status"}
      data-testid="session-lag-banner"
      data-level={lag.level}
    >
      <strong>{HEADING[lag.level]}</strong>
      {lag.message ?? FALLBACK}
      {consequence ? <span> {consequence}</span> : null}
    </div>
  );
}
