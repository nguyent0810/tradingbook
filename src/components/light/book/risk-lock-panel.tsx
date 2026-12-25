"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import {
  engageKillSwitch,
  labelClosedTradeDiscipline,
  recordHaltReview,
  releaseKillSwitch,
  type RiskLockActionState,
} from "@/app/actions/risk-locks";
import { useKeepInput } from "@/components/forms/use-keep-input";
import { MISSING_CAPITAL_REASON } from "@/lib/risk-locks/compute-lock-state";
import type { RiskLockView } from "@/lib/risk-locks/view";

const DISCIPLINE_OPTIONS = [
  { value: "FOLLOWED_PLAN", label: "Đúng plan" },
  { value: "EARLY_EXIT_RULE_BASED", label: "Thoát sớm theo quy tắc" },
  { value: "EMOTIONAL_EXIT", label: "Thoát theo cảm xúc" },
  { value: "RULE_VIOLATION", label: "Vi phạm quy tắc" },
] as const;

function Feedback({ state }: { state: RiskLockActionState }) {
  if (!state) return null;
  const errors = state.errors ? Object.values(state.errors).flat() : [];
  const lines = [...errors, ...(state.message ? [state.message] : [])];
  if (lines.length === 0) return null;
  return (
    <p className="lt-note" role={state.success ? "status" : "alert"}>
      {lines.join(" · ")}
    </p>
  );
}

const CHIP: Record<
  RiskLockView["status"],
  { text: string; glyph: string; tone: "up" | "warn" | "down" }
> = {
  OPEN: { text: "Mở", glyph: "●", tone: "up" },
  SOFT_HALT: { text: "Tạm dừng", glyph: "❚❚", tone: "warn" },
  KILL_SWITCH: { text: "Tạm dừng", glyph: "❚❚", tone: "warn" },
  HARD_CAP: { text: "Đã khoá", glyph: "■", tone: "down" },
  UNAVAILABLE: { text: "Không xác định", glyph: "?", tone: "warn" },
};

/** Lý do UNAVAILABLE do thiếu vốn nạp (compute-lock-state): chỉ khi đó mới có đường tới Cài đặt. */
function isMissingCapital(view: RiskLockView): boolean {
  return view.status === "UNAVAILABLE" && view.reasons.some((r) => r.includes(MISSING_CAPITAL_REASON));
}

/** Một việc tiếp theo cho mỗi trạng thái. */
function NextAction({ view }: { view: RiskLockView }) {
  if (isMissingCapital(view)) {
    return (
      <Link href="/settings" className="lt-bk-lock__action">
        Đặt vốn ở Cài đặt →
      </Link>
    );
  }
  let text: string;
  switch (view.status) {
    case "UNAVAILABLE":
      text = "Kiểm tra dữ liệu lệnh rồi tải lại trang. Tạo lệnh mới vẫn khoá cho tới khi tính lại được.";
      break;
    case "SOFT_HALT":
      text =
        view.softHalt && view.softHalt.unlabeledTrades.length > 0
          ? "Gán nhãn Tuân thủ cho các lệnh còn thiếu, rồi ghi review bên dưới để mở lại."
          : "Ghi review bên dưới để mở lại.";
      break;
    case "KILL_SWITCH":
      text = "Nhập lý do và bấm “Mở lại kill switch” bên dưới.";
      break;
    case "HARD_CAP":
      text = "Không mở lại được từ đây: tài khoản học phí đã đóng.";
      break;
    default:
      text = "Không cần làm gì. Có thể bật kill switch bên dưới để tự dừng.";
  }
  return <p className="lt-bk-lock__action">{text}</p>;
}

/**
 * Khoá tạo lệnh tiền thật (ADR 0005) trên màn Sổ lệnh: trạng thái, lý do, số liệu
 * so với ngưỡng, và các thao tác ghi lại được — kill switch, gán nhãn Tuân thủ
 * còn thiếu, review. Server là nơi quyết định; đây chỉ là form.
 */
