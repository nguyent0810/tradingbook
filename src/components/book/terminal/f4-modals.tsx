"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  closeTrade,
  createManualTrade,
  previewManualTradeLevels,
  updateTradeExitNote,
  updateTradeStopLoss,
  type ManualTradeLevelsPreview,
  type TradeActionState,
} from "@/app/actions/trades";
import {
  GAP,
  fmtNum,
  fmtPctSigned,
  fmtVndCompactSigned,
  priceToneVar,
} from "@/lib/format/vn";
import type { F4ClosedRow, F4OpenRow } from "@/lib/trades/terminal/f4-view-model";
import { FormLock } from "@/components/forms/form-lock";
import { useKeepInput, useRevealResult } from "@/components/forms/use-keep-input";
import { RiskLockNotice } from "@/components/risk-locks/risk-lock-notice";

/** Khung lớp phủ dùng chung: ESC đóng, click nền đóng, focus vào nút đóng. */
function ModalFrame({
  title,
  meta,
  tone,
  width,
  onClose,
  children,
  footer,
}: {
  title: string;
  meta?: string;
  tone: string;
  width: number;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="tm-overlay tm-overlay--center"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="tm-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width, maxWidth: "100%" }}
      >
        <div className="tm-modal__head">
          <span className="tm-panel__rule" style={{ background: tone }} />
          <span className="tm-panel__title">{title}</span>
          {meta ? <span className="tm-panel__meta">{meta}</span> : null}
          <span className="tm-panel__spacer" />
          <button
            ref={closeRef}
            type="button"
            className="tm-btn tm-btn--ghost tm-btn--sm"
            onClick={onClose}
          >
            Đóng ✕
          </button>
        </div>
        <div className="tm-modal__body">{children}</div>
        {footer ? <div className="tm-modal__foot">{footer}</div> : null}
      </div>
    </div>
  );
}

function ActionFeedback({ state }: { state: TradeActionState }) {
  const ref = useRevealResult<HTMLPreElement>(state);
  if (!state) return null;
  const lines = [
    ...Object.entries(state.errors ?? {}).map(([field, msgs]) => `${field}: ${msgs.join(" · ")}`),
    ...(state.message && !state.success ? [state.message] : []),
  ];
  if (lines.length === 0) return null;
  return (
    <pre ref={ref} className="tm-evidence" style={{ margin: "0 11px 9px" }}>
      {lines.join("\n")}
    </pre>
  );
}

