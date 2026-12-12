import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DeviceCard, StatusBubble } from "../src/portal/DeviceCard";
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
  it("opens the SSH/SFTP chooser from an SSH tile icon", () => {
    renderCard(sshService);
    const trigger = screen.getByRole("button", { name: "SSH接続を開く" });
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(trigger);
    expect(
      screen.getByRole("menuitem", { name: "SSH" }).getAttribute("href"),
    ).toBe("ssh://root@192.168.0.19:22");
    expect(
      screen.getByRole("menuitem", { name: "SFTP" }).getAttribute("href"),
    ).toBe("sftp://root@192.168.0.19:22");
    // Picking an item closes the menu.
    fireEvent.click(screen.getByRole("menuitem", { name: "SSH" }));
    expect(screen.queryByRole("menu")).toBeNull();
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
    fireEvent.click(screen.getByRole("menuitem", { name: "SSH" }));
    expect(onSelect).not.toHaveBeenCalled();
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
    expect(
      screen.getByRole("img", { name: "ステータス不明（タイムアウト）" }),
    ).toHaveTextContent("ステータス不明");
  });
});
