import type { Metadata } from "next";
import { AuthScreen } from "@/components/light/auth/auth-screen";
import { isDatabaseReachable } from "@/lib/terminal/db-reachable";

export const metadata: Metadata = {
  title: "Đăng nhập — TradeLog",
  description: "Đăng nhập để vào TradeLog.",
};

export default async function LoginPage() {
  return <AuthScreen mode="login" dbReachable={await isDatabaseReachable()} />;
}
