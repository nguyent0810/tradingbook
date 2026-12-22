import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getTikTokConfig, isUploadStorageConfigured } from "@/lib/tiktok/config";
import { loadRecentPosts } from "@/lib/tiktok/posts";
import { TikTokPostForm } from "@/components/light/tiktok/post-form";
import { TikTokSide } from "@/components/light/tiktok/tiktok-side";
import { apiErrorLabel } from "@/components/light/tiktok/labels";
import { fmtSessionStamp } from "@/lib/format/vn";
import "@/styles/light-settings.css";
import "@/styles/light-tiktok.css";

export const metadata: Metadata = {
  title: "Đăng video — TradeLog",
  description: "Đăng video của bạn lên tài khoản TikTok đã kết nối.",
};

type Search = Promise<{ error?: string; connected?: string }>;

function Skeleton() {
  return (
    <div className="lt-page" aria-busy="true">
      <div style={{ height: 40, width: 220, borderRadius: 8, background: "var(--lt-line)" }} />
      <div style={{ height: 320, borderRadius: 8, background: "var(--lt-line)" }} />
    </div>
  );
}

async function Content({ searchParams }: { searchParams: Search }) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { error, connected } = await searchParams;

  const configured = getTikTokConfig() !== null && isUploadStorageConfigured();
  const account = await prisma.tikTokAccount.findUnique({
    where: { userId: session.userId },
    select: { displayName: true, createdAt: true },
  });
  const posts = account ? await loadRecentPosts(session.userId) : [];

  return (
    <div className="lt-page" data-testid="tiktok-page">
      <div>
        <div className="lt-head__kicker">Chia sẻ</div>
        <h1 className="lt-head__title">Đăng video lên TikTok</h1>
      </div>

      {error ? (
        <div className="lt-banner lt-banner--error" role="alert">
          {apiErrorLabel(error)}
        </div>
      ) : null}
      {connected && account ? (
        <div className="lt-st-ok" role="status">
          Đã kết nối tài khoản TikTok.
        </div>
      ) : null}

      {!configured ? (
        <section className="lt-card">
          <div className="lt-banner" role="status">
            <strong>Tính năng chưa sẵn sàng</strong>
            Máy chủ chưa được cấu hình khoá TikTok và kho lưu video.
          </div>
        </section>
      ) : !account ? (
        <section className="lt-card lt-tk-connect" aria-labelledby="lt-tk-connect">
          <h2 id="lt-tk-connect" className="lt-card__title">
            Kết nối tài khoản TikTok
          </h2>
          <p className="lt-lead" style={{ fontSize: 15 }}>
            Quay video nhật ký giao dịch, bài học rút ra hay phân tích của bạn, rồi đăng thẳng lên
            TikTok từ đây. Bạn xem trước video, tự chọn ai được xem và tự bấm đăng từng bài.
          </p>
          <p className="lt-note">
            TradeLog chỉ xin quyền xem tên hiển thị và đăng video bạn chọn. Ứng dụng không tự đăng,
            không chèn logo hay chữ quảng cáo vào video, và bạn ngắt kết nối được bất cứ lúc nào.
          </p>
          <div className="lt-actions" style={{ marginTop: 12 }}>
            {/* Thẻ <a> thường: đây là chuyển hướng sang TikTok, không được prefetch. */}
            <a className="lt-btn lt-btn--primary" href="/api/tiktok/connect" data-testid="tiktok-connect">
              Kết nối TikTok
            </a>
          </div>
        </section>
      ) : (
        <div className="lt-tk-layout">
          <TikTokPostForm userId={session.userId} />

          <TikTokSide
            posts={posts}
            account={{ displayName: account.displayName, connectedLabel: fmtSessionStamp(account.createdAt) }}
          />
        </div>
      )}
    </div>
  );
}

export default function TikTokPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Skeleton />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}
