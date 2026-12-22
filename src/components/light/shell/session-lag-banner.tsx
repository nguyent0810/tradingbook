import type { SessionLagDto } from "@/lib/market/session-lag";

/**
 * Băng "dữ liệu thị trường đang trễ" dùng chung cho các màn đọc dữ liệu thị
 * trường: Hôm nay, Thiết lập, Chi tiết mã, Sổ lệnh. Đọc `MarketFreshnessDto.sessionLag`.
 *
 * Câu hiển thị là `message` của BE, nguyên văn. Lớp giao diện chỉ chọn mức băng
 * và tiêu đề; không tự suy ra số phiên.
 */

/** Băng "Dữ liệu đang dừng ở phiên…" mà từng màn tự suy từ lần quét của mình. */
export type ScreenStale = { sessionLabel: string; consequence: string };

type Tone = "warn" | "error";

/** Dùng khi BE báo trễ mà không kèm câu hiển thị — không tự suy ra số phiên. */
const FALLBACK = "Chưa có mô tả chi tiết cho tình trạng này.";

/** Mức băng cho một độ trễ; `null` nghĩa là không hiện gì. */
export function sessionLagTone(lag: SessionLagDto | null | undefined): Tone | null {
  if (!lag || lag.level === "ok") return null;
  return lag.level === "late" ? "warn" : "error";
}

/**
 * Băng dùng chung đang bật VÀ nguyên nhân có phần của nến cổ phiếu (chậm hoặc
 * không có). Khi đó một băng khác nói "giá của mã X cũ" là nói lại cùng nguyên
 * nhân: nó chỉ nên giữ phần thông tin riêng, không lặp câu hệ quả.
 */
export function lagCoversEquity(lag: SessionLagDto | null | undefined): boolean {
  if (!lag || !sessionLagTone(lag)) return false;
  const equity = (side: SessionLagDto["behind"]) => side === "equity" || side === "both";
  return equity(lag.behind) || equity(lag.missing);
}

/**
 * Tiêu đề theo mức. `stalled` gồm cả ca một chuỗi KHÔNG có nến nào (`missing`):
 * khi đó nói "thiếu", không nói "đã ngừng" — chuỗi ấy có thể chưa từng được nhập.
 */
export function sessionLagHeading(lag: SessionLagDto): string | null {
  switch (lag.level) {
    case "ok":
      return null;
    case "late":
      return "Dữ liệu thị trường đang trễ";
    case "stalled":
      return lag.missing ? "Thiếu dữ liệu thị trường" : "Dữ liệu thị trường đã ngừng cập nhật";
    case "unknown":
      return "Chưa xác định được độ trễ của dữ liệu thị trường";
  }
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
  if (!lag || !tone) return null;
  return (
    <div
      className={tone === "error" ? "lt-banner lt-banner--error" : "lt-banner"}
      role={tone === "error" ? "alert" : "status"}
      data-testid="session-lag-banner"
      data-level={lag.level}
    >
      <strong>{sessionLagHeading(lag)}</strong>
      {lag.message ?? FALLBACK}
      {consequence ? <span> {consequence}</span> : null}
    </div>
  );
}

/**
 * Chỗ duy nhất một màn dựng băng độ tươi: áp `resolveFreshnessBanner` rồi vẽ
 * đúng MỘT băng (hoặc không băng nào).
 *
 * @param fallbackConsequence Câu hệ quả của màn khi băng dùng chung thắng mà màn
 *   không có `stale` riêng để mượn câu.
 */
export function FreshnessBanner({
  lag,
  stale,
  fallbackConsequence = null,
}: {
  lag: SessionLagDto | null | undefined;
  stale: ScreenStale | null;
  fallbackConsequence?: string | null;
}) {
  const pick = resolveFreshnessBanner(lag, stale);
  if (!pick) return null;
  if (pick.kind === "lag") {
    return <SessionLagBanner lag={pick.lag} consequence={pick.consequence ?? fallbackConsequence} />;
  }
  return (
    <div className="lt-banner" role="status" data-testid="screen-stale-banner">
      <strong>Dữ liệu đang dừng ở phiên {pick.stale.sessionLabel}</strong>
      {pick.stale.consequence}
    </div>
  );
}
