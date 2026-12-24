import { fmtNum, fmtSessionDate } from "@/lib/format/vn";

/**
 * Tình trạng của phiên Paper Lab mới nhất đã hoàn tất — những điều làm cho số
 * liệu của phiên phải được đọc khác đi.
 *
 * KIỂU TẠM. BE chưa có DTO này; hình dạng dưới đây là đề xuất của FE, khớp với
 * `PaperLabSessionSummary` (run-paper-lab-daily-job.ts). Khi BE gửi chữ ký thật
 * thì đổi kiểu này, phần dựng chữ bên dưới giữ nguyên.
 *
 * Mọi trường đều có thể vắng: tóm tắt của phiên cũ không có chúng. Vắng nghĩa
 * là "không biết", không phải 0.
 */
export type ArenaSessionHealthDto = {
  /** `YYYY-MM-DD`. */
  sessionDate: string;
  universeMode?: "scan" | "free" | null;
  /** Quyết định đã ra nhưng không lưu được; chỉ khác rỗng khi phiên bị đóng thiếu chúng. */
  decisionsNotWritten?: SessionAgentSymbol[] | null;
  /** Vị thế không đưa được về giá sau điều chỉnh; phiên không giao dịch chúng. */
  positionsNotAdjusted?: SessionUnadjustedPosition[] | null;
};

export type SessionAgentSymbol = {
  agentSlug: string;
  /** Tên hiển thị của tác tử; vắng thì dùng tên dự phòng, không in slug. */
  agentName?: string | null;
  symbol: string;
};

export type SessionUnadjustedPosition = SessionAgentSymbol & {
  positionId: string;
  /** Giá mới ÷ giá cũ. `null` khi không xác định được có điều chỉnh hay không. */
  factor: number | null;
  /** Mã lý do của BE; chỉ dùng để tra nhãn, không in ra. */
  why: string;
};

export type SessionNoticeGroup = { agentKey: string; agentName: string; symbols: string[] };

export type SessionUnadjustedRow = {
  key: string;
  agentName: string;
  symbol: string;
  factorLabel: string;
  reasonLabel: string;
};

export type ArenaSessionNotices = {
  sessionLabel: string;
  /** Phiên bị đóng mà thiếu quyết định. */
  missingDecisions: {
    count: number;
    title: string;
    body: string;
    groups: SessionNoticeGroup[];
  } | null;
  /** Vị thế đứng ngoài phiên vì chưa điều chỉnh giá. */
  unadjusted: {
    count: number;
    title: string;
    body: string;
    consequence: string;
    rows: SessionUnadjustedRow[];
  } | null;
  /** Theo slug tác tử: các câu chú thích cho dòng của tác tử trên bảng xếp hạng. */
  agentNotes: Record<string, string[]>;
};

export const UNNAMED_AGENT_LABEL = "Tác tử chưa đặt tên";
export const UNADJUSTED_REASON_FALLBACK = "Chưa điều chỉnh được";
export const FACTOR_UNKNOWN_LABEL = "Chưa xác định";

const UNADJUSTED_REASON_LABELS: Record<string, string> = {
  factor_out_of_range: "Hệ số điều chỉnh ngoài khoảng 0,05–20",
  less_than_one_share: "Sau điều chỉnh còn chưa đủ một cổ phiếu",
  position_kept_changing: "Vị thế thay đổi trong lúc ghi",
  adjustment_unknown: "Chưa xác định được mã có điều chỉnh giá hay không",
};

/** Số lần chạy không lưu được quyết định trước khi phiên bị đóng thiếu chúng. */
export const DECISION_WRITE_ATTEMPTS = 3;

export const UNADJUSTED_CONSEQUENCE =
  "Giá vào, cắt lỗ và chốt lời của các vị thế này còn ở giá cũ. Phiên này không kiểm cắt lỗ, " +
  "chốt lời và không thực hiện quyết định nào trên các mã đó. Phiên sau thử lại.";

