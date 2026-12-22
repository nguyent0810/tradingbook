import { disconnectTikTok } from "@/app/actions/tiktok";
import type { PrivacyLevel } from "@/lib/tiktok/api";
import type { PostView } from "@/lib/tiktok/posts";
import { fmtSessionStamp } from "@/lib/format/vn";
import { PRIVACY_LABEL, failReasonLabel, statusLabel } from "./labels";

/**
 * Cột phải của màn Đăng video: bài đăng gần đây và thẻ kết nối. Chỉ là lớp
 * trình bày — trang nạp dữ liệu; ngắt kết nối vẫn là server action cũ.
 */
export function TikTokSide({
  posts,
  account,
}: {
  posts: PostView[];
  account: { displayName: string | null; connectedLabel: string };
}) {
  return (
    <div className="lt-tk-stack">
      <section className="lt-card lt-card--flush" aria-labelledby="lt-tk-recent">
        <div className="lt-card__head">
          <h2 id="lt-tk-recent" className="lt-card__title">
            Bài đăng gần đây
          </h2>
        </div>
        {posts.length === 0 ? (
          <div className="lt-empty">Chưa có bài đăng nào.</div>
        ) : (
          <ul className="lt-tk-posts">
            {posts.map((p) => {
              const s = statusLabel(p.status);
              const reason = failReasonLabel(p.failReason);
              return (
                <li key={p.id}>
                  <div className="lt-tk-posts__top">
                    <span className="lt-tk-posts__title">{p.title || "(không có tiêu đề)"}</span>
                    <span className={`lt-pill lt-pill--${s.tone}`}>{s.text}</span>
                  </div>
                  <span className="lt-note">
                    {PRIVACY_LABEL[p.privacyLevel as PrivacyLevel] ?? p.privacyLevel} ·{" "}
                    {fmtSessionStamp(new Date(p.createdAt))}
                  </span>
                  {reason ? <span className="lt-note lt-tk-posts__reason">{reason}</span> : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="lt-card" aria-labelledby="lt-tk-conn">
        <h2 id="lt-tk-conn" className="lt-card__title">
          Kết nối
        </h2>
        <p className="lt-note">
          {account.displayName ? `Đang kết nối với ${account.displayName}. ` : ""}
          Kết nối từ {account.connectedLabel}. Ngắt kết nối sẽ thu hồi quyền của TradeLog trên TikTok
          và xoá khoá truy cập đang lưu.
        </p>
        <form action={disconnectTikTok} style={{ marginTop: 12 }}>
          <button type="submit" className="lt-btn" data-testid="tiktok-disconnect">
            Ngắt kết nối TikTok
          </button>
        </form>
      </section>
    </div>
  );
}
