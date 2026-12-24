// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { F3ViewModel } from "@/lib/paper-lab/terminal/f3-view-model";
import { ArenaScreen } from "./arena-screen";

const MODEL: F3ViewModel = {
  disclaimer: { agentCount: 1, decisionCount: 31, battleCount: 0 },
  agents: [
    {
      rank: 1,
      agentId: "kien-nhan",
      name: "Kiên nhẫn",
      agentClass: "AI",
      classLabel: "LLM",
      classColor: "var(--tm-ceil)",
      tradeCount: 18,
      winRatePct: 55.6,
      sharpeLike: 1.24,
      pnlPct: 6.42,
      maxDrawdownPct: 3.8,
      navSparkline: [100, 101, 103, 106],
    },
  ],
  agentsEmptyReason: null,
  battles: [],
  battleDetails: {},
  battlesEmptyReason: null,
  hof: [],
  hofEmptyReason: null,
  humanLog: [],
  humanLogEmptyReason: null,
};

beforeAll(() => {
  // jsdom chưa có showModal/close của <dialog>.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.removeAttribute("open");
  };
});
afterEach(cleanup);

/** Khối khai báo của một bộ chọn trong CSS của Đấu trường. */
function rule(selector: string): string {
  const css = readFileSync(join(process.cwd(), "src/styles/light-paper-lab.css"), "utf8");
  const at = css.indexOf(`\n${selector} {`);
  expect(at, `thiếu luật ${selector}`).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf("}", at));
}

describe("Biểu đồ NAV trong ngăn tác tử", () => {
  it("nằm trong khung riêng, không là con trực tiếp của thân ngăn (cột flex)", () => {
    render(<ArenaScreen model={MODEL} loadError={null} stale={null} />);
    fireEvent.click(screen.getAllByRole("button", { name: /Kiên nhẫn/ })[0]);
    const frame = screen.getByTestId("arena-agent-navchart");
    const svg = frame.querySelector("svg");
    expect(svg).not.toBeNull();
    expect(svg!.parentElement).toBe(frame);
    // 420×120 là hệ toạ độ của hình; bề ngang thật do CSS quyết định.
    expect(svg!.getAttribute("viewBox")).toBe("0 0 420 120");
  });

  it("khung không co lại, và hình co theo bề ngang ngăn", () => {
    expect(rule(".lt-pl-navchart")).toMatch(/flex:\s*none/);
    const svg = rule(".lt-pl-navchart > svg");
    expect(svg).toMatch(/width:\s*100%/);
    expect(svg).toMatch(/max-width:\s*420px/);
    expect(svg).toMatch(/height:\s*auto/);
  });
});
