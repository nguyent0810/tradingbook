"use client";

import { useEffect } from "react";

export default function PaperLabError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[paper-lab] route error:", error);
  }, [error]);

  return (
    <div className="lt-page">
      <div className="lt-banner lt-banner--error" role="alert">
        <strong>Không dựng được màn Đấu trường</strong>
        Dữ liệu mô phỏng không đổi. Thử tải lại; nếu vẫn lỗi, mã bên dưới dùng để tra log.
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
