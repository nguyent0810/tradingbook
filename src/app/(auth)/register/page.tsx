import type { Metadata } from "next";
import { AuthScreen } from "@/components/light/auth/auth-screen";
import { isDatabaseReachable } from "@/lib/terminal/db-reachable";

export const metadata: Metadata = {
  title: "Đăng ký — TradeLog",
  description: "Tạo tài khoản TradeLog mới.",
};

export default async function RegisterPage() {
  return <AuthScreen mode="register" dbReachable={await isDatabaseReachable()} />;
}
