"use client";

import { useActionState, useLayoutEffect, useState } from "react";
import { createApiKeyAction, revokeApiKeyAction, type ApiKeyState } from "@/app/actions/api-keys";
import { useKeepInput, useRevealResult } from "@/components/forms/use-keep-input";
import type { ApiKeyView } from "@/lib/api-keys";
import { fmtSessionStamp } from "@/lib/format/vn";

/**
 * Khoá API cá nhân cho công cụ dòng lệnh `tradelog`. Khoá chỉ hiện đúng một
 * lần ngay sau khi tạo; máy chủ chỉ giữ bản băm.
 */
export function ApiKeysCard({ keys, max }: { keys: ApiKeyView[]; max: number }) {
  // Khoá đầy đủ để riêng, KHÔNG nằm trong kết quả của action: kết quả đó sống theo
  // trang (Next giữ trang cũ ẩn) và được gửi ngược lên máy chủ ở lần gọi sau.
  const [newKey, setNewKey] = useState<string | null>(null);
  const [state, formAction, pending] = useActionState<ApiKeyState, FormData>(async (prev, data) => {
    const result = await createApiKeyAction(prev, data);
    setNewKey(result?.key ?? null);
    return result && { success: result.success, message: result.message };
  }, undefined);
  // Khoá chỉ thấy được một lần, nên không để nó nằm ngoài màn hình.
  const keyRef = useRevealResult<HTMLDivElement>(newKey);
  const errorRef = useRevealResult<HTMLDivElement>(state);
  // Rời trang thì quên khoá: dọn dẹp chạy cả khi trang bị ẩn lẫn khi bị gỡ.
  useLayoutEffect(() => () => setNewKey(null), []);
  const form = useKeepInput(state, formAction);
  const full = keys.length >= max;

  return (
    <section className="lt-card" aria-labelledby="lt-st-apikeys" data-testid="settings-api-keys">
      <div>
        <h2 id="lt-st-apikeys" className="lt-card__title">
          Khoá API
        </h2>
        <div className="lt-card__sub">
          Dùng cho công cụ dòng lệnh <code>tradelog</code> để đăng video từ máy của bạn. Ai có khoá
          đều đăng được lên tài khoản TikTok bạn đã kết nối, nên hãy giữ kín và thu hồi khi không dùng.
        </div>
      </div>

      {newKey ? (
        <div ref={keyRef} className="lt-st-ok" role="status">
          <div>Đã tạo khoá. Hãy sao chép ngay — khoá sẽ không hiện lại.</div>
          <code className="lt-st-key" data-testid="settings-api-key-value">
            {newKey}
          </code>
        </div>
      ) : null}
      {state && !state.success && state.message ? (
        <div ref={errorRef} className="lt-banner lt-banner--error" role="alert">
          {state.message}
        </div>
      ) : null}

      {keys.length > 0 ? (
        <ul className="lt-st-keys">
          {keys.map((k) => (
            <li key={k.id}>
              <div>
                <div className="lt-st-keys__name">{k.name}</div>
                <div className="lt-note">
                  <code>{k.prefix}…</code> · tạo {fmtSessionStamp(new Date(k.createdAt))} ·{" "}
                  {k.lastUsedAt ? `dùng gần nhất ${fmtSessionStamp(new Date(k.lastUsedAt))}` : "chưa dùng"}
                </div>
              </div>
              <form action={revokeApiKeyAction}>
                <input type="hidden" name="id" value={k.id} />
                <button type="submit" className="lt-btn" aria-label={`Thu hồi khoá ${k.name}`}>
                  Thu hồi
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lt-note">Chưa có khoá nào.</p>
      )}

      <form {...form} className="lt-st-form">
        <div className="lt-st-stack">
          <label htmlFor="lt-st-apikey-name" className="lt-st-label">
            Tên khoá mới
          </label>
          <input
            id="lt-st-apikey-name"
            className="lt-st-text"
            type="text"
            name="name"
            maxLength={60}
            placeholder="ví dụ: Máy tính ở nhà"
            disabled={full}
            readOnly={pending}
          />
        </div>
        <div className="lt-actions">
          <button type="submit" className="lt-btn lt-btn--primary" disabled={pending || full}>
            {pending ? "Đang tạo…" : "Tạo khoá"}
          </button>
        </div>
        {full ? <p className="lt-note">Đã đạt tối đa {max} khoá. Thu hồi một khoá để tạo khoá mới.</p> : null}
      </form>
    </section>
  );
}
