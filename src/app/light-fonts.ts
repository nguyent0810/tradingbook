import { Be_Vietnam_Pro, JetBrains_Mono } from "next/font/google";

/**
 * Giao diện nhẹ: Be Vietnam Pro cho chữ (thiết kế cho tiếng Việt, dấu không
 * chạm dòng trên) và JetBrains Mono cho số liệu (lớp `.lt-num`, biến
 * `--lt-mono`) để giá, khối lượng và R thẳng cột trong bảng.
 */
export const beVietnamPro = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-be-vietnam",
  display: "swap",
});

export const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin", "vietnamese"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const lightFontClass = `${beVietnamPro.variable} ${jetBrainsMono.variable}`;