/** Ghi lệnh tay — cho lệnh khớp ngoài hệ thống (bàn giao §5). */
export function ManualTradeModal({ onClose }: { onClose: () => void }) {
  const [symbol, setSymbol] = useState("");
  const [preview, setPreview] = useState<ManualTradeLevelsPreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [state, formAction, pending] = useActionState<TradeActionState, FormData>(
    createManualTrade,
    undefined
  );
  const form = useKeepInput(state, formAction, { pending });

  useEffect(() => {
    if (state?.success) onClose();
  }, [state, onClose]);

  const suggest = async () => {
    const code = symbol.trim().toUpperCase();
    if (!code) return;
    setLoadingPreview(true);
    const result = await previewManualTradeLevels(code);
    setPreview(result);
    setLoadingPreview(false);
  };

  return (
    <ModalFrame title="Ghi lệnh tay" tone="var(--tm-floor)" width={560} onClose={onClose}>
      <form {...form} id="manual-trade-form">
        <FormLock pending={pending}>
          <RiskLockNotice />
          <div className="tm-field">
            <div>
              <label className="tm-field__label" htmlFor="manual-symbol">
                Mã
              </label>
              <div className="tm-field__note" id="manual-symbol-note">
                Mã phải nằm trong vũ trụ hệ thống theo dõi thì mới tính được gợi ý.
              </div>
            </div>
            <div style={{ display: "flex", gap: 4 }}>
              <input
                className="tm-input"
                id="manual-symbol"
                name="symbol"
                aria-describedby="manual-symbol-note"
                value={symbol}
                maxLength={10}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              />
              <button type="button" className="tm-btn tm-btn--sm" onClick={suggest} disabled={loadingPreview}>
                Gợi ý
              </button>
            </div>
          </div>

          {preview && !preview.ok ? (
            <pre className="tm-evidence" style={{ margin: "0 11px 9px" }}>
              {preview.message}
            </pre>
          ) : null}

          {preview?.ok ? (
            <div className="tm-note" style={{ margin: "0 11px 9px" }}>
              Gợi ý từ dữ liệu giá tới phiên {preview.asOfBarDate.slice(0, 10)}: giá đóng{" "}
              {fmtNum(preview.latestClose, 2)} · cắt lỗ {fmtNum(preview.suggestedStopLoss, 2)} (
              {preview.stopReason}) · chốt lời {fmtNum(preview.suggestedTakeProfit, 2)} ·{" "}
              {preview.suggestedQuantity != null
                ? `khối lượng ${fmtNum(preview.suggestedQuantity, 0)} cp`
                : // Lý do do SERVER trả về. Trước đây chỗ này đoán "chưa đặt vốn"
                  // cho mọi trường hợp — kể cả khi thật ra truy vấn ADV đã hỏng.
                  (preview.suggestedQuantityBlockedReason ?? "chưa gợi ý được khối lượng")}
              .
            </div>
          ) : null}

          {[
            { name: "entryPrice", label: "Giá vào", note: "Nghìn ₫ mỗi cổ phiếu." },
            { name: "quantity", label: "Khối lượng", note: "Số cổ phiếu đã khớp." },
            { name: "stopLoss", label: "Cắt lỗ", note: "Bắt buộc — không có cắt lỗ thì không tính được R." },
            { name: "takeProfit", label: "Chốt lời", note: "Để trống nếu chưa đặt mục tiêu." },
            { name: "fees", label: "Phí + thuế", note: "Tổng phí và thuế, cùng đơn vị với giá (nghìn ₫)." },
          ].map((field) => (
            <div key={field.name} className="tm-field">
              <div>
                <label className="tm-field__label" htmlFor={`manual-${field.name}`}>
                  {field.label}
                </label>
                <div className="tm-field__note" id={`manual-${field.name}-note`}>
                  {field.note}
                </div>
              </div>
              <input
                id={`manual-${field.name}`}
                className="tm-input"
                name={field.name}
                aria-describedby={`manual-${field.name}-note`}
                inputMode="decimal"
              />
            </div>
          ))}

          <div className="tm-field">
            <div>
              <label className="tm-field__label" htmlFor="manual-notes">
                Ghi chú
              </label>
              <div className="tm-field__note" id="manual-notes-note">
                Vì sao vào lệnh này ngoài hệ thống.
              </div>
            </div>
            <input
              id="manual-notes"
              className="tm-input"
              name="notes"
              aria-describedby="manual-notes-note"
            />
          </div>

          <ActionFeedback state={state} />
        </FormLock>
      </form>

      <div className="tm-modal__foot">
        <span className="tm-panel__spacer" />
        <button type="button" className="tm-btn" onClick={onClose}>
          Huỷ
        </button>
        <button
          type="submit"
          form="manual-trade-form"
          className="tm-btn tm-btn--primary"
          style={{ ["--tm-btn-tone" as string]: "var(--tm-floor)" }}
          disabled={pending}
        >
          {pending ? "Đang ghi…" : "Ghi vào sổ"}
        </button>
      </div>
    </ModalFrame>
  );
}

/**
 * Quản lý vị thế. Hai hành động phá vỡ tách bạch (bàn giao §5):
 * cập nhật cắt lỗ (amber) và đóng vị thế (viền đỏ, không phải nút mặc định).
 */
