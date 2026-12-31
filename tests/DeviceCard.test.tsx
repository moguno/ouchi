import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// SSH opens the terminal in its own window (2026-12-29);
// record the opens instead of spawning windows.
const terminalOpens = vi.hoisted(
  () => [] as Array<{ target: unknown; label?: string | null }>,
);
vi.mock("../src/portal/terminal/TerminalWindow", () => ({
  openTerminalWindow: (target: unknown, label?: string | null) => {
    terminalOpens.push({ target, label });
    return true;
  },
}));

import {
  bubbleShiftRight,
  DeviceCard,
  StatusBubble,
} from "../src/portal/DeviceCard";
import type {
  PortalDevice,
  PortalInterface,
  PortalService,
} from "../src/portal/types";

const device: PortalDevice = {
  id: "d1",
  name: "nanopi-r2s",
  petname: "門番",
  category: "physical",
  managementInterfaceId: "i1",
};

const iface: PortalInterface = {
  id: "i1",
  deviceId: "d1",
  name: "eth0",
  networkId: "n1",
  ip: "192.168.0.19",
};

const sshService: PortalService = {
  id: "s1",
  deviceId: "d1",
  interfaceId: "i1",
  petname: "SSH接続",
  description: "",
  scheme: "ssh",
  port: 22,
  protocol: "tcp",
  topPath: "/",
  monitorPath: "/",
  sshUsername: "root",
  iconKey: null,
  url: "ssh://root@192.168.0.19:22",
  monitorUrl: null,
};

function renderCard(service: PortalService) {
  return render(
    <DeviceCard
      allowRemoteIcons
      demoMode={false}
      device={device}
      iconBaseUrl=""
      iface={iface}
      onDemoServiceClick={() => undefined}
      onSelect={() => undefined}
      onSelectService={() => undefined}
      sameDevice={false}
      services={[service]}
      visual={{ mode: "neutral" }}
    />,
  );
}

describe("DeviceCard service tiles", () => {
  it("opens the SSH connect menu from an SSH tile icon", () => {
    renderCard(sshService);
    const trigger = screen.getByRole("button", { name: "SSH接続を開く" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger);
    // SSH opens the built-in terminal, not an ssh:// link.
    expect(
      screen.getByRole("menuitem", { name: "SSHで接続" }).getAttribute("href"),
    ).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "SFTPで接続" })).toBeNull();
    // Picking SSH closes the menu and opens the terminal
    // window with the ledger username.
    const opensBefore = terminalOpens.length;
    fireEvent.click(screen.getByRole("menuitem", { name: "SSHで接続" }));
    expect(screen.queryByRole("menu")).toBeNull();
    expect(terminalOpens).toHaveLength(opensBefore + 1);
    expect(JSON.stringify(terminalOpens.at(-1)?.target)).toContain(
      '"username":"root"',
    );
  });

  it("keeps web tiles as direct links", () => {
    renderCard({
      ...sshService,
      id: "s2",
      petname: "おうちGit",
      scheme: "http",
      port: 3000,
      sshUsername: undefined,
      url: "http://192.168.0.19:3000/",
    });
    const link = screen.getByRole("link", { name: "おうちGitを開く" });
    expect(link.getAttribute("href")).toBe("http://192.168.0.19:3000/");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not open the chooser in demo mode", () => {
    const onDemoServiceClick = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode
        device={device}
        iconBaseUrl=""
        iface={iface}
        onDemoServiceClick={onDemoServiceClick}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[sshService]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "SSH接続を開く" }));
    expect(onDemoServiceClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DeviceCard connect button", () => {
  it("picking SSH from the menu does not select the card", () => {
    const onSelect = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={iface}
        onDemoServiceClick={() => undefined}
        onSelect={onSelect}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[sshService]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "SSHで接続" }));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("デバイスを編集 in the menu hands the device id to onEditDevice", () => {
    const onEditDevice = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={iface}
        onDemoServiceClick={() => undefined}
        onEditDevice={onEditDevice}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[sshService]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "デバイスを編集" }));
    expect(onEditDevice).toHaveBeenCalledWith(device.id);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DeviceCard ステータスを見る", () => {
  it("hands the device id to onViewDeviceStatus", () => {
    const onViewDeviceStatus = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={iface}
        onDemoServiceClick={() => undefined}
        onEditDevice={() => undefined}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        onViewDeviceStatus={onViewDeviceStatus}
        sameDevice={false}
        services={[sshService]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    fireEvent.click(
      screen.getByRole("menuitem", { name: "ステータスを見る" }),
    );
    expect(onViewDeviceStatus).toHaveBeenCalledWith(device.id);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DeviceCard connect button without maintenance targets", () => {
  const noIpIface: PortalInterface = { ...iface, ip: "" };

  it("IPなしでも編集／アナウンスがあればハンバーガーを出す", () => {
    const onEditDevice = vi.fn();
    const onEditDeviceAnnouncement = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={noIpIface}
        onDemoServiceClick={() => undefined}
        onEditDevice={onEditDevice}
        onEditDeviceAnnouncement={onEditDeviceAnnouncement}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels).toEqual(["デバイスを編集", "アナウンスを設定"]);
    fireEvent.click(
      screen.getByRole("menuitem", { name: "アナウンスを設定" }),
    );
    expect(onEditDeviceAnnouncement).toHaveBeenCalledWith(device.id);
  });

  it("編集もアナウンスも保守項目も無ければ出さない", () => {
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={noIpIface}
        onDemoServiceClick={() => undefined}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[]}
        visual={{ mode: "neutral" }}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "門番のメニュー" }),
    ).toBeNull();
  });
});

