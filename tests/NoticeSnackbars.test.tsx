import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { NoticeSnackbars } from "../src/portal/NoticeSnackbars";
import type { NoticeViewData } from "../src/portal/apiClient";

const notice = (overrides: Partial<NoticeViewData>): NoticeViewData => ({
  id: 1,
  pluginId: 2,
  pluginName: "pochi",
  kind: "commit-succeeded",
  requestId: "req-abc",
  message: "台帳をコミットしました",
  receivedAt: "2026-12-08T11:00:00.000Z",
  ...overrides,
});

describe("NoticeSnackbars", () => {
  it("renders nothing without notices", () => {
    const { container } = render(
      <NoticeSnackbars notices={[]} onDismiss={() => {}} />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("shows the plugin name, message and request id", () => {
    render(<NoticeSnackbars notices={[notice({})]} onDismiss={() => {}} />);
    expect(screen.getByText("pochi")).toBeTruthy();
    expect(screen.getByText("台帳をコミットしました")).toBeTruthy();
    expect(screen.getByText("req-abc")).toBeTruthy();
  });

  it("shows warning level and report arrival with open", () => {
    const onOpenReport = vi.fn();
    const onDismiss = vi.fn();
    render(
      <NoticeSnackbars
        notices={[
          notice({
            id: 9,
            kind: "report",
            level: "warning",
            message: "パッケージ更新 151件",
            reportId: 42,
            projectId: 1,
          }),
        ]}
        onDismiss={onDismiss}
        onOpenReport={onOpenReport}
      />,
    );
    expect(screen.getByText("警告レポートが届きました")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "開く" }));
    expect(onOpenReport).toHaveBeenCalledWith(
      expect.objectContaining({ reportId: 42 }),
    );
    expect(onDismiss).toHaveBeenCalledWith(9);
  });

  it("marks failures and reports dismissals", () => {
    const onDismiss = vi.fn();
    render(
      <NoticeSnackbars
        notices={[
          notice({ id: 7, kind: "commit-failed", message: "失敗しました" }),
        ]}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.getByText("失敗しました")).toBeTruthy();
    expect(screen.getByText("!")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("お知らせを閉じる"));
    expect(onDismiss).toHaveBeenCalledWith(7);
  });
});
