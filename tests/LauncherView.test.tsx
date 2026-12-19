import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { LauncherView } from "../src/portal/LauncherView";
import type { PortalDataV2, PortalService } from "../src/portal/types";

const service = (
  overrides: Partial<PortalService> = {},
): PortalService => ({
  id: "s1",
  interfaceId: "i1",
  petname: "おうちGit",
  description: "",
  scheme: "http",
  port: 3000,
  protocol: "tcp",
  topPath: "/",
  monitorPath: "/",
  iconKey: null,
  url: "http://192.168.0.19:3000/",
  monitorUrl: null,
  ...overrides,
});

const data: PortalDataV2 = {
  version: 2,
  networks: [
    { id: "n1", name: "おうちLAN", cidr: "192.168.0.0/24", accent: "#5a54c4", sortOrder: 10 },
    { id: "n2", name: "インターネット", accent: "#4ba755", sortOrder: 20 },
    { id: "n3", name: "空きネット", accent: "#999999", sortOrder: 30 },
  ],
  devices: [
    { id: "d1", name: "nanopi-r2s", category: "physical", meterEnabled: false },
    { id: "d2", name: "notion", category: "service", meterEnabled: false },
  ],
  interfaces: [
    { id: "i1", deviceId: "d1", name: "eth0", networkId: "n1", ip: "192.168.0.19" },
    { id: "i2", deviceId: "d2", name: "eth0", networkId: "n2", ip: "" },
  ],
  relationNames: [],
  relations: [],
  services: [
    service(),
    service({
      id: "s2",
      interfaceId: "i2",
      petname: "Notion",
      scheme: "https",
      port: 443,
      url: "https://www.notion.so/",
    }),
    // Link-less services never appear in the launcher.
    service({
      id: "s3",
      interfaceId: "i1",
      petname: "リンクなし",
      scheme: "none",
      url: null,
    }),
    // SSH is a maintenance path: it belongs in the launcher.
    service({
      id: "s4",
      interfaceId: "i1",
      petname: "SSH接続",
      scheme: "ssh",
      port: 22,
      sshUsername: "root",
      url: "ssh://root@192.168.0.19:22",
    }),
    // RDP appears as a download tile.
    service({
      id: "s5",
      interfaceId: "i1",
      petname: "RDP接続",
      scheme: "rdp",
      port: 3389,
      sshUsername: "moguno",
      url: null,
    }),
  ],
  settings: { domain: "ouchi.local", title: "テスト" },
};

describe("LauncherView", () => {
  it("groups clickable services by network and hides empty groups", () => {
    render(<LauncherView data={data} />);
    expect(screen.getByRole("heading", { name: "ランチャー" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /おうちLAN/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /インターネット/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /空きネット/ })).toBeNull();
    expect(screen.queryByText("リンクなし")).toBeNull();
  });

  it("shows the service name, device name and URL on separate lines and links out", () => {
    render(<LauncherView data={data} />);
    const tile = screen.getByRole("link", { name: /おうちGit/ });
    expect(tile.getAttribute("href")).toBe("http://192.168.0.19:3000/");
    expect(tile.getAttribute("target")).toBe("_blank");
    expect(tile.textContent).toContain("nanopi-r2s");
    expect(tile.textContent).toContain("http://192.168.0.19:3000/");
    const notion = screen.getByRole("link", { name: /Notion/ });
    expect(notion.getAttribute("href")).toBe("https://www.notion.so/");
  });


  it("includes SSH links and RDP download tiles", () => {
    render(<LauncherView data={data} />);
    // SSH tiles open the SSH/SFTP chooser instead of navigating.
    const sshTile = screen.getByRole("button", { name: /SSH接続/ });
    fireEvent.click(sshTile);
    expect(screen.getByRole("menuitem", { name: "SSHで接続" }).getAttribute("href")).toBe(
      "ssh://root@192.168.0.19:22",
    );
    expect(
      screen.getByRole("menuitem", { name: "SFTPで接続" }).getAttribute("href"),
    ).toBe("sftp://root@192.168.0.19:22");
    const rdp = screen.getByRole("button", { name: /RDP接続/ });
    expect(rdp.textContent).toContain("moguno@192.168.0.19:3389");
  });

  it("shows the demo notice instead of navigating in demo mode", () => {
    const onDemoServiceClick = vi.fn();
    render(
      <LauncherView
        data={data}
        demoMode
       
        onDemoServiceClick={onDemoServiceClick}
      />,
    );
    expect(screen.queryByRole("link", { name: /おうちGit/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /おうちGit/ }));
    expect(onDemoServiceClick).toHaveBeenCalledTimes(1);
  });

  it("offers サービスを編集 in the service menu even without plugin actions", () => {
    const onEditService = vi.fn();
    render(<LauncherView data={data} onEditService={onEditService} />);
    fireEvent.click(
      screen.getByRole("button", { name: "おうちGitのメニュー" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "サービスを編集" }));
    expect(onEditService).toHaveBeenCalledWith("s1");
  });

  it("shows an empty message when nothing is clickable", () => {
    render(
      <LauncherView
        data={{ ...data, services: [] }}
       
      />,
    );
    expect(
      screen.getByText("クリックで開けるサービスはまだ登録されていません。"),
    ).toBeTruthy();
  });
});
