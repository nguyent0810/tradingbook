"use client";

import { useActionState, useState } from "react";
import {
  updateTradingSettings,
  type TradingSettingsState,
} from "@/app/actions/trading-settings";
import {
  deleteAccount,
  updateDisplayName,
  updatePassword,
  type ProfileState,
} from "@/app/actions/profile";
import { useKeepInput, useOnSuccessOnce, useRevealResult } from "@/components/forms/use-keep-input";
import { Drawer } from "@/components/light/drawer";
import { fmtNum, fmtPct, fmtSessionStamp, fmtVnd, fmtVndCompact } from "@/lib/format/vn";
import { POSITION_SIZING_DEFAULTS, computePositionSizing } from "@/lib/position-sizing";
import { parseSettingsField, parseSettingsPositive } from "@/lib/settings/parse-settings-field";
import { correctablesReversedBy, correctionBounds } from "@/lib/risk-locks/capital-ledger";

/**
 * Bản nhẹ của các form Cài đặt (thay `settings/terminal/f5-forms.tsx`).
 * Cùng server action, cùng tên trường, cùng bộ phân tích số — chỉ đổi trình bày.
 */

/** Mặc định khi để trống một ô — dẫn xuất từ POSITION_SIZING_DEFAULTS, không chép tay. */
const FALLBACK = {
  riskPerTradePct: POSITION_SIZING_DEFAULTS.baseRiskPerTradePct * 100,
  maxPositionPct: POSITION_SIZING_DEFAULTS.maxPerTradeExposurePct * 100,
  liquidityCapPct: POSITION_SIZING_DEFAULTS.liquidityCapPct * 100,
  maxPortfolioExposurePct: POSITION_SIZING_DEFAULTS.maxPortfolioExposurePct,
};

/** Bộ số GIẢ ĐỊNH cho khối xem trước — không phải giá thật của mã nào. */
const PREVIEW = { label: "Mã ví dụ", entryKVnd: 27.85, stopKVnd: 25.8 };

function Feedback({ state }: { state: TradingSettingsState | ProfileState }) {
  const ref = useRevealResult<HTMLDivElement>(state);
  if (!state) return null;
  if (state.success) {
    return (
      <div ref={ref} className="lt-st-ok" role="status">
        {state.message ?? "Đã lưu."}
      </div>
    );
  }
  const errors = Object.entries(state.errors ?? {}).map(
    ([field, msgs]) => `${field}: ${msgs.join(" · ")}`
  );
  const lines = [...errors, ...(state.message ? [state.message] : [])];
  if (lines.length === 0) return null;
  return (
    <div ref={ref} className="lt-banner lt-banner--error" role="alert">
      {lines.map((l) => (
        <div key={l}>{l}</div>
      ))}
    </div>
  );
}

/** Một lần nhập vốn còn sửa được như nhập nhầm (ghi trong 24 giờ qua). */
export type CorrectableCapitalSummary = {
  id: string;
  kind: "INITIAL" | "DEPOSIT" | "WITHDRAWAL" | "CORRECTION";
  /** Số gốc lúc ghi. */
  amountVnd: number;
  /** Số sau các bản sửa đã ghi. */
  effectiveAmountVnd: number;
  recordedAt: string;
  deadline: string;
};

/** Sổ nạp/rút vốn (#32) như màn Cài đặt cần: có sổ chưa, và những lần nhập nào còn sửa được (mới nhất trước). */
export type CapitalLedgerSummary = {
  hasLedger: boolean;
  correctables: CorrectableCapitalSummary[];
};

const CAPITAL_KIND_LABEL: Record<CorrectableCapitalSummary["kind"], string> = {
  INITIAL: "vốn nạp ban đầu",
  DEPOSIT: "lần nạp",
  WITHDRAWAL: "lần rút",
  CORRECTION: "bản sửa",
};

