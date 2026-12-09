import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { lightFontClass } from "@/app/light-fonts";
import { LightShell } from "@/components/light/shell/light-shell";
import { FocusMainOnRouteChange } from "@/components/focus-main-on-route-change";
import "@/styles/light.css";

/**
 * Nhóm route giao diện nhẹ. Các màn được chuyển dần từ `(dashboard)` (terminal)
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
