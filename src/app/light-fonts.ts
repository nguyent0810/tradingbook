import { Be_Vietnam_Pro } from "next/font/google";

/**
 * Giao diện nhẹ (thay giao diện terminal theo từng màn): một họ chữ duy nhất,
 * Be Vietnam Pro — thiết kế cho tiếng Việt, dấu không chạm dòng trên. Số liệu
 * dùng `font-variant-numeric: tabular-nums` (lớp `.lt-num`), không cần font mono.
 */
export const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

export const lightFontClass = beVietnamPro.variable;
