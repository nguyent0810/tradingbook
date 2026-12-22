import { Suspense } from "react";
import { getSession } from "@/lib/session";
import { redirect } from "next/navigation";
import { lightFontClass } from "@/app/light-fonts";
import "@/styles/light.css";
import "@/styles/light-auth.css";

/** Session check là Request-time API (cookies()) — tách riêng để bọc `<Suspense>`. */
async function AuthGate({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (session) {
    redirect("/dashboard");
  }
  return <>{children}</>;
}

/**
 * Màn đăng nhập / đăng ký dùng token của giao diện nhẹ (`.lt-root`) nhưng không
 * có khung thanh bên: `.lt-auth` đổi lưới của `.lt-root` thành một khối đơn.
 */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`lt-root lt-auth ${lightFontClass}`}>
      <Suspense fallback={<div className="lt-auth__split" aria-busy="true" />}>
        <AuthGate>{children}</AuthGate>
      </Suspense>
    </div>
  );
}
