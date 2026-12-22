import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Chế độ tối chỉ gán lại biến (light-dark.css). Điều đó chỉ đúng khi mọi màu
 * của giao diện nhẹ đi qua biến: một mã màu viết cứng trong quy tắc sẽ đứng yên
 * khi đổi chế độ. Test này chặn màu viết cứng mới.
 */
const STYLES_DIR = join(process.cwd(), "src", "styles");
const COMPONENTS_DIR = join(process.cwd(), "src", "components", "light");

/** Màn đăng nhập không có chế độ tối (ngoài lớp bọc .lt-theme). */
const CSS_EXEMPT = new Set(["light-auth.css"]);
/** auth: màn đăng nhập. states: bảng tài liệu liệt kê mã màu token terminal. */
const TSX_EXEMPT_DIRS = new Set(["auth", "states"]);

const COLOR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)\(/;
const CUSTOM_PROPERTY = /^\s*--[\w-]+\s*:/;

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

function lightCssFiles(): string[] {
  return readdirSync(STYLES_DIR).filter((f) => /^light.*\.css$/.test(f) && !CSS_EXEMPT.has(f));
}

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return TSX_EXEMPT_DIRS.has(entry.name) ? [] : tsxFiles(full);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [full] : [];
  });
}

describe("màu của giao diện nhẹ đi qua lớp biến", () => {
  it("có tệp để kiểm", () => {
    expect(lightCssFiles().length).toBeGreaterThan(5);
    expect(tsxFiles(COMPONENTS_DIR).length).toBeGreaterThan(5);
  });

  it("light*.css: mã màu chỉ xuất hiện trong khai báo biến (--ten: …)", () => {
    const offenders: string[] = [];
    for (const file of lightCssFiles()) {
      const lines = stripComments(readFileSync(join(STYLES_DIR, file), "utf8")).split("\n");
      lines.forEach((line, i) => {
        if (COLOR_LITERAL.test(line) && !CUSTOM_PROPERTY.test(line)) {
          offenders.push(`${file}:${i + 1}: ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });

  it("light-dark.css chỉ gán lại biến, không ghi đè quy tắc nào", () => {
    const css = stripComments(readFileSync(join(STYLES_DIR, "light-dark.css"), "utf8"));
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].map((m) => m[1].trim());
    expect(selectors).toEqual(['.lt-theme[data-theme="dark"] .lt-root']);
    const declarations = css
      .slice(css.indexOf("{") + 1, css.lastIndexOf("}"))
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean);
    const notVariables = declarations.filter((d) => !/^(--[\w-]+|color-scheme)\s*:/.test(d));
    expect(notVariables).toEqual([]);
  });

  it("thành phần .tsx không viết cứng mã màu", () => {
    const offenders: string[] = [];
    for (const file of tsxFiles(COMPONENTS_DIR)) {
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/["'`]#[0-9a-fA-F]{3,8}["'`]/.test(line) || /\brgba?\(/.test(line)) {
            offenders.push(`${file.slice(COMPONENTS_DIR.length + 1)}:${i + 1}: ${line.trim()}`);
          }
        });
    }
    expect(offenders).toEqual([]);
  });
});

describe("nút vô hiệu không dựa vào opacity", () => {
  // Làm mờ nút chính bằng opacity cho ra nút xám chữ tối ở chế độ tối: trông
  // như nút thường và chữ chỉ còn khoảng 3:1. Trạng thái vô hiệu phải tự đặt
  // nền, chữ và viền.
  type Rule = { file: string; selector: string; body: string };

  function rules(files: string[]): Rule[] {
    return files.flatMap((file) => {
      const css = stripComments(readFileSync(join(STYLES_DIR, file), "utf8"));
      return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
        file,
        selector: m[1].trim(),
        body: m[2],
      }));
    });
  }

  /** Mọi quy tắc `:disabled` nhắm vào một nút của giao diện nhẹ (trừ màn đăng nhập). */
  const disabledButtonRules = rules(lightCssFiles()).filter(
    (r) => /:disabled/.test(r.selector) && /\.(lt-btn|lt-st-btn|tm-btn)\b/.test(r.selector),
  );

  it("`.lt-btn:disabled` chỉ định nghĩa ở light.css, tự đặt nền và chữ", () => {
    const own = disabledButtonRules.filter((r) => /\.lt-btn\b/.test(r.selector));
    expect(own.length).toBeGreaterThan(0);
    expect(own.map((r) => r.file).every((f) => f === "light.css")).toBe(true);
    expect(own.some((r) => /background:\s*var\(--lt-sunken\)/.test(r.body))).toBe(true);
    expect(own.some((r) => /color:\s*var\(--lt-muted\)/.test(r.body))).toBe(true);
  });

  it("không quy tắc nút vô hiệu nào làm mờ, kể cả nút xoá tài khoản", () => {
    const dimmed = disabledButtonRules.filter((r) => /opacity\s*:\s*0?\.\d/.test(r.body));
    expect(dimmed.map((r) => `${r.file}: ${r.selector}`)).toEqual([]);
  });

  it("nút vô hiệu trong hộp thoại huỷ opacity của terminal.css", () => {
    const modal = disabledButtonRules.filter((r) => /\.tm-modal \.tm-btn:disabled$/.test(r.selector));
    expect(modal).toHaveLength(1);
    expect(modal[0].body).toMatch(/opacity:\s*1\b/);
    expect(modal[0].body).toMatch(/color:\s*var\(--lt-muted\)/);
  });

  it("màn đăng nhập đứng ngoài: nút gửi giữ kiểu riêng của light-auth.css", () => {
    // Mọi bộ chọn `.lt-btn…:disabled` phải loại `.lt-auth__submit`, nếu không
    // nút gửi (có cả lớp lt-btn) sẽ đổi màu trong lúc chờ đăng nhập.
    const selectors = disabledButtonRules
      .filter((r) => /\.lt-btn\b/.test(r.selector))
      .flatMap((r) => r.selector.split(",").map((s) => s.trim()));
    expect(selectors.filter((s) => !s.includes(":not(.lt-auth__submit)"))).toEqual([]);

    const auth = rules(["light-auth.css"]).filter((r) => r.selector === ".lt-auth__submit:disabled");
    expect(auth).toHaveLength(1);
    expect(auth[0].body).toMatch(/opacity:\s*0\.6/);
  });
});
