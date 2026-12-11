import type { Viewport } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { lightFontClass } from "@/app/light-fonts";
import { LightShell } from "@/components/light/shell/light-shell";
import { FocusMainOnRouteChange } from "@/components/focus-main-on-route-change";
import "@/styles/terminal.css";
import "@/styles/light.css";
import "@/styles/light-skin.css";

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
  return (
    <Suspense fallback={<div className={`lt-root ${lightFontClass}`} aria-busy="true" />}>
      <FocusMainOnRouteChange targetId="main-content" />
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  );
}
