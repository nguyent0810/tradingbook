"use client";

import { useEffect } from "react";

/** Ranh giới lỗi cho nhóm màn giao diện nhẹ. */
export default function LightError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[light] route error:", error);
  }, [error]);

  return (
    <div className="lt-page">
      <div className="lt-banner lt-banner--error" role="alert">
        <strong>Không dựng được màn này</strong>
        Dữ liệu không bị ảnh hưởng. Thử tải lại; nếu vẫn lỗi, mã bên dưới dùng để tra log.
        <code>{error.digest ?? error.message}</code>
      </div>
      <div>
        <button type="button" className="lt-btn lt-btn--primary" onClick={reset}>
          Tải lại
        </button>
      </div>
    </div>
  );
}
