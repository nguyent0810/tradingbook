/**
 * Khoá mọi ô của một form trong lúc đang gửi: gõ thêm lúc này sẽ mất khi lưu xong.
 * Không vẽ gì (`display: contents`), nên bố cục của form giữ nguyên. Đi cùng
 * `useKeepInput(..., { pending })`: hook đọc dữ liệu trước khi form khoá và trả
 * tiêu điểm về sau đó.
 */
export function FormLock({ pending, children }: { pending: boolean; children: React.ReactNode }) {
  return (
    <fieldset disabled={pending} style={{ display: "contents" }}>
      {children}
    </fieldset>
  );
}
