import { fmtNum, fmtPct } from "@/lib/format/vn";
import type {
  AnalysisProvider,
  CommentaryInput,
  Gate1LevelValue,
  ProviderResult,
} from "./provider";

const GATE1_LABEL: Record<Gate1LevelValue, string> = {
  PASS: "Đạt",
  WARNING: "Cảnh báo",
  FAIL: "Không đạt",
};

/** Below this absolute % the move is described as flat. */
const FLAT_PCT = 0.05;

function dayLabel(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
}

function changeClause(changePct: number | null): string {
  if (changePct == null) return "";
  if (Math.abs(changePct) < FLAT_PCT) return ", gần như đứng giá so với phiên trước";
  const verb = changePct > 0 ? "tăng" : "giảm";
  return `, ${verb} ${fmtPct(Math.abs(changePct), 2)} so với phiên trước`;
}

function maPart(name: string, diffPct: number | null): string | null {
  if (diffPct == null) return null;
  if (Math.abs(diffPct) < FLAT_PCT) return `sát ${name}`;
  const side = diffPct > 0 ? "cao hơn" : "thấp hơn";
  return `${side} ${name} ${fmtPct(Math.abs(diffPct), 1)}`;
}

function volumeSentence(ratio: number | null): string | null {
  if (ratio == null) return null;
  const qualifier =
    ratio >= 1.3 ? ", cao hơn mức thường" : ratio <= 0.7 ? ", thấp hơn mức thường" : "";
  return `Khối lượng bằng ${fmtNum(ratio, 2)} lần trung bình 20 phiên${qualifier}.`;
}

function foreignClause(valueBn: number, window: string): string {
  if (Math.abs(valueBn) < 0.05) return `gần như cân bằng ${window}`;
  const side = valueBn > 0 ? "mua ròng" : "bán ròng";
  return `${side} ${fmtNum(Math.abs(valueBn), 1)} tỷ đồng ${window}`;
}

function foreignSentence(f: CommentaryInput["foreign"]): string | null {
  const parts: string[] = [];
  if (f.net1dBn != null) parts.push(foreignClause(f.net1dBn, "trong phiên"));
  // Tổng 5 phiên chỉ đi kèm số của chính phiên đang viết. Thiếu số 1 phiên mà
  // vẫn nhắc tổng là kể một con số có thể đã đứng yên từ nhiều tuần trước.
  if (f.net1dBn != null && f.net5dBn != null) {
    parts.push(foreignClause(f.net5dBn, "lũy kế 5 phiên"));
  }
  if (parts.length === 0) return null;
  return `Khối ngoại ${parts.join("; ")}.`;
}

function breadthSentence(b: CommentaryInput["breadth"]): string | null {
  if (!b || b.total === 0) return null;
  return (
    `Độ rộng: ${fmtNum(b.advancers, 0)} mã tăng, ${fmtNum(b.decliners, 0)} mã giảm, ` +
    `${fmtNum(b.unchanged, 0)} mã đứng giá (${fmtPct(b.pctAdvancing, 1)} số mã tăng).`
  );
}

/** Deterministic, descriptive paragraph. Pure: same input, same text. */
export function buildRuleBasedCommentary(input: CommentaryInput): string {
  const v = input.vnindex;
  const sentences: string[] = [];
  sentences.push(
    `Phiên ${dayLabel(input.sessionDate)}: VN-Index đóng cửa ${fmtNum(v.close, 2)} điểm${changeClause(v.changePct)}.`
  );
  const ma = [maPart("MA20", v.closeVsMa20Pct), maPart("MA50", v.closeVsMa50Pct)].filter(
    (p): p is string => p != null
  );
  if (ma.length > 0) sentences.push(`Chỉ số đang ${ma.join(" và ")}.`);
  const vol = volumeSentence(v.volRatioMa20);
  if (vol) sentences.push(vol);
  const breadth = breadthSentence(input.breadth);
  if (breadth) sentences.push(breadth);
  const foreign = foreignSentence(input.foreign);
  if (foreign) sentences.push(foreign);
  if (input.gate1.level) {
    sentences.push(`Cổng 1 (chế độ thị trường) ở mức ${GATE1_LABEL[input.gate1.level]}.`);
  }
  sentences.push("Đoạn này mô tả số liệu, không phải chỉ dẫn giao dịch.");
  return sentences.join(" ");
}

export class RuleBasedProvider implements AnalysisProvider {
  readonly source = "algorithm" as const;

  async generate(input: CommentaryInput): Promise<ProviderResult> {
    return {
      ok: true,
      text: buildRuleBasedCommentary(input),
      model: null,
      usage: null,
      attempts: [],
    };
  }
}