export function PositionModal({ row, onClose }: { row: F4OpenRow; onClose: () => void }) {
  const [stopState, stopAction, stopPending] = useActionState<TradeActionState, FormData>(
    updateTradeStopLoss,
    undefined
  );
  const [closeState, closeAction, closePending] = useActionState<TradeActionState, FormData>(
    closeTrade,
    undefined
  );
  const stopForm = useKeepInput(stopState, stopAction);
  const closeForm = useKeepInput(closeState, closeAction, { pending: closePending });

  useEffect(() => {
    if (closeState?.success) onClose();
  }, [closeState, onClose]);

  return (
    <ModalFrame
      title={`Quản lý vị thế · ${row.symbol}`}
      meta={`${row.direction} · ${fmtNum(row.quantity, 0)} CP`}
      tone={row.healthColor}
      width={620}
      onClose={onClose}
    >
      <div className="f4-modal__summary">
        {[
          // Màu của lãi/lỗ phải theo CHÍNH con số đó, không theo sức khoẻ thiết
          // lập: một vị thế `HEALTHY` đang lỗ vẫn phải hiện đỏ, và một vị thế
          // thiếu bar giá phải hiện "—" màu trung tính chứ không xanh. Bảng F4
          // bên ngoài đã dùng đúng quy ước này — modal thì chưa.
          {
            k: "Lãi/lỗ chưa thực hiện",
            v: fmtVndCompactSigned(row.unrealizedVnd),
            c: priceToneVar(row.unrealizedVnd),
          },
          { k: "%", v: fmtPctSigned(row.unrealizedPct), c: priceToneVar(row.unrealizedPct) },
          {
            k: "R hiện tại",
            v: row.rMultiple != null ? `${row.rMultiple >= 0 ? "+" : ""}${fmtNum(row.rMultiple, 2)}R` : GAP,
            c: priceToneVar(row.rMultiple),
          },
          { k: "Ngày giữ", v: fmtNum(row.holdingDays, 0), c: "var(--tm-text-value)" },
        ].map((cell) => (
          <div key={cell.k} className="tm-kpi">
            <div className="tm-kpi__k">{cell.k}</div>
            <div className="tm-kpi__v tm-kpi__v--sm" style={{ color: cell.c }}>
              {cell.v}
            </div>
          </div>
        ))}
      </div>

      <form {...stopForm} className="f4-modal__section">
        <label className="f4-modal__section-title" htmlFor="position-stop">
          Cập nhật cắt lỗ
        </label>
        <input type="hidden" name="tradeId" value={row.id} />
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span className="tm-field__note" id="position-stop-note" style={{ flex: 1, marginTop: 0 }}>
            Hiện tại {fmtNum(row.stopLoss, 2)} · giá vào {fmtNum(row.entryPrice, 2)} {row.priceUnitLabel}.
            Nhập cắt lỗ theo {row.priceUnitLabel}, cùng đơn vị với giá vào của lệnh này. Có thể
            đặt cắt lỗ bằng hoặc cao hơn giá vào (trailing stop); hạ thấp stop sẽ bị ghi là vi phạm kỷ luật.
          </span>
          <input
            className="tm-input"
            id="position-stop"
            name="stopLoss"
            aria-describedby="position-stop-note"
            inputMode="decimal"
            defaultValue={row.stopLoss ?? ""}
            readOnly={stopPending}
            style={{ width: 130 }}
          />
          <button
            type="submit"
            className="tm-btn tm-btn--primary"
            style={{ ["--tm-btn-tone" as string]: "var(--tm-accent)" }}
            disabled={stopPending}
          >
            {stopPending ? "Đang lưu…" : "Dời cắt lỗ"}
          </button>
        </div>
        <ActionFeedback state={stopState} />
        {stopState?.success ? (
          <div className="tm-note" style={{ marginTop: 8 }}>
            {stopState.message}
          </div>
        ) : null}
      </form>

      <form {...closeForm} className="f4-modal__section" style={{ borderBottom: "none" }}>
        <FormLock pending={closePending}>
          <div className="f4-modal__section-title">Đóng vị thế</div>
          <input type="hidden" name="tradeId" value={row.id} />
          <div className="tm-field">
            <div>
              <label className="tm-field__label" htmlFor="position-exit-price">
                Giá thoát
              </label>
              <div className="tm-field__note" id="position-exit-price-note">
                Giá khớp thật khi đóng. Giá gần nhất đang là {fmtNum(row.markPriceInTradeUnit, 2)}{" "}
                {row.priceUnitLabel}; nhập theo {row.priceUnitLabel}, cùng đơn vị với giá vào.
              </div>
            </div>
            <input
              className="tm-input"
              id="position-exit-price"
              name="exitPrice"
              aria-describedby="position-exit-price-note"
              inputMode="decimal"
              // Cùng đơn vị với giá vào của chính lệnh này — xem F4OpenRow.markPriceInTradeUnit.
              defaultValue={row.markPriceInTradeUnit ?? ""}
            />
          </div>
          <div className="tm-field">
            <div>
              <label className="tm-field__label" htmlFor="position-exit-reason">
                Lý do đóng
              </label>
              <div className="tm-field__note" id="position-exit-reason-note">
                Để trống nếu không thuộc nhóm nào.
              </div>
            </div>
            <select
              id="position-exit-reason"
              className="tm-input"
              name="exitReason"
              aria-describedby="position-exit-reason-note"
              defaultValue=""
            >
              <option value="">—</option>
              <option value="TAKE_PROFIT_HIT">Chạm chốt lời</option>
              <option value="STOP_LOSS_HIT">Chạm cắt lỗ</option>
              <option value="ZONE_INVALIDATED">Vùng mua mất hiệu lực</option>
              <option value="STRUCTURE_BROKEN">Vỡ cấu trúc</option>
              <option value="HEALTH_DEGRADED_EOD">Sức khoẻ xuống cấp</option>
              <option value="TIME_STOP">Hết thời gian giữ</option>
              <option value="MANUAL_RULE_BASED_EXIT">Thoát theo quy tắc</option>
            </select>
          </div>
          <div className="tm-field">
            <div>
              <label className="tm-field__label" htmlFor="position-exit-note">
                Ghi chú
              </label>
              <div className="tm-field__note" id="position-exit-note-note">
                Rút kinh nghiệm cho lần sau.
              </div>
            </div>
            <input
              id="position-exit-note"
              className="tm-input"
              name="exitNote"
              aria-describedby="position-exit-note-note"
            />
          </div>
          <ActionFeedback state={closeState} />
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 9 }}>
            <button type="submit" className="tm-btn tm-btn--danger" disabled={closePending}>
              {closePending ? "Đang đóng…" : "Đóng vị thế"}
            </button>
          </div>
        </FormLock>
      </form>
    </ModalFrame>
  );
}

