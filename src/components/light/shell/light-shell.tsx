import Link from "next/link";
import { Suspense } from "react";
import { AccountMenu } from "./account-menu";
import { LightNav } from "./light-nav";
import { RiskLockChip } from "./risk-lock-chip";
import { SymbolSearch } from "./symbol-search";
import { ThemeToggle } from "./theme-toggle";

/** Dấu thương hiệu, dùng ở thanh bên (máy tính) và thanh trên (≤ 640px). */
function Brand({ className }: { className: string }) {
  return (
    <Link href="/dashboard" className={className} aria-label="TradeLog — Hôm nay">
      <span className="lt-brand__mark" aria-hidden="true">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 17l6-6 4 4 8-8" />
        </svg>
      </span>
      <span className="lt-brand__name">TradeLog</span>
    </Link>
  );
}

/**
 * Khung của giao diện nhẹ: thanh bên tối (thương hiệu · các mục) và cột nội
 * dung có thanh trên dính (tìm mã · khoá rủi ro · tài khoản). 641–1100px thanh
 * bên thu thành dải biểu tượng. ≤ 640px thanh bên biến mất: thương hiệu lên
 * thanh trên, 5 mục chính thành thanh đáy cố định.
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
      <aside className="lt-rail">
        <Brand className="lt-brand lt-brand--side" />
        {/* usePathname là dữ liệu lúc chạy: phải nằm trong Suspense (Cache Components). */}
        <Suspense fallback={<nav className="lt-nav" aria-label="Điều hướng chính" />}>
          <LightNav />
        </Suspense>
        <p className="lt-rail__note">Chỉ ghi sổ lệnh. App không gửi lệnh tới broker.</p>
      </aside>
      <div className="lt-body">
        <header className="lt-top">
          <div className="lt-top__in">
            <Brand className="lt-brand lt-brand--top" />
            <Suspense fallback={null}>
              <SymbolSearch />
            </Suspense>
            <div className="lt-top__end">
              <ThemeToggle />
              <Suspense fallback={null}>
                <RiskLockChip />
              </Suspense>
              {/* ≤ 640px: menu ẩn, Đăng xuất nằm trong màn Cài đặt (SignOutCard). */}
              <AccountMenu email={email} />
            </div>
          </div>
        </header>
        <main id="main-content" tabIndex={-1} className="lt-main">
          {children}
        </main>
      </div>
    </div>
  );
}
