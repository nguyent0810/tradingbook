import { fmtNum, fmtSessionDate, fmtShares, fmtVnd, fmtVndSigned } from "@/lib/format/vn";

/**
 * Đầu vào: `PaperLabSessionStatus` của BE
 * (`loadPaperLabSessionStatus`, src/lib/paper-lab/queries/load-session-status.ts,
 * nhánh be/arena-session-status — CHƯA trên main).
 *
 * Các kiểu dưới đây chép đúng chữ ký đó, chỉ những trường màn hình dùng, để
 * nhánh này biên dịch được trước khi tệp của BE lên main. Giá trị BE trả về gán
 * thẳng vào được (cùng cấu trúc). Khi tệp của BE có trên main: thay bằng import.
 *
 * NULL KHÁC 0. `null` = tóm tắt của phiên không có trường đó (phiên chạy bằng mã
 * cũ, hoặc phiên theo bộ quét với hai trường điều chỉnh giá): không có dữ liệu,
 * màn hình không vẽ gì. `[]`/`0` = có trường và nó nói "không có".
 */
export type ArenaSessionStatusInput = {
  latest: ArenaLatestSession | null;
  agents?: AgentRealizedSplit[] | null;
};

export type ArenaLatestSession = {
  /** `YYYY-MM-DD`. */
  sessionDate: string;
  universeMode?: "scan" | "free" | null;
  /** Quyết định đã ra nhưng không lưu được; chỉ khác rỗng khi phiên bị đóng thiếu chúng. */
  decisionsNotWritten: SessionAgentSymbol[] | null;
  decisionWriteFailures?: number | null;
  gaveUp?: boolean | null;
  /** Vị thế không đưa được về giá sau điều chỉnh; phiên không giao dịch chúng. */
  positionsNotAdjusted: SessionUnadjustedPosition[] | null;
  /** Vị thế đã được quy đổi về giá mới trước khi phiên giao dịch. */
  corporateActionsApplied?: SessionCorporateAction[] | null;
};

export type SessionAgentSymbol = {
  agentSlug: string;
  /** Tên hiển thị; BE trả chính slug khi không còn tác tử đó. */
  agentName: string;
  symbol: string;
};

export type SessionUnadjustedPosition = SessionAgentSymbol & {
  positionId: string;
  /** Giá mới ÷ giá cũ. `null` khi không xác định được có điều chỉnh hay không. */
  factor: number | null;
  /** Mã lý do của BE; chỉ dùng để tra nhãn, không in ra. */
  why: string;
  /**
   * Cách vị thế được định giá trong NAV của phiên: một ƯỚC TÍNH, không phải giá
   * đóng cửa. `null`/vắng: tóm tắt có từ trước khi có ước tính — không có dữ liệu.
   */
  valuation?: "pre_adjustment_basis" | "carried_forward" | null;
  /** Giá dùng để ước tính, nghìn đồng, theo giá cũ của vị thế. `null` cùng `valuation`. */
  markKvnd?: number | null;
};

export type SessionCorporateAction = SessionAgentSymbol & {
  positionId: string;
  factor: number;
  quantityBefore: number;
  quantityAfter: number;
  /** Tiền trả cho phần lẻ cổ phiếu. */
  cashVnd: number;
  /** Phần của `cashVnd` ghi thẳng vào lãi/lỗ đã thực hiện. `null` ở tóm tắt cũ. */
  fractionRealizedVnd: number | null;
};

export type AgentRealizedSplit = {
  agentSlug: string;
  agentName: string;
  /** Tiền thực hiện không qua lệnh nào. ĐÃ nằm trong `realizedPnlVnd`: không cộng thêm. */
  fractionRealizedVnd: number;
  realizedPnlVnd: number | null;
  realizedFromTradesVnd: number | null;
  /** `YYYY-MM-DD` của dòng hiệu suất mà hai số trên lấy từ đó. */
  performanceSession: string | null;
};

