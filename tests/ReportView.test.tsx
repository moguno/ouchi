import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MarkdownText,
  ReportView,
  reportBodyText,
} from "../src/portal/ReportView";
import type { ReportDetailViewData } from "../src/portal/apiClient";

const meta = {
  id: 1,
  projectId: 1,
  pluginId: 2,
  senderName: "pochi.local",
  deviceId: null,
  requestId: null,
  level: "info" as const,
  title: "SSH公開鍵",
  subject: null,
  receivedAt: new Date().toISOString(),
  read: false,
};

const detail: ReportDetailViewData = {
  ...meta,
  blocks: [
    { type: "text", text: "ssh-ed25519 AAAA pochi@ouchi" },
    { type: "key-value", items: [{ key: "件数", value: 3 }] },
    { type: "table", columns: ["名前"], rows: [["vm1"]] },
    { type: "future", x: 1 },
  ],
};

describe("ReportView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("lists, opens (marks read), copies and deletes", async () => {
    const calls: { url: string; method: string }[] = [];
    let deleted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        calls.push({ url: String(url), method });
        const json = (body: unknown, status = 200) =>
          new Response(JSON.stringify(body), {
            status,
            headers: { "content-type": "application/json" },
          });
        if (String(url).startsWith("/api/reports?")) {
          return json({
            reports: deleted ? [] : [meta],
            unreadCount: deleted ? 0 : 1,
          });
        }
        if (method === "PATCH") return json({ ...detail, read: true });
        if (method === "DELETE") {
          deleted = true;
          return new Response(null, { status: 204 });
        }
        return json(detail);
      }),
    );
    const writeText = vi.fn(async (_text: string) => {});
    Object.assign(navigator, { clipboard: { writeText } });
    const onUnread = vi.fn();
    render(
      <ReportView
        onUnreadCountChange={onUnread}
        projectId={1}
      />,
    );
    const row = await screen.findByRole("button", { name: /SSH公開鍵/ });
    expect(onUnread).toHaveBeenCalledWith(1);
    fireEvent.click(row);
    expect(await screen.findByText(/ssh-ed25519/)).toBeTruthy();
    expect(screen.getByText("件数")).toBeTruthy();
    expect(screen.getByText("vm1")).toBeTruthy();
    expect(screen.getByText(/表示できないブロック/)).toBeTruthy();
    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.method === "PATCH" && call.url === "/api/reports/1",
        ),
      ).toBe(true),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "このブロックをコピー" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    // ブロック単位コピーはそのブロックの本文だけ（鍵だけ正確に）
    expect(writeText.mock.calls[0][0]).toBe("ssh-ed25519 AAAA pochi@ouchi");
    fireEvent.click(screen.getByRole("button", { name: "コピー" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1][0]).toContain("ssh-ed25519");
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    await waitFor(() =>
      expect(screen.queryByText(/ssh-ed25519/)).toBeNull(),
    );
  });

  it("shows no empty detail pane when there are no reports", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ reports: [], unreadCount: 0 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    const { container } = render(<ReportView projectId={1} />);
    expect(await screen.findByText("レポートはありません")).toBeTruthy();
    expect(container.querySelector(".ouchi-report-detail")).toBeNull();
  });

  it("renders markdown without interpreting raw HTML", () => {
    const { container } = render(
      <MarkdownText
        text={"# 見出し\n\n**太字** と `code`\n\n<script>alert(1)</script>\n\n- 項目"}
      />,
    );
    expect(screen.getByText("見出し")).toBeTruthy();
    expect(screen.getByText("太字")).toBeTruthy();
    expect(screen.getByText("項目")).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>");
  });


  it("shows コピーしました on the code copy button, then reverts", async () => {
    vi.useFakeTimers();
    try {
      const writeText = vi.fn(async (_text: string) => {});
      Object.assign(navigator, { clipboard: { writeText } });
      render(<MarkdownText text={"```\nssh-ed25519 AAAA pochi@ouchi\n```"} />);
      const button = screen.getByRole("button", { name: "このコードをコピー" });
      expect(button.textContent).toBe("コピー");
      fireEvent.click(button);
      await act(async () => {});
      expect(writeText).toHaveBeenCalledWith("ssh-ed25519 AAAA pochi@ouchi");
      expect(button.textContent).toBe("コピーしました");
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(button.textContent).toBe("コピー");
    } finally {
      vi.useRealTimers();
    }
  });

  it("builds copy text from blocks", () => {
    const text = reportBodyText(detail);
    expect(text).toContain("ssh-ed25519");
    expect(text).toContain("件数: 3");
    expect(text).toContain("名前\nvm1");
  });
});