export function TradingParamsCard({
  initial,
  capital = { hasLedger: false, correctables: [] },
}: {
  initial: {
    accountEquityVnd: number | null;
    riskPerTradePct: number | null;
    maxPositionPct: number | null;
    liquidityCapPct: number | null;
  };
  capital?: CapitalLedgerSummary;
}) {
  const [state, formAction, pending] = useActionState<TradingSettingsState, FormData>(
    updateTradingSettings,
    undefined
  );
  // Mọi ô ở đây có kiểm soát. Nếu để React đặt lại form, nút chọn và danh sách
  // lệch khỏi state: màn hình nói "sửa nhập nhầm" mà lần gửi sau (kể cả lần bấm
  // "Xác nhận lưu") lại mang "nạp/rút thực tế" vào sổ vốn không sửa được.
  const form = useKeepInput(state, formAction, { resetOnSuccess: false, pending });

  const asPct = (frac: number | null) => (frac != null ? String(frac * 100) : "");
  const initialValues = {
    accountEquityVnd: initial.accountEquityVnd != null ? String(initial.accountEquityVnd) : "",
    riskPerTradePct: asPct(initial.riskPerTradePct),
    maxPositionPct: asPct(initial.maxPositionPct),
    liquidityCapPct: asPct(initial.liquidityCapPct),
  };
  const [values, setValues] = useState(initialValues);
  const [capitalMode, setCapitalMode] = useState<"FLOW" | "CORRECTION">("FLOW");
  const [capitalReason, setCapitalReason] = useState("");
  const [capitalTargetId, setCapitalTargetId] = useState<string | null>(null);
  // Câu server đang hỏi. Sống qua mọi lần bị từ chối (sai một ô khác, hết phiên,
  // sổ vừa đổi); chỉ hết khi lưu xong hoặc bấm Hoàn tác, câu mới thay câu cũ. Dấu
  // của nó luôn đi cùng form: đổi số tiền hay kiểu rồi lưu thì server thấy dấu lệch
  // và hỏi lại về điều mới, thay vì ghi thẳng vào sổ không sửa được.
  const [asked, setAsked] = useState(state?.needsConfirmation ?? null);
  const [seenState, setSeenState] = useState(state);
  if (state !== seenState) {
    setSeenState(state);
    if (state?.needsConfirmation) setAsked(state.needsConfirmation);
    else if (state?.success) setAsked(null);
  }
  const clearCapitalChange = () => {
    setCapitalMode("FLOW");
    setCapitalReason("");
    setCapitalTargetId(null);
  };
  // Lưu xong thì lần đổi vốn sau là một việc khác: không mang theo "sửa nhập
  // nhầm" của lần trước. Bị từ chối hay cần xác nhận thì giữ nguyên lựa chọn.
  // An toàn vì cả form khoá trong lúc lưu: thứ bị xoá luôn là của lần vừa lưu,
  // không phải của một thay đổi mới chọn trong lúc chờ.
  useOnSuccessOnce(state, clearCapitalChange);

  // Cùng bộ phân tích với server: dấu chấm là thập phân, dấu phẩy là phân cách nghìn.
  const equity = parseSettingsPositive(values.accountEquityVnd);
  const riskPct = parseSettingsField(values.riskPerTradePct) ?? FALLBACK.riskPerTradePct;
  const maxTradePct = parseSettingsField(values.maxPositionPct) ?? FALLBACK.maxPositionPct;
  const liquidityPct = parseSettingsField(values.liquidityCapPct) ?? FALLBACK.liquidityCapPct;

  const initialEquity = initial.accountEquityVnd;
  const equityDelta =
    equity != null && initialEquity != null && capital.hasLedger ? Math.round(equity - initialEquity) : null;
  const equityChanged = equityDelta != null && equityDelta !== 0;
  const correctables = capital.correctables;
  const mode = correctables.length > 0 ? capitalMode : "FLOW";
  const target = correctables.find((c) => c.id === capitalTargetId) ?? correctables[0] ?? null;
  const targetId = mode === "CORRECTION" && target ? target.id : null;
  // Đổi vốn ngược chiều một lần nhập còn sửa được: nhiều khả năng là sửa gõ nhầm.
  const reversed =
    equityDelta != null ? correctablesReversedBy(correctables, equityDelta).map((i) => correctables[i]) : [];
  // Khoảng vốn nạp ròng mà một bản sửa của `target` được phép đưa tới (về phía 0).
  const targetRange =
    target && initialEquity != null
      ? (() => {
          const { min, max } = correctionBounds(target.amountVnd);
          const others = initialEquity - target.effectiveAmountVnd;
          return { lo: others + min, hi: others + max };
        })()
      : null;
  // Chỉ còn hiện (và nút chỉ còn là "Xác nhận lưu") khi form đang có ĐÚNG điều đó.
  const confirmation =
    asked &&
    asked.accountEquityVnd === values.accountEquityVnd &&
    asked.capitalChangeMode === mode &&
    (mode === "FLOW" || asked.capitalCorrectsEventId === targetId)
      ? asked
      : null;

  const sizing =
    equity != null && equity > 0
      ? computePositionSizing({
          accountEquityVnd: equity,
          maxPortfolioExposurePct: FALLBACK.maxPortfolioExposurePct,
          currentPortfolioExposureVnd: 0,
          maxPerTradeExposurePct: maxTradePct / 100,
          baseRiskPerTradePct: riskPct / 100,
          quality: "A",
          entryKVnd: PREVIEW.entryKVnd,
          stopKVnd: PREVIEW.stopKVnd,
          liquidityCapPct: liquidityPct / 100,
          symbolAvgDailyValueVnd: null,
        })
      : null;

  const fields = [
    {
      name: "accountEquityVnd",
      label: "Vốn tài khoản",
      note:
        "Vốn nạp ròng của tài khoản học phí, cơ sở tính khối lượng và % NAV. Bắt buộc. Nhập số thuần, ví dụ 1200000000. " +
        "Mỗi lần đổi được ghi vào sổ nạp/rút vốn có ngày, không ghi đè lịch sử.",
      unit: "₫",
    },
    {
      name: "riskPerTradePct",
      label: "Rủi ro mỗi lệnh",
      note: `Phần trăm, dấu chấm thập phân (ví dụ 0.75). Để trống: ${fmtPct(FALLBACK.riskPerTradePct, 1)}.`,
      unit: "%",
    },
    {
      name: "maxPositionPct",
      label: "Vị thế tối đa một mã",
      note: `Trần % NAV cho một mã. Để trống: ${fmtPct(FALLBACK.maxPositionPct, 0)}.`,
      unit: "% NAV",
    },
    {
      name: "liquidityCapPct",
      label: "Trần thanh khoản",
      note: `% giá trị khớp bình quân ngày của mã. Để trống: ${fmtPct(FALLBACK.liquidityCapPct, 0)}.`,
      unit: "% GTGD",
    },
  ] as const;

  return (
    <section className="lt-card" aria-labelledby="lt-st-params">
      <div>
        <h2 id="lt-st-params" className="lt-card__title">
          Vốn và rủi ro
        </h2>
        <div className="lt-card__sub">Dùng để tính khối lượng cho mọi thiết lập.</div>
      </div>

      <form {...form}>
        <fieldset className="lt-st-form lt-st-lock" disabled={pending}>
          {fields.map((field) => (
            <div key={field.name} className="lt-st-field">
              <div className="lt-st-field__text">
                <label htmlFor={`lt-st-${field.name}`} className="lt-st-label">
                  {field.label}
                </label>
                <div className="lt-note" id={`lt-st-${field.name}-note`}>
                  {field.note}
                </div>
              </div>
              <div className="lt-st-input">
                <input
                  id={`lt-st-${field.name}`}
                  name={field.name}
                  aria-describedby={`lt-st-${field.name}-note`}
                  inputMode="decimal"
                  value={values[field.name]}
                  onChange={(e) => setValues((v) => ({ ...v, [field.name]: e.target.value }))}
                />
                <span>{field.unit}</span>
              </div>
            </div>
          ))}

          {equityChanged ? (
            <fieldset className="lt-st-preview" data-testid="capital-change">
              <legend className="lt-st-label">
                Thay đổi vốn {equityDelta > 0 ? "+" : "−"}
                {fmtVnd(Math.abs(equityDelta))}
              </legend>
              <label className="lt-st-choice">
                <input
                  type="radio"
                  name="capitalChangeMode"
                  value="FLOW"
                  checked={mode === "FLOW"}
                  onChange={() => setCapitalMode("FLOW")}
                />
                <span>
                  <strong>Nạp hoặc rút thực tế</strong>
                  <span className="lt-note">
                    Ghi thành một lần {equityDelta > 0 ? "nạp" : "rút"} có hiệu lực từ lúc lưu. Drawdown và lỗ tuần
                    tính theo % giữ nguyên; khoá đã chạm trước đó vẫn giữ.
                  </span>
                </span>
              </label>
              {mode === "FLOW" && reversed.length > 0 ? (
                <div className="lt-banner" role="note" data-testid="capital-correction-hint">
                  <strong>Đây có phải sửa một lần gõ nhầm?</strong>
                  {`Thay đổi này đảo lại ${CAPITAL_KIND_LABEL[reversed[0].kind]} ${fmtVnd(
                    Math.abs(reversed[0].amountVnd)
                  )} ghi lúc ${fmtSessionStamp(reversed[0].recordedAt)}. Ghi thành nạp/rút thì mọi lệnh đóng ở giữa vẫn bị đo trên con số cũ, kể cả khoá đã chạm. Nếu con số đó là gõ nhầm, sửa nó tại mốc của nó.`}
                  <button
                    type="button"
                    className="lt-btn"
                    onClick={() => {
                      setCapitalMode("CORRECTION");
                      setCapitalTargetId(reversed[0].id);
                    }}
                  >
                    Sửa như nhập nhầm
                  </button>
                </div>
              ) : null}
              <label className="lt-st-choice">
                <input
                  type="radio"
                  name="capitalChangeMode"
                  value="CORRECTION"
                  checked={mode === "CORRECTION"}
                  disabled={correctables.length === 0}
                  onChange={() => setCapitalMode("CORRECTION")}
                />
                <span>
                  <strong>Sửa một lần nhập vì nhập nhầm</strong>
                  <span className="lt-note">
                    {target
                      ? `Sửa ${CAPITAL_KIND_LABEL[target.kind]} ${fmtVnd(target.amountVnd)} ghi lúc ${fmtSessionStamp(
                          target.recordedAt
                        )} ngay tại mốc của nó, nên con số nhầm không để lại drawdown hay khoá. Bản sửa chỉ đưa số đó về phía 0${
                          targetRange ? ` (vốn nạp ròng từ ${fmtVnd(targetRange.lo)} đến ${fmtVnd(targetRange.hi)})` : ""
                        }; phần vượt quá là nạp/rút thật. Sửa được tới ${fmtSessionStamp(
                          target.deadline
                        )}; bản sửa cần lý do và nằm lại trong sổ.`
                      : "Không có lần nhập nào sửa được: chỉ lần nạp/rút ghi trong 24 giờ qua mới sửa được như nhập nhầm."}
                  </span>
                </span>
              </label>
              {mode === "CORRECTION" && target ? (
                <div className="lt-st-stack">
                  <label htmlFor="lt-st-capitalCorrectsEventId" className="lt-st-label">
                    Lần nhập cần sửa
                  </label>
                  <select
                    id="lt-st-capitalCorrectsEventId"
                    className="lt-st-text"
                    name="capitalCorrectsEventId"
                    value={target.id}
                    onChange={(e) => setCapitalTargetId(e.target.value)}
                  >
                    {correctables.map((c) => (
                      <option key={c.id} value={c.id}>
                        {`${CAPITAL_KIND_LABEL[c.kind]} ${fmtVnd(c.amountVnd)} · ghi lúc ${fmtSessionStamp(c.recordedAt)}${
                          c.effectiveAmountVnd !== c.amountVnd ? ` · sau sửa ${fmtVnd(c.effectiveAmountVnd)}` : ""
                        }`}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              <div className="lt-st-stack">
                <label htmlFor="lt-st-capitalReason" className="lt-st-label">
                  Lý do {mode === "CORRECTION" ? "(bắt buộc khi sửa nhập nhầm)" : "(tuỳ chọn)"}
                </label>
                <input
                  id="lt-st-capitalReason"
                  className="lt-st-text"
                  name="capitalReason"
                  value={capitalReason}
                  onChange={(e) => setCapitalReason(e.target.value)}
                />
              </div>
            </fieldset>
          ) : null}

          <div className="lt-st-preview">
            <div className="lt-note">
              Xem trước · {PREVIEW.label}: giá vào {fmtNum(PREVIEW.entryKVnd, 2)}, cắt lỗ{" "}
              {fmtNum(PREVIEW.stopKVnd, 2)}, hạng A, chưa tính vị thế đang mở
            </div>
            {sizing == null ? (
              <div className="lt-note">Nhập vốn tài khoản để thấy khối lượng mà tham số này sinh ra.</div>
            ) : !sizing.ok ? (
              <div className="lt-banner lt-banner--error">
                <code>{`computePositionSizing → ${sizing.code}`}</code>
              </div>
            ) : (
              <div className="lt-stats lt-st-stats">
                <div className="lt-stat">
                  <div className="lt-stat__k">Rủi ro / lệnh</div>
                  <div className="lt-stat__v lt-num">{fmtVndCompact(sizing.value.riskBudgetVnd)}</div>
                </div>
                <div className="lt-stat">
                  <div className="lt-stat__k">Khối lượng</div>
                  <div className="lt-stat__v lt-num">{fmtNum(sizing.value.qFinalShares, 0)} cp</div>
                </div>
                <div className="lt-stat">
                  <div className="lt-stat__k">Giá trị vị thế</div>
                  <div className="lt-stat__v lt-num">{fmtVndCompact(sizing.value.notionalVnd)}</div>
                </div>
                <div className="lt-stat">
                  <div className="lt-stat__k">% NAV</div>
                  <div
                    className="lt-stat__v lt-num"
                    style={{
                      color:
                        sizing.value.positionPctOfAccount > maxTradePct ? "var(--lt-warn)" : undefined,
                    }}
                  >
                    {fmtPct(sizing.value.positionPctOfAccount, 1)}
                  </div>
                </div>
              </div>
            )}
          </div>

          {asked ? <input type="hidden" name="confirmLockChange" value={asked.token} /> : null}
          {confirmation ? (
            <div
              className="lt-banner"
              role="alert"
              data-testid="capital-lock-confirm"
              // Lưu xong thì tiêu điểm vào đây, không vào nút: giữ Enter không tự xác nhận.
              data-focus-result={state?.needsConfirmation ? "" : undefined}
              tabIndex={-1}
            >
              <strong>Cần xác nhận thay đổi vốn</strong>
              {confirmation.description}
            </div>
          ) : null}
          <Feedback state={state?.needsConfirmation ? undefined : state} />
          <div className="lt-actions">
            <button type="submit" className="lt-btn lt-btn--primary" disabled={pending}>
              {pending ? "Đang lưu…" : confirmation ? "Xác nhận lưu" : "Lưu tham số"}
            </button>
            <button
              type="button"
              className="lt-btn"
              onClick={() => {
                setValues(initialValues);
                clearCapitalChange();
                setAsked(null);
              }}
            >
              Hoàn tác
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

export function ProfileCard({ name, email }: { name: string | null; email: string }) {
  const [nameState, nameAction, namePending] = useActionState<ProfileState, FormData>(
    updateDisplayName,
    undefined
  );
  const nameForm = useKeepInput(nameState, nameAction);
  return (
    <section className="lt-card" aria-labelledby="lt-st-profile">
      <h2 id="lt-st-profile" className="lt-card__title">
        Hồ sơ
      </h2>
      <form {...nameForm} className="lt-st-form">
        <div className="lt-st-stack">
          <label htmlFor="lt-st-name" className="lt-st-label">
            Tên hiển thị
          </label>
          <input id="lt-st-name" className="lt-st-text" name="name" defaultValue={name ?? ""} readOnly={namePending} />
        </div>
        <div className="lt-st-stack">
          <label htmlFor="lt-st-email" className="lt-st-label">
            Email đăng nhập
          </label>
          <input
            id="lt-st-email"
            className="lt-st-text"
            value={email}
            disabled
            aria-describedby="lt-st-email-note"
          />
          <div id="lt-st-email-note" className="lt-note">
            Email đăng nhập không đổi được từ màn này.
          </div>
        </div>
        <Feedback state={nameState} />
        <div className="lt-actions">
          <button type="submit" className="lt-btn lt-btn--primary" disabled={namePending}>
            {namePending ? "Đang lưu…" : "Lưu tên"}
          </button>
        </div>
      </form>
    </section>
  );
}

export function PasswordCard() {
  const [pwState, pwAction, pwPending] = useActionState<ProfileState, FormData>(
    updatePassword,
    undefined
  );
  return (
    <section className="lt-card" aria-labelledby="lt-st-pw">
      <h2 id="lt-st-pw" className="lt-card__title">
        Mật khẩu
      </h2>
      <form action={pwAction} className="lt-st-form">
        <div className="lt-st-stack">
          <label htmlFor="lt-st-cur-pw" className="lt-st-label">
            Mật khẩu hiện tại
          </label>
          <input
            id="lt-st-cur-pw"
            className="lt-st-text"
            type="password"
            name="currentPassword"
            autoComplete="current-password"
          />
        </div>
        <div className="lt-st-stack">
          <label htmlFor="lt-st-new-pw" className="lt-st-label">
            Mật khẩu mới
          </label>
          <input
            id="lt-st-new-pw"
            className="lt-st-text"
            type="password"
            name="newPassword"
            autoComplete="new-password"
            placeholder="tối thiểu 6 ký tự"
          />
        </div>
        <div className="lt-st-stack">
          <label htmlFor="lt-st-confirm-pw" className="lt-st-label">
            Xác nhận mật khẩu mới
          </label>
          <input
            id="lt-st-confirm-pw"
            className="lt-st-text"
            type="password"
            name="confirmPassword"
            autoComplete="new-password"
          />
        </div>
        <Feedback state={pwState} />
        <div className="lt-actions">
          <button type="submit" className="lt-btn lt-btn--primary" disabled={pwPending}>
            {pwPending ? "Đang đổi…" : "Đổi mật khẩu"}
          </button>
        </div>
      </form>
    </section>
  );
}

/** Vùng nguy hiểm: mở ngăn xác nhận, bắt buộc mật khẩu + chuỗi "XÓA". */
export function DangerCard() {
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [state, formAction, pending] = useActionState<ProfileState, FormData>(
    deleteAccount,
    undefined
  );
  const confirmed = confirmText.trim().toUpperCase() === "XÓA";

  return (
    <section className="lt-card lt-st-danger" aria-labelledby="lt-st-danger">
      <div className="lt-card__head">
        <div>
          <h2 id="lt-st-danger" className="lt-card__title">
            Xoá tài khoản
          </h2>
          <div className="lt-card__sub">
            Xoá vĩnh viễn sổ lệnh, danh mục theo dõi và cấu hình rủi ro. Không thể hoàn tác.
          </div>
        </div>
        <button type="button" className="lt-btn lt-st-btn-danger" onClick={() => setOpen(true)}>
          Xoá tài khoản…
        </button>
      </div>

      <Drawer
        open={open}
        title="Xoá tài khoản"
        subtitle="Hành động này không thể hoàn tác"
        onClose={() => setOpen(false)}
      >
        <p className="lt-lead" style={{ fontSize: 15 }}>
          Toàn bộ lệnh, cấu hình rủi ro và liên kết thiết lập của tài khoản sẽ bị xoá vĩnh viễn khỏi cơ
          sở dữ liệu.
        </p>
        <form action={formAction} className="lt-st-form">
          <div className="lt-st-stack">
            <label htmlFor="lt-st-delete-password" className="lt-st-label">
              Mật khẩu
            </label>
            <input
              id="lt-st-delete-password"
              className="lt-st-text"
              type="password"
              name="password"
              autoComplete="current-password"
              aria-describedby="lt-st-delete-password-note"
            />
            <div id="lt-st-delete-password-note" className="lt-note">
              Xác thực lại trước khi xoá.
            </div>
          </div>
          <div className="lt-st-stack">
            <label htmlFor="lt-st-delete-confirm" className="lt-st-label">
              Chuỗi xác nhận
            </label>
            <input
              id="lt-st-delete-confirm"
              className="lt-st-text"
              name="confirmText"
              aria-describedby="lt-st-delete-confirm-note"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
            />
            <div id="lt-st-delete-confirm-note" className="lt-note">
              Gõ chính xác <strong>XÓA</strong> để mở khoá nút xoá.
            </div>
          </div>
          <Feedback state={state} />
          <div className="lt-actions">
            <button type="button" className="lt-btn" onClick={() => setOpen(false)}>
              Huỷ
            </button>
            <button
              type="submit"
              className="lt-btn lt-st-btn-danger lt-st-btn-danger--solid"
              disabled={!confirmed || pending}
            >
              {pending ? "Đang xoá…" : "Xoá vĩnh viễn"}
            </button>
          </div>
        </form>
      </Drawer>
    </section>
  );
}
