import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

function rule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? "";
}

describe("card styles", () => {
  it("keeps status and explore cards shadow-free", () => {
    const status = readFileSync("src/portal/styles/status-view.css", "utf8");
    const explore = readFileSync("src/portal/styles/explore.css", "utf8");
    for (const [css, selector] of [
      [status, ".ouchi-status-card"],
      [status, ".ouchi-status-card:hover"],
      [status, ".ouchi-status-card.is-selected"],
      [explore, ".ouchi-explore-card"],
      [explore, ".ouchi-explore-card:hover"],
      [explore, ".ouchi-explore-card.is-selected"],
    ] as const) {
      expect(rule(css, selector)).not.toContain("box-shadow");
    }
  });
});
