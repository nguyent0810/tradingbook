"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Năm mục dùng hằng ngày. Các màn khác (chi tiết mã, trạng thái…) mở từ ngữ cảnh. */
export const LIGHT_NAV = [
  { href: "/dashboard", label: "Hôm nay", icon: "today" },
  { href: "/setups", label: "Thiết lập", icon: "setups" },
  { href: "/book", label: "Sổ lệnh", icon: "book" },
  { href: "/tiktok", label: "Đăng video", icon: "share" },
  { href: "/settings", label: "Cài đặt", icon: "settings" },
] as const;

/** Mục phụ: chỉ có ở thanh bên (> 640px); thanh đáy di động giữ đúng 5 mục chính. */
export const LIGHT_NAV_MORE = [{ href: "/paper-lab", label: "Đấu trường mô phỏng", icon: "arena" }] as const;

type NavIcon = (typeof LIGHT_NAV)[number]["icon"] | (typeof LIGHT_NAV_MORE)[number]["icon"];

/** Biểu tượng nét 24px, luôn đi kèm nhãn chữ (dải biểu tượng 641–1100px ẩn chữ bằng mắt, không ẩn với trình đọc màn hình). */
const ICON_PATHS: Record<NavIcon, React.ReactNode> = {
  today: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V21h14V9.5" />
    </>
  ),
  setups: (
    <>
      <circle cx="12" cy="12" r="8" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  book: (
    <>
      <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z" />
      <path d="M9 9h6M9 13h6" />
    </>
  ),
  share: (
    <>
      <rect x="3" y="6" width="13" height="12" rx="2" />
      <path d="m16 10 5-3v10l-5-3" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </>
  ),
  arena: (
    <>
      <path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" />
      <path d="M7.5 15h9" />
    </>
  ),
};

export function isNavActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function NavIconSvg({ icon }: { icon: NavIcon }) {
  return (
    <svg
      className="lt-nav__icon"
      aria-hidden="true"
      focusable="false"
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {ICON_PATHS[icon]}
    </svg>
  );
}

export function LightNavView({ pathname }: { pathname: string }) {
  return (
    <nav className="lt-nav" aria-label="Điều hướng chính">
      {LIGHT_NAV.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={isNavActive(pathname, item.href) ? "page" : undefined}
        >
          <NavIconSvg icon={item.icon} />
          <span>{item.label}</span>
        </Link>
      ))}
      {LIGHT_NAV_MORE.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          className="lt-nav__more"
          aria-current={isNavActive(pathname, item.href) ? "page" : undefined}
        >
          <NavIconSvg icon={item.icon} />
          <span>{item.label}</span>
        </Link>
      ))}
    </nav>
  );
}

/**
 * Trên máy tính là cột mục trong thanh bên; ≤ 640px CSS ghim nó thành thanh
 * đáy cố định và ẩn mục phụ (xem `.lt-nav` trong light.css). Một phần tử duy nhất nên chỉ
 * có một landmark "Điều hướng chính".
 */
export function LightNav() {
  const pathname = usePathname() ?? "";
  return <LightNavView pathname={pathname} />;
}
