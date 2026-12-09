import "@/styles/light-paper-lab.css";

/**
 * Khung của các route con Đấu trường (ops, agents/[slug], battles/[id],
 * timeline/[sessionDate]) trong giao diện nhẹ.
 *
 * Các trang này vẫn dùng `PaperLabPanel` và bảng `paper-lab-*` cũ; lớp
 * `.lt-pl-legacy` (light-paper-lab.css) khai lại token `--pl-*`/`--text-*`
 * sang tông sáng và bỏ nền kính tối, nên chúng hiện đúng trong khung nhẹ mà
 * không phải viết lại từng trang.
 */
export function LegacyArenaShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="lt-pl-legacy" data-testid="paper-lab-command-shell">
      {children}
    </div>
  );
}
