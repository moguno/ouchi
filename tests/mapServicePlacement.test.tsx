import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { IconBoard, ListBoard } from "../src/portal/PortalBoard";
import type { PortalDataV2 } from "../src/portal/types";

// Service placement on the map after the demotion to
// device-subordinate, with unpressable copies (2026-12-20):
// a service restricted to an interface sits in that
// interface's network frame; an unrestricted device service
// sits in every frame of its device, pressable only on the
// management interface's frame and dimmed elsewhere; a SaaS
// pseudo-device's service has no frame and never appears.
const data: PortalDataV2 = {
  version: 2,
  networks: [
    { id: "1", name: "おうちLAN", cidr: "192.168.0.0/24", accent: "#2563eb" },
    { id: "2", name: "VPN", cidr: "10.8.0.0/24", accent: "#6259d8" },
  ],
  devices: [
    {
      id: "1",
      name: "home-server",
      petname: "自宅サーバ",
      category: "physical",
      managementInterfaceId: "1",
    },
    { id: "2", name: "notion", petname: "Notion", category: "service" },
  ],
  interfaces: [
    { id: "1", deviceId: "1", name: "eth0", networkId: "1", ip: "192.168.0.32" },
    { id: "2", deviceId: "1", name: "eth1", networkId: "2", ip: "10.8.0.2" },
  ],
  relationNames: [],
  relations: [],
  services: [
    {
      id: "1",
      deviceId: "1",
      interfaceId: null,
      petname: "おうちGit",
      scheme: "http",
      port: 3000,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      iconKey: null,
      url: "http://192.168.0.32:3000/",
    },
    {
      id: "2",
      deviceId: "1",
      interfaceId: "2",
      petname: "監視",
      scheme: "http",
      port: 8080,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      iconKey: null,
      url: "http://10.8.0.2:8080/",
    },
    {
      id: "3",
      deviceId: "2",
      interfaceId: null,
      petname: "Notion",
      scheme: "https",
      port: 443,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      serviceUrl: "https://www.notion.so/",
      iconKey: null,
    },
  ],
};

const shared = {
  data,
  demoMode: false,
  onDemoServiceClick: () => undefined,
  onSelect: () => undefined,
  onSelectService: () => undefined,
};

function frameTexts(container: HTMLElement, selector: string): string[] {
  return [...container.querySelectorAll(selector)].map(
    (frame) => frame.textContent ?? "",
  );
}

describe("map service placement", () => {
  it("icon board: unrestricted on every frame, pressable only on management; restricted dimmed; SaaS absent", () => {
    const { container } = render(
      <IconBoard {...shared} allowRemoteIcons={false} iconBaseUrl="" />,
    );
    const frames = frameTexts(container, "article.ouchi-network-card");
    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain("おうちLAN");
    expect(frames[0]).toContain("おうちGit");
    expect(frames[0]).not.toContain("監視");
    expect(frames[1]).toContain("VPN");
    expect(frames[1]).toContain("監視");
    expect(frames[1]).toContain("おうちGit");
    expect(container.textContent).not.toContain("Notion");
    // Only the management-frame copy links out.
    const links = container.querySelectorAll(
      'a[aria-label="おうちGitを開く"]',
    );
    expect(links).toHaveLength(1);
    expect(
      container.querySelectorAll('a[aria-label="監視を開く"]'),
    ).toHaveLength(0);
    const unpressable = container.querySelectorAll(
      ".ouchi-service-tile--unpressable",
    );
    // VPN copy of おうちGit plus the VPN-restricted 監視.
    expect(unpressable).toHaveLength(2);
    for (const tile of unpressable) {
      expect(tile.getAttribute("aria-disabled")).toBe("true");
      expect(tile.getAttribute("data-pressable")).toBe("false");
    }
  });

  it("list board: same placement, unpressable rows dimmed without a jump link", () => {
    const { container } = render(<ListBoard {...shared} />);
    const frames = frameTexts(container, "section.ouchi-list-network");
    expect(frames).toHaveLength(2);
    expect(frames[0]).toContain("おうちGit");
    expect(frames[0]).not.toContain("監視");
    expect(frames[1]).toContain("おうちGit");
    expect(frames[1]).toContain("監視");
    expect(container.textContent).not.toContain("Notion");
    expect(
      container.querySelectorAll('a[aria-label="おうちGitを開く"]'),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll(".ouchi-list-service--unpressable"),
    ).toHaveLength(2);
  });

  it("no management interface: unrestricted copies dimmed on every frame", () => {
    const noMgmt: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) =>
        device.id === "1"
          ? { ...device, managementInterfaceId: null }
          : device,
      ),
    };
    const { container } = render(
      <IconBoard
        {...shared}
        data={noMgmt}
        allowRemoteIcons={false}
        iconBaseUrl=""
      />,
    );
    const frames = frameTexts(container, "article.ouchi-network-card");
    expect(frames[0]).toContain("おうちGit");
    expect(frames[1]).toContain("おうちGit");
    expect(
      container.querySelectorAll('a[aria-label="おうちGitを開く"]'),
    ).toHaveLength(0);
  });
});
