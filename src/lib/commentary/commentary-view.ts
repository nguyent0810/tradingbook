import { fmtSessionDate } from "@/lib/format/vn";

/** Display shape of Nhận định phiên (#31). Safe for client components. */
export type SessionCommentaryView = {
  text: string;
  source: "ai" | "algorithm";
  /** "Nhận định AI" | "Nhận định tự động". */
  sourceLabel: string;
  /** Always "Chưa kiểm chứng" (ADR 0001). */
  verificationLabel: string;
  sessionLabel: string;
};

export const COMMENTARY_VERIFICATION_LABEL = "Chưa kiểm chứng";
export const COMMENTARY_EMPTY_TEXT = "Chưa có nhận định";

export function toSessionCommentaryView(row: {
  sessionDate: Date;
  text: string;
  source: "ai" | "algorithm";
}): SessionCommentaryView {
  return {
    text: row.text,
    source: row.source,
    sourceLabel: row.source === "ai" ? "Nhận định AI" : "Nhận định tự động",
    verificationLabel: COMMENTARY_VERIFICATION_LABEL,
    sessionLabel: fmtSessionDate(row.sessionDate),
  };
}
