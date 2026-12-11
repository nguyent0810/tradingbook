import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/app/actions/auth";
import { LightNav } from "./light-nav";
import { SymbolSearch } from "./symbol-search";

/**
 * Khung của giao diện nhẹ: một thanh trên cùng (thương hiệu · 4 mục · tìm mã ·
 * đăng xuất) và vùng nội dung căn giữa. ≤ 640px thanh trên còn một hàng
 * (thương hiệu · nút tìm), 4 mục thành thanh đáy cố định. Không băng giá, không dòng lệnh, không
 * thanh trạng thái — những thứ đó là của giao diện terminal, các màn chưa
 * chuyển mặc skin sáng qua `light-skin.css`.
 */
export function LightShell({
  email,
  className,
  children,
}: {
  email: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <div className={`lt-root ${className}`}>
      <a href="#main-content" className="lt-skip">
        Bỏ qua tới nội dung
      </a>
      <header className="lt-top">
        <div className="lt-top__in">
          <Link href="/dashboard" className="lt-brand" aria-label="TradeLog — Hôm nay">
            <span className="lt-brand__mark" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 17l6-6 4 4 8-8" />
              </svg>
            </span>
            TradeLog
          </Link>
          {/* usePathname là dữ liệu lúc chạy: phải nằm trong Suspense (Cache Components). */}
          <Suspense fallback={<nav className="lt-nav" aria-label="Điều hướng chính" />}>
            <LightNav />
          </Suspense>
          <div className="lt-top__end">
            <SymbolSearch />
            {/* ≤ 640px: email ẩn, Đăng xuất chuyển vào màn Cài đặt (SignOutCard). */}
            <span className="lt-top__email" title={email}>
              {email}
            </span>
            <form action={logout} className="lt-top__signout">
              <button type="submit" className="lt-btn lt-btn--ghost" data-testid="nav-signout">
                Đăng xuất
              </button>
            </form>
          </div>
        </div>
      </header>
      <main id="main-content" tabIndex={-1} className="lt-main">
        {children}
      </main>
    </div>
  );
}
