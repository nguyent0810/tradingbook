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
  function disabledButtonRules(selector: RegExp): string[] {
    return lightCssFiles().flatMap((file) => {
      const css = stripComments(readFileSync(join(STYLES_DIR, file), "utf8"));
      return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((m) => selector.test(m[1]))
        .map((m) => `${file}: ${m[1].trim()} {${m[2]}}`);
    });
  }

  it("`.lt-btn:disabled` chỉ có một nơi định nghĩa và không làm mờ", () => {
    const rules = disabledButtonRules(/\.lt-btn(--\w+)?:disabled/);
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.startsWith("light.css:"))).toBe(true);
    expect(rules.filter((r) => /opacity\s*:\s*0?\./.test(r))).toEqual([]);
    expect(rules.some((r) => /background:\s*var\(--lt-sunken\)/.test(r))).toBe(true);
    expect(rules.some((r) => /color:\s*var\(--lt-muted\)/.test(r))).toBe(true);
  });

  it("nút vô hiệu trong hộp thoại huỷ opacity của terminal.css", () => {
    const rules = disabledButtonRules(/\.tm-modal \.tm-btn:disabled\s*$/);
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatch(/opacity:\s*1\b/);
    expect(rules[0]).toMatch(/color:\s*var\(--lt-muted\)/);
  });
});