export type SessionNoticeGroup = { agentKey: string; agentName: string; symbols: string[] };

export type SessionUnadjustedRow = {
  key: string;
  agentName: string;
  symbol: string;
  factorLabel: string;
  reasonLabel: string;
  /** Cách định giá ước tính ở phiên; `null` khi BE không cho biết. */
  valuationLabel: string | null;
  /** Giá dùng để ước tính; `null` khi không có. */
  markLabel: string | null;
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
  /**
   * Theo slug tác tử: lãi/lỗ đã thực hiện tách thành "từ các lệnh" và "từ phần
   * lẻ khi điều chỉnh giá". Chỉ có khi phần lẻ khác 0 — nếu không, tổng các lệnh
   * đã bằng tổng và không cần giải thích gì.
   */
  agentRealized: Record<string, AgentRealizedView>;
  /** Theo slug tác tử: các vị thế đã được quy đổi về giá mới ở phiên này. */
  agentAdjustments: Record<string, AgentAdjustmentView[]>;
};

export type AgentRealizedView = {
  totalLabel: string;
  fromTradesLabel: string;
  fromFractionLabel: string;
  /** Dấu của từng số, để màn hình tô màu; không phải chữ hiển thị. */
  totalVnd: number;
  fromTradesVnd: number;
  fromFractionVnd: number;
  /** "tính đến phiên dd/mm/yyyy"; rỗng khi BE không cho biết phiên. */
  asOfLabel: string;
};

export type AgentAdjustmentView = {
  key: string;
  symbol: string;
  /** "2.400 → 3.000 cổ phiếu" */
  quantityLabel: string;
  /** "Nhận 12.500 ₫ cho phần lẻ" hoặc "Không có phần lẻ". */
  cashLabel: string;
  /** "trong đó ghi nhận lãi/lỗ +3.200 ₫"; `null` khi không có hoặc không biết. */
  realizedLabel: string | null;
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

const VALUATION_LABELS: Record<string, string> = {
  pre_adjustment_basis: "Ước tính: giá đóng cửa quy về giá cũ của vị thế",
  carried_forward: "Ước tính: giữ nguyên giá của phiên trước",
};

/** `null` khi không có dữ liệu; một giá trị BE thêm sau này vẫn được gọi là ước tính. */
export function valuationLabel(valuation: string | null | undefined): string | null {
  if (valuation == null) return null;
  return VALUATION_LABELS[valuation] ?? "Ước tính";
}

export function unadjustedReasonLabel(why: string): string {
  return UNADJUSTED_REASON_LABELS[why] ?? UNADJUSTED_REASON_FALLBACK;
}

/**
 * BE trả chính slug làm tên khi tác tử không còn. Slug không được in ra, nên
 * một "tên" trùng slug và mang dáng slug (có `-` hoặc `_`) được thay bằng nhãn
 * chung. Tên thật trùng slug một từ ("cio") vẫn hiện.
 */
function agentName(row: { agentSlug: string; agentName?: string | null }): string {
  const name = row.agentName?.trim();
  if (!name) return UNNAMED_AGENT_LABEL;
  return name === row.agentSlug && /[-_]/.test(name) ? UNNAMED_AGENT_LABEL : name;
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
export function buildArenaSessionNotices(status: ArenaSessionStatusInput | null | undefined): ArenaSessionNotices | null {
  if (!status) return null;
  const dto = status.latest;
  const notWritten = dto?.decisionsNotWritten ?? [];
  const notAdjusted = dto?.positionsNotAdjusted ?? [];
  const agentRealized = buildAgentRealized(status.agents ?? []);
  const agentAdjustments = buildAgentAdjustments(dto?.corporateActionsApplied ?? []);
  if (
    notWritten.length === 0 &&
    notAdjusted.length === 0 &&
    Object.keys(agentRealized).length === 0 &&
    Object.keys(agentAdjustments).length === 0
  ) {
    return null;
  }

  const label = dto ? sessionLabel(dto.sessionDate) : "gần nhất";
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

  const symbolsByAgent = new Map<string, { symbols: string[]; estimated: boolean }>();
  for (const row of notAdjusted) {
    const entry = symbolsByAgent.get(row.agentSlug) ?? { symbols: [], estimated: false };
    if (!entry.symbols.includes(row.symbol)) entry.symbols.push(row.symbol);
    if (row.valuation != null) entry.estimated = true;
    symbolsByAgent.set(row.agentSlug, entry);
  }
  for (const [slug, { symbols, estimated }] of symbolsByAgent) {
    pushNote(
      agentNotes,
      slug,
      `Phiên ${label} có vị thế chưa điều chỉnh giá: ${symbols.join(", ")}.` +
        (estimated ? " Giá trị các vị thế này, và vì thế NAV của tác tử ở phiên đó, là ước tính." : ""),
    );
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
              valuationLabel: valuationLabel(row.valuation),
              markLabel: row.valuation != null && row.markKvnd != null ? `${fmtNum(row.markKvnd, 2)} nghìn ₫` : null,
            })),
          },
    agentNotes,
    agentRealized,
    agentAdjustments,
  };
}