describe("DeviceCard service menu", () => {
  it("サービスを編集 in the service hamburger hands the service id to onEditService", () => {
    const onEditService = vi.fn();
    render(
      <DeviceCard
        allowRemoteIcons
        demoMode={false}
        device={device}
        iconBaseUrl=""
        iface={iface}
        onDemoServiceClick={() => undefined}
        onEditService={onEditService}
        onSelect={() => undefined}
        onSelectService={() => undefined}
        sameDevice={false}
        services={[sshService]}
        visual={{ mode: "neutral" }}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "SSH接続のメニュー" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "サービスを編集" }));
    expect(onEditService).toHaveBeenCalledWith(sshService.id);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("StatusBubble", () => {
  it("truncates card bubble text at 20 characters, keeping the full message in the label", () => {
    const message = "外部APIへの接続がタイムアウトしました（再試行中）";
    render(<StatusBubble info={{ kind: "alert", message }} />);
    const bubble = screen.getByRole("img", {
      name: `異常ステータス：${message}`,
    });
    expect(bubble).toHaveTextContent(
      "外部APIへの接続がタイムアウトしました…",
    );
    expect(bubble.textContent).not.toContain("再試行中");
  });

  it("shows the timeout label for a timed-out entry without a message", () => {
    render(<StatusBubble info={{ kind: "timeout" }} />);
    const bubble = screen.getByRole("img", {
      name: "ステータス不明（タイムアウト）",
    });
    expect(bubble).toHaveTextContent("ステータス不明");
    expect(
      bubble.querySelector(".ouchi-status-bubble-icon--timeout"),
    ).toBeTruthy();
  });

  it("shows a triangle icon on warning and a circled cross on alert", () => {
    const { rerender } = render(
      <StatusBubble
        info={{
          kind: "warning",
          alarms: [
            { key: "Disk", level: "warning", message: "ディスク 88.0%" },
          ],
        }}
      />,
    );
    let bubble = screen.getByRole("img", {
      name: "警告ステータス：ディスク 88.0%",
    });
    expect(
      bubble.querySelector(".ouchi-status-bubble-icon--warning"),
    ).toBeTruthy();
    expect(bubble).toHaveTextContent("ディスク 88.0%");

    rerender(
      <StatusBubble
        info={{
          kind: "alert",
          alarms: [
            { key: "Disk", level: "err", message: "ディスク 98.0%" },
          ],
        }}
      />,
    );
    bubble = screen.getByRole("img", {
      name: "異常ステータス：ディスク 98.0%",
    });
    expect(
      bubble.querySelector(".ouchi-status-bubble-icon--alert"),
    ).toBeTruthy();
    expect(bubble).toHaveTextContent("ディスク 98.0%");
  });

  it("shows the icon alone on a colour-only alert bubble", () => {
    render(<StatusBubble info={{ kind: "alert" }} />);
    const bubble = screen.getByRole("img", { name: "異常ステータス" });
    expect(bubble.className).toContain("ouchi-status-bubble--icon");
    expect(
      bubble.querySelector(".ouchi-status-bubble-icon--alert"),
    ).toBeTruthy();
    expect(bubble.textContent).toBe("");
  });
});

describe("StatusBubble independent items", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("cycles reachability NG and status unavailable as separate bubbles", () => {
    vi.useFakeTimers();
    const { container } = render(
      <StatusBubble
        info={{
          kind: "alert",
          message: "ping応答なし",
          level: "err",
          items: [
            { kind: "alert", message: "ping応答なし", level: "err" },
            { kind: "timeout", label: "ステータス取得できません" },
          ],
        }}
      />,
    );
    const bubble = () => container.querySelector(".ouchi-status-bubble");
    expect(bubble()?.className).toContain("ouchi-status-bubble--alert");
    expect(bubble()?.textContent).toBe("ping応答なし1/2");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(bubble()?.className).toContain("ouchi-status-bubble--timeout");
    expect(bubble()?.textContent).toBe("ステータス取得できません2/2");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(bubble()?.className).toContain("ouchi-status-bubble--alert");
    expect(bubble()?.textContent).toBe("ping応答なし1/2");
  });
});

describe("StatusBubble announcement", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the announcement alone, truncated at 20 characters", () => {
    const announcement = "明日22時に止めます。再開は明朝9時の予定です";
    render(<StatusBubble announcement={announcement} />);
    const bubble = screen.getByRole("img", {
      name: `アナウンス：${announcement}`,
    });
    expect(bubble.className).toContain("ouchi-status-bubble--announcement");
    expect(bubble).toHaveTextContent("明日22時に止めます。再開は明朝9時の予…");
  });

  it("alternates with the alarm bubble every three seconds", () => {
    vi.useFakeTimers();
    render(
      <StatusBubble
        announcement="明日22時に止めます"
        info={{
          kind: "warning",
          alarms: [{ key: "Disk", level: "warning", message: "ディスク 88.0%" }],
        }}
      />,
    );
    expect(
      screen.getByRole("img", { name: "アナウンス：明日22時に止めます" }),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(
      screen.getByRole("img", { name: "警告ステータス：ディスク 88.0%" }),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(
      screen.getByRole("img", { name: "アナウンス：明日22時に止めます" }),
    ).toBeTruthy();
  });

  it("cycles each announcement line ahead of the alarms", () => {
    vi.useFakeTimers();
    const { container } = render(
      <StatusBubble
        announcement={"明日22時に止めます\n\n再開は明朝"}
        info={{
          kind: "warning",
          alarms: [{ key: "Disk", level: "warning", message: "ディスク 88.0%" }],
        }}
      />,
    );
    const badge = () =>
      container.querySelector(".ouchi-status-bubble-index")?.textContent;
    // Two announcement lines (the empty line is discarded)
    // plus one alarm: 1/3 and 2/3 are the announcements.
    expect(
      screen.getByRole("img", { name: "アナウンス：明日22時に止めます" }),
    ).toBeTruthy();
    expect(badge()).toBe("1/3");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(
      screen.getByRole("img", { name: "アナウンス：再開は明朝" }),
    ).toBeTruthy();
    expect(badge()).toBe("2/3");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(
      screen.getByRole("img", { name: "警告ステータス：ディスク 88.0%" }),
    ).toBeTruthy();
    expect(badge()).toBe("3/3");
  });

  it("shows the cycle position badge inside the bubble while cycling", () => {
    vi.useFakeTimers();
    const { container } = render(
      <StatusBubble
        announcement="週末に再起動します"
        info={{
          kind: "alert",
          alarms: [
            { key: "Disk", level: "warning", message: "ディスク 98.0%" },
            { key: "Temp", level: "alert", message: "温度 92℃" },
          ],
        }}
      />,
    );
    const badge = () =>
      container.querySelector(".ouchi-status-bubble-index")?.textContent;
    expect(badge()).toBe("1/3");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(badge()).toBe("2/3");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(badge()).toBe("3/3");
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(badge()).toBe("1/3");
  });

  it("shows no badge for a single slot", () => {
    const announcementOnly = render(
      <StatusBubble announcement="週末に再起動します" />,
    );
    expect(
      announcementOnly.container.querySelector(
        ".ouchi-status-bubble-index",
      ),
    ).toBeNull();
    announcementOnly.unmount();
    const alarmOnly = render(
      <StatusBubble
        info={{
          kind: "warning",
          alarms: [{ key: "Disk", level: "warning", message: "ディスク 88.0%" }],
        }}
      />,
    );
    expect(
      alarmOnly.container.querySelector(".ouchi-status-bubble-index"),
    ).toBeNull();
  });

  it("shows the badge on the small tile bubble too", () => {
    const { container } = render(
      <StatusBubble
        announcement="応答なし"
        info={{
          kind: "alert",
          alarms: [{ key: "Down", level: "alert", message: "応答なし" }],
        }}
        small
      />,
    );
    const bubble = container.querySelector(".ouchi-status-bubble--small");
    expect(
      bubble?.querySelector(".ouchi-status-bubble-index")?.textContent,
    ).toBe("1/2");
  });

  it("sizes the small text pill to its label, clear of the hamburger", () => {
    // Regression (2026-12-28): the small rule's fixed 28px width
    // sat after the text rule, so the announcement label and
    // badge spilled out of the pill over the tile hamburger.
    const board = readFileSync(
      resolve(process.cwd(), "src/portal/styles/portal-board-v2.css"),
      "utf8",
    );
    expect(board).toMatch(
      /\.ouchi-status-bubble--small\.ouchi-status-bubble--text \{[^}]*width: max-content;/,
    );
    expect(board).toMatch(
      /\.ouchi-status-bubble--small \{[^}]*right: 26px;/,
    );
    // Regression (2026-12-28): a 110px small pill right-anchored
    // on a 96px first-column tile spilled past the card's left
    // edge. It is shifted right instead (bubbleShiftRight), and
    // lifted so the shifted pill clears the hamburger. The
    // card bubble is capped against its card.
    expect(board).toMatch(
      /\.ouchi-status-bubble--small\.ouchi-status-bubble--clamped-left \{[^}]*top: -20px;/,
    );
    expect(board).toMatch(
      /\.ouchi-status-bubble--text \{[^}]*max-width: min\(250px, calc\(100% - 24px\)\);/,
    );
    const launcher = readFileSync(
      resolve(process.cwd(), "src/portal/styles/launcher-view.css"),
      "utf8",
    );
    expect(launcher).toMatch(
      /\.ouchi-launcher-tile-wrap \.ouchi-status-bubble--small \{[^}]*right: 36px;/,
    );
  });

  it("shifts a left-edge tile bubble right to the card edge", () => {
    // 96px tile, pill right-anchored at 26px, 110px wide:
    // unshifted left edge is -40 relative to the tile.
    expect(bubbleShiftRight(-40, 0, -11)).toBe(29);
    // Already shifted: measuring again must not shift further.
    expect(bubbleShiftRight(-11, 29, -11)).toBe(29);
    // A pill that fits needs no shift.
    expect(bubbleShiftRight(10, 0, -11)).toBe(0);
  });
});