/** Chi tiết lệnh đã đóng — tổng kết + ghi chú sau lệnh (lưu được). */
export function ClosedTradeModal({
  row,
  exitNote,
  onClose,
}: {
  row: F4ClosedRow;
  exitNote: string;
  onClose: () => void;
}) {
  const [state, formAction, pending] = useActionState<TradeActionState, FormData>(
    updateTradeExitNote,
    undefined
  );
  const form = useKeepInput(state, formAction);

  return (
    <ModalFrame
      title={`Lệnh đã đóng · ${row.symbol}`}
      meta={`${row.entryLabel} → ${row.exitLabel}`}
      tone={row.color}
      width={620}
      onClose={onClose}
    >
      <div className="f4-modal__summary" style={{ gridTemplateColumns: "repeat(3, 1fr)" }}>
        {[
          { k: "Lãi/lỗ", v: fmtVndCompactSigned(row.realizedPnlVnd), c: row.color },
          {
            k: "R đạt được",
            v: row.rMultiple != null ? `${row.rMultiple >= 0 ? "+" : ""}${fmtNum(row.rMultiple, 2)}R` : GAP,
            // Theo chính bội số R, không mượn màu của ô lãi/lỗ bên cạnh: R thiếu
            // dữ liệu phải trung tính kể cả khi lãi/lỗ có số.
            c: priceToneVar(row.rMultiple),
          },
          { k: "Khối lượng", v: `${fmtNum(row.quantity, 0)} cp`, c: "var(--tm-text-value)" },
          { k: "Giá vào", v: fmtNum(row.entryPrice, 2), c: "var(--tm-text-value)" },
          { k: "Giá ra", v: fmtNum(row.exitPrice, 2), c: "var(--tm-text-value)" },
          { k: "Lý do đóng", v: row.reason, c: "var(--tm-text-mute)" },
        ].map((cell) => (
          <div key={cell.k} className="tm-kpi">
            <div className="tm-kpi__k">{cell.k}</div>
            <div className="tm-kpi__v tm-kpi__v--sm" style={{ color: cell.c }}>
              {cell.v}
            </div>
          </div>
        ))}
      </div>

      <form {...form} className="f4-modal__section" style={{ borderBottom: "none" }}>
        <label className="f4-modal__section-title" htmlFor="closed-exit-note">
          Ghi chú sau lệnh
        </label>
        <input type="hidden" name="tradeId" value={row.id} />
        <textarea
          id="closed-exit-note"
          className="tm-input"
          name="exitNote"
          defaultValue={exitNote}
          // Lưu xong thì ô về giá trị mới của máy chủ; gõ thêm lúc này sẽ mất.
          readOnly={pending}
          rows={4}
          style={{ height: "auto", padding: 8, resize: "vertical" }}
        />
        <ActionFeedback state={state} />
        {state?.success ? (
          <div className="tm-note" style={{ marginTop: 8 }}>
            {state.message}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 9 }}>
          <button type="submit" className="tm-btn tm-btn--primary" disabled={pending}>
            {pending ? "Đang lưu…" : "Lưu ghi chú"}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}
