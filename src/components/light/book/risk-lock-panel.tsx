"use client";

import { useActionState } from "react";
import {
  engageKillSwitch,
  labelClosedTradeDiscipline,
  recordHaltReview,
  releaseKillSwitch,
  type RiskLockActionState,
} from "@/app/actions/risk-locks";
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

  return (
    <section className="lt-card" aria-labelledby="lt-bk-lock" data-testid="risk-lock-panel">
      <div className="lt-card__head">
        <div>
          <h2 id="lt-bk-lock" className="lt-card__title">
            Khoá rủi ro
          </h2>
          <div className="lt-card__sub">{view.summary ?? "Số liệu khoá chưa tính được."}</div>
        </div>
        <span className={`lt-pill ${view.locked ? "lt-pill--down" : "lt-pill--up"}`}>{view.label}</span>
      </div>

      {view.reasons.length > 0 ? (
        <div className={`lt-banner${view.hardCap || view.status === "UNAVAILABLE" ? " lt-banner--error" : ""}`} role="status">
          {view.reasons.map((r) => (
            <p key={r} style={{ margin: "0 0 4px" }}>
              {r}
            </p>
          ))}
        </div>
      ) : null}

      {view.softHalt && !view.hardCap ? (
        <div>
          {view.softHalt.unlabeledTrades.length > 0 ? (
            <>
              <h3 className="lt-section-title">Lệnh đóng sau lần khoá chưa có nhãn Tuân thủ</h3>
              {view.softHalt.unlabeledTrades.map((t) => (
                <form key={t.id} action={labelAction} className="lt-actions" style={{ alignItems: "center" }}>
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
              <Feedback state={labelState} />
            </>
          ) : null}

          <h3 className="lt-section-title">Review sau soft halt</h3>
          <form action={reviewAction} style={{ display: "grid", gap: 8 }}>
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
          <Feedback state={reviewState} />
        </div>
      ) : null}

      {view.killSwitchActive ? (
        <form action={releaseAction} style={{ display: "grid", gap: 8 }}>
          <label>
            <span className="lt-note">Lý do mở lại kill switch (bắt buộc, được ghi lại)</span>
            <textarea name="reason" rows={2} required style={{ width: "100%" }} />
          </label>
          <div className="lt-actions">
            <button type="submit" className="lt-btn" disabled={releasing}>
              Mở lại kill switch
            </button>
          </div>
          <Feedback state={releaseState} />
        </form>
      ) : view.hardCap ? null : (
        <form action={engageAction} className="lt-actions" style={{ alignItems: "center" }}>
          <input
            name="reason"
            placeholder="Lý do (tuỳ chọn, được ghi lại)"
            aria-label="Lý do bật kill switch"
            style={{ flex: 1, minWidth: 180 }}
          />
          <button type="submit" className="lt-btn" disabled={engaging}>
            Bật kill switch
          </button>
          <Feedback state={engageState} />
        </form>
      )}
    </section>
  );
}