export function unadjustedReasonLabel(why: string): string {
  return UNADJUSTED_REASON_LABELS[why] ?? UNADJUSTED_REASON_FALLBACK;
}

function agentName(row: SessionAgentSymbol): string {
  const name = row.agentName?.trim();
  return name ? name : UNNAMED_AGENT_LABEL;
}

function factorLabel(factor: number | null): string {
  return factor == null || !Number.isFinite(factor) ? FACTOR_UNKNOWN_LABEL : fmtNum(factor, 4);
}

function sessionLabel(sessionDate: string): string {
  const parsed = new Date(`${sessionDate}T00:00:00+07:00`);
  return Number.isNaN(parsed.getTime()) ? "gần nhất" : fmtSessionDate(parsed);
}

function pushNote(notes: Record<string, string[]>, slug: string, note: string): void {
  (notes[slug] ??= []).push(note);
}

/**
 * Dựng chữ hiển thị từ tình trạng phiên. Trả `null` khi phiên không có gì phải
 * báo — màn hình khi đó không vẽ thêm gì.
 */
export function buildArenaSessionNotices(dto: ArenaSessionHealthDto | null | undefined): ArenaSessionNotices | null {
  if (!dto) return null;
  const notWritten = dto.decisionsNotWritten ?? [];
  const notAdjusted = dto.positionsNotAdjusted ?? [];
  if (notWritten.length === 0 && notAdjusted.length === 0) return null;

  const label = sessionLabel(dto.sessionDate);
  const agentNotes: Record<string, string[]> = {};

  const groupsBySlug = new Map<string, SessionNoticeGroup>();
  for (const row of notWritten) {
    const group = groupsBySlug.get(row.agentSlug) ?? { agentKey: row.agentSlug, agentName: agentName(row), symbols: [] };
    if (!group.symbols.includes(row.symbol)) group.symbols.push(row.symbol);
    groupsBySlug.set(row.agentSlug, group);
  }
  const groups = [...groupsBySlug.values()];
  for (const group of groups) {
    pushNote(agentNotes, group.agentKey, `Kết quả phiên ${label} không gồm quyết định trên ${group.symbols.join(", ")}.`);
  }
  const missingCount = groups.reduce((n, g) => n + g.symbols.length, 0);

  const symbolsByAgent = new Map<string, string[]>();
  for (const row of notAdjusted) {
    const list = symbolsByAgent.get(row.agentSlug) ?? [];
    if (!list.includes(row.symbol)) list.push(row.symbol);
    symbolsByAgent.set(row.agentSlug, list);
  }
  for (const [slug, symbols] of symbolsByAgent) {
    pushNote(agentNotes, slug, `Phiên ${label} có vị thế chưa điều chỉnh giá: ${symbols.join(", ")}.`);
  }

  return {
    sessionLabel: label,
    missingDecisions:
      missingCount === 0
        ? null
        : {
            count: missingCount,
            title: `Phiên ${label} thiếu ${fmtNum(missingCount, 0)} quyết định`,
            body:
              `Hệ thống không lưu được các quyết định này sau ${DECISION_WRITE_ATTEMPTS} lần chạy, ` +
              "nên phiên được đóng mà không có chúng.",
            groups,
          },
    unadjusted:
      notAdjusted.length === 0
        ? null
        : {
            count: notAdjusted.length,
            title: `${fmtNum(notAdjusted.length, 0)} vị thế đứng ngoài phiên ${label}`,
            body: "Các vị thế này chưa đưa được về giá sau điều chỉnh (chia tách, cổ tức, quyền mua).",
            consequence: UNADJUSTED_CONSEQUENCE,
            rows: notAdjusted.map((row) => ({
              key: row.positionId,
              agentName: agentName(row),
              symbol: row.symbol,
              factorLabel: factorLabel(row.factor),
              reasonLabel: unadjustedReasonLabel(row.why),
            })),
          },
    agentNotes,
  };
}
