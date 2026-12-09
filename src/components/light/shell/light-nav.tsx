"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Bốn mục dùng hằng ngày. Các màn khác (chi tiết mã, trạng thái…) mở từ ngữ cảnh. */
export const LIGHT_NAV = [
  { href: "/dashboard", label: "Hôm nay" },
  { href: "/setups", label: "Thiết lập" },
  { href: "/book", label: "Sổ lệnh" },
  { href: "/settings", label: "Cài đặt" },
] as const;

export function LightNav() {
  const pathname = usePathname() ?? "";
  return (
    <nav className="lt-nav" aria-label="Điều hướng chính">
      {LIGHT_NAV.map((item) => {
        const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined}>
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