export function RiskLockPanel({ view }: { view: RiskLockView }) {
  const [engageState, engageAction, engaging] = useActionState(engageKillSwitch, undefined);
  const [releaseState, releaseAction, releasing] = useActionState(releaseKillSwitch, undefined);
  const [reviewState, reviewAction, reviewing] = useActionState(recordHaltReview, undefined);
  const [labelState, labelAction, labelling] = useActionState(labelClosedTradeDiscipline, undefined);
  const engageForm = useKeepInput(engageState, engageAction);
  const releaseForm = useKeepInput(releaseState, releaseAction);
  const reviewForm = useKeepInput(reviewState, reviewAction);
  const labelForm = useKeepInput(labelState, labelAction);

  // Form ở đây biến mất hoặc thay chỗ nhau ngay khi thao tác thành công, còn kết
  // quả của chúng thì ở lại. Nên chỉ nói kết quả MỚI NHẤT của cả khung: báo lỗi
  // nằm cạnh form đã gửi, báo thành công nằm ở một chỗ không phụ thuộc form nào.
  const results = { engage: engageState, release: releaseState, review: reviewState, label: labelState };
  const haltAt = view.softHalt?.lockedAt ?? null;
  const [last, setLast] = useState<{
    results: typeof results;
    kind: keyof typeof results | null;
    /** Lần tạm dừng đang có lúc nhận kết quả. */
    haltAt: string | null;
  }>({ results, kind: null, haltAt });
  const changed = (Object.keys(results) as (keyof typeof results)[]).find((k) => results[k] !== last.results[k]);
  if (changed) setLast({ results, kind: changed, haltAt });

  const failed = (kind: keyof typeof results) =>
    last.kind === kind && results[kind]?.success !== true ? results[kind] : undefined;
  // Chỉ hiện khi câu báo còn đúng với trạng thái đang có (khoá có thể đổi từ nơi khác).
  const stillTrue =
    last.kind === "engage"
      ? view.killSwitchActive
      : last.kind === "release"
        ? !view.killSwitchActive
        : haltAt === null || haltAt === last.haltAt;
  const succeeded =
    last.kind && stillTrue && results[last.kind]?.success === true ? results[last.kind] : undefined;

  const chip = CHIP[view.status];
  const tiles = view.status === "UNAVAILABLE" ? [] : (view.tiles ?? []);

  return (
    <section className="lt-card lt-bk-lockpanel" aria-labelledby="lt-bk-lock" data-testid="risk-lock-panel">
      <div className="lt-card__head">
        <div>
          <h2 id="lt-bk-lock" className="lt-card__title">
            Khoá rủi ro
          </h2>
          {view.status === "UNAVAILABLE" || tiles.length > 0 ? null : (
            <div className="lt-card__sub">{view.summary ?? "Số liệu khoá chưa tính được."}</div>
          )}
        </div>
        <span className={`lt-pill lt-pill--${chip.tone}`}>
          <span aria-hidden="true">{chip.glyph}</span>
          {chip.text}
        </span>
      </div>

      {tiles.length > 0 ? (
        <dl className="lt-bk-tiles" data-testid="risk-lock-tiles">
          {tiles.map((t) => {
            const tone = t.used >= 1 ? "down" : t.used >= 0.75 ? "warn" : "ok";
            return (
              <div key={t.key} className={`lt-bk-tile lt-bk-tile--${tone}`}>
                <dt>{t.key}</dt>
                <dd>
                  <span className="lt-bk-tile__v lt-num">{t.value}</span>
                  <span className="lt-bk-tile__bar" aria-hidden="true">
                    <span style={{ width: `${Math.round(t.used * 100)}%` }} />
                  </span>
                  <span className="lt-bk-tile__u">
                    {t.limit}
                    {t.used >= 1 ? " · đã chạm" : ""}
                  </span>
                </dd>
              </div>
            );
          })}
        </dl>
      ) : null}

      {/* Lời giải thích xuất hiện đúng một lần; trạng thái luôn có chữ, không chỉ màu. */}
      {/* Nền cảnh báo chỉ dùng khi đang khoá. Trạng thái Mở không có gì sai, nên là
          ghi chú trung tính — nền vàng ở đây sẽ báo động giả. */}
      <div
        className={
          view.locked
            ? `lt-banner lt-bk-lock__msg${view.hardCap ? " lt-banner--error" : ""}`
            : "lt-bk-lock__msg lt-bk-lock__msg--calm"
        }
        role="status"
        data-status={view.status}
      >
        {view.locked ? <p className="lt-bk-lock__lead">Tạo lệnh mới đang khoá.</p> : null}
        {view.reasons.map((r) => (
          <p key={r} style={{ margin: "0 0 4px" }}>
            {r}
          </p>
        ))}
        <NextAction view={view} />
      </div>
      <Feedback state={succeeded} />

      {view.softHalt && !view.hardCap ? (
        <div>
          {view.softHalt.unlabeledTrades.length > 0 ? (
            <>
              <h3 className="lt-section-title">Lệnh đóng sau lần khoá chưa có nhãn Tuân thủ</h3>
              {view.softHalt.unlabeledTrades.map((t) => (
                <form key={t.id} {...labelForm} className="lt-actions" style={{ alignItems: "center" }}>
                  <input type="hidden" name="tradeId" value={t.id} />
                  <span className="lt-num" style={{ minWidth: 56 }}>
                    {t.symbol}
                  </span>
                  <select name="exitDiscipline" aria-label={`Nhãn Tuân thủ cho ${t.symbol}`} defaultValue="">
                    <option value="" disabled>
                      Nhãn Tuân thủ…
                    </option>
                    {DISCIPLINE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                  <button type="submit" className="lt-btn" disabled={labelling}>
                    Gán nhãn
                  </button>
                </form>
              ))}
              <Feedback state={failed("label")} />
            </>
          ) : null}

          <h3 className="lt-section-title">Review sau soft halt</h3>
          <form {...reviewForm} style={{ display: "grid", gap: 8 }}>
            <label>
              <span className="lt-note">Nguyên nhân</span>
              <textarea name="cause" rows={2} required style={{ width: "100%" }} />
            </label>
            <label>
              <span className="lt-note">Điều chỉnh</span>
              <textarea name="adjustment" rows={2} required style={{ width: "100%" }} />
            </label>
            <div className="lt-actions">
              <button
                type="submit"
                className="lt-btn lt-btn--primary"
                disabled={reviewing || view.softHalt.unlabeledTrades.length > 0}
              >
                Ghi review
              </button>
            </div>
          </form>
          <Feedback state={failed("review")} />
        </div>
      ) : null}

      {view.killSwitchActive ? (
        <form key="release" {...releaseForm} style={{ display: "grid", gap: 8 }}>
          <label>
            <span className="lt-note">Lý do mở lại kill switch (bắt buộc, được ghi lại)</span>
            <textarea name="reason" rows={2} required style={{ width: "100%" }} />
          </label>
          <div className="lt-actions">
            <button type="submit" className="lt-btn" disabled={releasing}>
              Mở lại kill switch
            </button>
          </div>
        </form>
      ) : view.hardCap ? null : (
        <form key="engage" {...engageForm} className="lt-actions" style={{ alignItems: "center" }}>
          <input
            name="reason"
            placeholder="Lý do (tuỳ chọn, được ghi lại)"
            aria-label="Lý do bật kill switch"
            style={{ flex: 1, minWidth: 180 }}
          />
          <button type="submit" className="lt-btn" disabled={engaging}>
            Bật kill switch
          </button>
        </form>
      )}
      <Feedback state={failed(view.killSwitchActive ? "release" : "engage")} />
    </section>
  );
}
