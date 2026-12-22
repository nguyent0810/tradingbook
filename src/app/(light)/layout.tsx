import type { Viewport } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { lightFontClass } from "@/app/light-fonts";
import { LightShell } from "@/components/light/shell/light-shell";
import { THEME_BOOT_SCRIPT } from "@/components/light/shell/theme";
import { ThemeSync } from "@/components/light/shell/theme-toggle";
import { FocusMainOnRouteChange } from "@/components/focus-main-on-route-change";
import "@/styles/terminal.css";
import "@/styles/light.css";
import "@/styles/light-skin.css";
import "@/styles/light-dark.css";

/**
 * `viewport-fit=cover` để `env(safe-area-inset-bottom)` có giá trị: thanh đáy
 * di động (≤ 640px) chừa chỗ cho thanh cử chỉ của máy.
 */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/**
 * Nhóm route giao diện nhẹ. Mọi màn đăng nhập nằm ở đây (trước là `(dashboard)` terminal)
 * sang đây — URL không đổi, chỉ đổi khung và lớp trình bày.
 */
async function AuthenticatedShell({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }
  return (
    <LightShell email={session.email} className={lightFontClass}>
      {children}
    </LightShell>
  );
}

export default function LightLayout({ children }: { children: React.ReactNode }) {
  // `.lt-theme` mang thuộc tính data-theme. Thẻ <script> đứng đầu, ngoài Suspense:
  // trình duyệt chạy nó trước khi vẽ cả khung chờ lẫn khung thật, nên không nháy
  // sáng. Thuộc tính do script đặt nên React không biết: suppressHydrationWarning.
  return (
    <div className="lt-theme" suppressHydrationWarning>
      <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
      <ThemeSync />
      <Suspense fallback={<div className={`lt-root ${lightFontClass}`} aria-busy="true" />}>
        <FocusMainOnRouteChange targetId="main-content" />
        <AuthenticatedShell>{children}</AuthenticatedShell>
      </Suspense>
    </div>
  );
}
