import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/app/actions/tiktok", () => ({ disconnectTikTok: vi.fn() }));

import { TikTokSide } from "./tiktok-side";

const ACCOUNT = { displayName: "Kênh mẫu", connectedLabel: "01/12/2026 10:00" };
const POST = {
  id: "p1",
  title: "Nhật ký tuần 51",
  privacyLevel: "SELF_ONLY",
  status: "FAILED",
  failReason: "spam_risk",
  createdAt: "2026-12-20T03:00:00.000Z",
};

describe("TikTokSide", () => {
  it("không có bài thì nói rõ, vẫn có nút ngắt kết nối", () => {
    const html = renderToStaticMarkup(<TikTokSide posts={[]} account={ACCOUNT} />);
    expect(html).toContain("Chưa có bài đăng nào.");
    expect(html).toContain('data-testid="tiktok-disconnect"');
    expect(html).toContain("Đang kết nối với Kênh mẫu.");
  });

  it("bài thất bại hiện trạng thái bằng chữ, chế độ hiển thị và lý do", () => {
    const html = renderToStaticMarkup(<TikTokSide posts={[POST]} account={ACCOUNT} />);
    expect(html).toContain("Nhật ký tuần 51");
    expect(html).toContain("Thất bại");
    expect(html).toContain("Chỉ mình tôi");
    expect(html).toContain("TikTok từ chối bài đăng vì rủi ro spam.");
  });

  it("bài không có tiêu đề vẫn có chữ thay thế", () => {
    const html = renderToStaticMarkup(<TikTokSide posts={[{ ...POST, title: "" }]} account={ACCOUNT} />);
    expect(html).toContain("(không có tiêu đề)");
  });
});
