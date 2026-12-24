import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src/components/light");
/** Rộng hơn mức này thì không vừa thân ngăn trên màn 375px (còn 335px). */
const MAX_BARE_WIDTH = 330;
const FRAMES = ["lt-chartfit", "lt-pl-navchart"];

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx$/.test(name) && !/\.test\.tsx$/.test(name) ? [path] : [];
  });
}

describe("Biểu đồ rộng trong giao diện nhẹ", () => {
  it("mọi Sparkline rộng hơn 330px nằm trong khung co theo bề ngang", () => {
    const bare: string[] = [];
    let wide = 0;
    for (const file of sources(ROOT)) {
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/<Sparkline\b[\s\S]*?\/>/g)) {
        const width = Number(/width=\{(\d+)\}/.exec(m[0])?.[1] ?? 0);
        if (width <= MAX_BARE_WIDTH) continue;
        wide += 1;
        // Thẻ mở gần nhất phía trước phải là khung.
        const before = text.slice(0, m.index).trimEnd();
        const opener = before.slice(before.lastIndexOf("<"));
        if (!FRAMES.some((f) => opener.includes(f))) bare.push(`${file} (width ${width})`);
      }
    }
    // Ba biểu đồ: VN-Index (Hôm nay), đường vốn (Sổ lệnh), NAV tác tử (Đấu trường).
    expect(wide).toBe(3);
    expect(bare).toEqual([]);
  });

  it("khung không co, và hình không rộng hơn khung", () => {
    const css = readFileSync(join(process.cwd(), "src/styles/light.css"), "utf8");
    const rule = (selector: string) => {
      const at = css.indexOf(`\n${selector} {`);
      expect(at, `thiếu luật ${selector}`).toBeGreaterThan(-1);
      return css.slice(at, css.indexOf("}", at));
    };
    expect(rule(".lt-chartfit")).toMatch(/flex:\s*none/);
    expect(rule(".lt-chartfit > svg")).toMatch(/max-width:\s*100%/);
    expect(rule(".lt-chartfit > svg")).toMatch(/height:\s*auto/);
  });
});
