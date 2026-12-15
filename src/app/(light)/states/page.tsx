import type { Metadata } from "next";
import { StatesScreen } from "@/components/light/states/states-screen";
import "@/styles/light-states.css";

export const metadata: Metadata = {
  title: "Trạng thái — TradeLog",
  description: "Trang tham chiếu nội bộ cho DEV/QA: trạng thái panel và token thiết kế.",
  robots: { index: false, follow: false },
};

/**
 * Trạng thái & token bàn giao — trang tham chiếu nội bộ cho DEV/QA, không phải
 * màn sản phẩm (bàn giao §4). Không có nav vào trang này; mở thẳng bằng /states.
 */
export default function StatesPage() {
  return <StatesScreen />;
}