function buildAgentRealized(agents: AgentRealizedSplit[]): Record<string, AgentRealizedView> {
  const out: Record<string, AgentRealizedView> = {};
  for (const a of agents) {
    // Thiếu một trong hai số thì không tách được; phần lẻ bằng 0 thì không có gì để tách.
    if (a.realizedPnlVnd == null || a.realizedFromTradesVnd == null) continue;
    if (!Number.isFinite(a.fractionRealizedVnd) || Math.round(a.fractionRealizedVnd) === 0) continue;
    out[a.agentSlug] = {
      totalLabel: fmtVndSigned(a.realizedPnlVnd),
      fromTradesLabel: fmtVndSigned(a.realizedFromTradesVnd),
      fromFractionLabel: fmtVndSigned(a.fractionRealizedVnd),
      totalVnd: a.realizedPnlVnd,
      fromTradesVnd: a.realizedFromTradesVnd,
      fromFractionVnd: a.fractionRealizedVnd,
      asOfLabel: a.performanceSession ? `tính đến phiên ${sessionLabel(a.performanceSession)}` : "",
    };
  }
  return out;
}

function buildAgentAdjustments(actions: SessionCorporateAction[]): Record<string, AgentAdjustmentView[]> {
  const out: Record<string, AgentAdjustmentView[]> = {};
  for (const a of actions) {
    const realized = a.fractionRealizedVnd;
    (out[a.agentSlug] ??= []).push({
      key: a.positionId,
      symbol: a.symbol,
      quantityLabel: `${fmtShares(a.quantityBefore)} → ${fmtShares(a.quantityAfter)} cổ phiếu`,
      cashLabel: Math.round(a.cashVnd) === 0 ? "Không có phần lẻ" : `Nhận ${fmtVnd(a.cashVnd)} cho phần lẻ`,
      realizedLabel:
        realized != null && Math.round(realized) !== 0 ? `trong đó ghi nhận lãi/lỗ ${fmtVndSigned(realized)}` : null,
    });
  }
  return out;
}

/** Cổ tức tiền mặt được quy thành cổ phiếu: số lượng có thể lẻ lô, khác tài khoản thật. */
export const ADJUSTMENT_CAVEAT =
  "Mọi loại điều chỉnh giá được quy đổi theo cùng một cách, kể cả cổ tức tiền mặt: vị thế nhận thêm cổ phiếu " +
  "thay vì tiền, nên số lượng có thể lẻ lô và khác với một tài khoản thật.";

export const FRACTION_EXPLAINER =
  "Phần lẻ: khi quy đổi vị thế về giá sau điều chỉnh, số cổ phiếu lẻ được trả bằng tiền. Khoản lãi/lỗ này " +
  "không thuộc lệnh nào, nên không có trong bảng lệnh và tỉ lệ thắng.";
