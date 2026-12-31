import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ProjectSidebar } from "../src/portal/ProjectSidebar";

function renderSidebar(collapsed: boolean) {
  return render(
    <ProjectSidebar
      activeProjectId="1"
      activeView="explore"
      collapsed={collapsed}
      navEnabled
      onAdd={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onNavigate={vi.fn()}
      onSelect={vi.fn()}
      onToggleCollapsed={vi.fn()}
      projects={[
        {
          id: "1",
          name: "home",
          title: "うちのラボ",
          color: "#5b9bd6",
          properties: {},
        },
      ]}
      reportUnreadCount={3}
    />,
  );
}

describe("ProjectSidebar", () => {
  it.each([false, true])(
    "does not badge 探索 in the left nav (collapsed=%s)",
    (collapsed) => {
      renderSidebar(collapsed);
      const explore = collapsed
        ? screen.getByRole("button", { name: "探索" })
        : screen.getByRole("button", { name: /探索/ });
      expect(explore.querySelector(".ouchi-nav-badge")).toBeNull();
      // The report unread badge is a separate nav signal and stays.
      expect(document.querySelectorAll(".ouchi-nav-badge")).toHaveLength(1);
      expect(screen.getByText("3")).toBeTruthy();
    },
  );
});
