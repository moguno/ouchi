import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IpamView } from "../src/portal/IpamView";
import type { PortalDataV2 } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [
    {
      id: "n1",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "#5a54c4",
      dhcpRanges: [{ start: "192.168.0.201", end: "192.168.0.254" }],
    },
    { id: "n2", name: "インターネット", accent: "#4ba755" },
  ],
  devices: [
    { id: "d1", name: "fortigate", category: "network" },
    { id: "d2", name: "proxmox1", category: "physical" },
  ],
  interfaces: [
    { id: "i1", deviceId: "d1", name: "lan", networkId: "n1", ip: "192.168.0.1" },
    { id: "i2", deviceId: "d2", name: "eth0", networkId: "n1", ip: "192.168.0.11" },
  ],
  relationNames: [],
  relations: [],
  services: [],
  settings: { domain: "ouchi.local", title: "テスト" },
};

describe("IpamView", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });


  it("renders the header, network pulldown, stats and address grid", () => {
    const { container } = render(<IpamView data={data} />);
    expect(screen.getByRole("heading", { name: "IPアドレス管理" })).toBeTruthy();
    // Breadcrumb: ancestors are links, the current level is plain
    // text and deeper levels are not buttons (descend via the map).
    expect(screen.getByRole("button", { name: "0.0.0.0/0" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "192.168.0.0/16" })).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "192.168.0.0/24" }),
    ).toBeNull();
    const select = screen.getByLabelText("ネットワーク") as HTMLSelectElement;
    expect(select.value).toBe("n1");
    expect(select.options).toHaveLength(2);
    expect(container.querySelectorAll(".ouchi-ipam-cell.is-used")).toHaveLength(
      2,
    );
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-reserved"),
    ).toHaveLength(54);
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-edge"),
    ).toHaveLength(2);
    expect(screen.getByText("192.168.0.1")).toBeTruthy();
    expect(screen.getByText("192.168.0.11")).toBeTruthy();
  });


  it("pops up the device and interface on a used cell hover", () => {
    const { container } = render(<IpamView data={data} />);
    const cell = container.querySelector(".ouchi-ipam-cell.is-used");
    expect(cell).toBeTruthy();
    fireEvent.mouseOver(cell as HTMLElement);
    expect(screen.getByText("fortigate")).toBeTruthy();
    expect(screen.getByText(/lan ・ 192\.168\.0\.1/)).toBeTruthy();
  });

  it("colors used cells by device category and labels them in the legend", () => {
    const { container } = render(<IpamView data={data} />);
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-cat-network"),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-cat-physical"),
    ).toHaveLength(1);
    expect(screen.getByText("ネットワーク機器", { selector: ".ouchi-ipam-legend span" })).toBeTruthy();
    expect(screen.getByText("物理マシン", { selector: ".ouchi-ipam-legend span" })).toBeTruthy();
    expect(screen.getByText("その他 使用中")).toBeTruthy();
    const cell = container.querySelector(".ouchi-ipam-cell.is-cat-network");
    fireEvent.mouseOver(cell as HTMLElement);
    expect(screen.getByText("ネットワーク機器", { selector: ".ouchi-ipam-popup-chip" })).toBeTruthy();
  });

  it("explains when the selected network has no CIDR", () => {
    render(<IpamView data={data} />);
    const select = screen.getByLabelText("ネットワーク") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "n2" } });
    expect(screen.getByText(/CIDRが設定されていないため/)).toBeTruthy();
  });

  it("drills down from the /16 block view into a /24 block", () => {
    const { container } = render(<IpamView data={data} />);
    fireEvent.click(screen.getByRole("button", { name: "192.168.0.0/16" }));
    // Out-of-range blocks render as framed cells, not buttons, and
    // the deeper /24 crumb is not rendered at this level at all.
    expect(container.querySelectorAll(".ouchi-ipam-cell.is-out")).toHaveLength(
      255,
    );
    expect(screen.queryByText("192.168.0.0/24")).toBeNull();
    // The used/free lists only appear at the /24 level.
    expect(screen.queryByRole("heading", { name: "使用中" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "空きレンジ" })).toBeNull();
    const block = container.querySelector(".ouchi-ipam-cell.is-block-used");
    expect(block).toBeTruthy();
    fireEvent.mouseOver(block as HTMLElement);
    expect(screen.getByText("192.168.0.0/24（使用 2）")).toBeTruthy();
    fireEvent.click(block as HTMLElement);
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-used"),
    ).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "使用中" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "空きレンジ" })).toBeTruthy();
  });

  function cellByOctet(container: HTMLElement, octet: string, cls: string) {
    const cell = [...container.querySelectorAll(`.ouchi-ipam-cell.${cls}`)].find(
      (item) => item.textContent === octet,
    );
    expect(cell).toBeTruthy();
    return cell as HTMLElement;
  }

  it("registers on an existing device from a free cell", async () => {
    const onRegisterIp = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <IpamView data={data} onRegisterIp={onRegisterIp} />,
    );
    fireEvent.click(cellByOctet(container, "50", "is-free"));
    expect(
      screen.getByRole("heading", { name: "192.168.0.50 の登録" }),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByRole("radio", {
        name: /既存のデバイスにインターフェース追加/,
      }),
    );
    const deviceSelect = screen.getByLabelText(
      "デバイス",
    ) as HTMLSelectElement;
    fireEvent.change(deviceSelect, { target: { value: "d2" } });
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
    await waitFor(() =>
      expect(onRegisterIp).toHaveBeenCalledWith(
        { mode: "existing", deviceId: "d2" },
        "192.168.0.50",
        "n1",
      ),
    );
  });

  it("registers a new device from a free cell", async () => {
    const onRegisterIp = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <IpamView data={data} onRegisterIp={onRegisterIp} />,
    );
    fireEvent.click(cellByOctet(container, "50", "is-free"));
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
    await waitFor(() =>
      expect(onRegisterIp).toHaveBeenCalledWith(
        { mode: "new" },
        "192.168.0.50",
        "n1",
      ),
    );
  });

  it("stays and shows the error when registration fails", async () => {
    const onRegisterIp = vi
      .fn()
      .mockRejectedValue(new Error("IPアドレスが重複しています"));
    const { container } = render(
      <IpamView data={data} onRegisterIp={onRegisterIp} />,
    );
    fireEvent.click(cellByOctet(container, "50", "is-free"));
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("IPアドレスが重複しています")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "IPアドレス管理" }),
    ).toBeTruthy();
  });

  it("does not register in demo mode", async () => {
    const onRegisterIp = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <IpamView data={data} onRegisterIp={onRegisterIp} saveDisabled />,
    );
    fireEvent.click(cellByOctet(container, "50", "is-free"));
    fireEvent.click(screen.getByRole("button", { name: "登録" }));
    await waitFor(() => expect(onRegisterIp).not.toHaveBeenCalled());
  });

  it("opens the owning interface from a used cell", () => {
    const onOpenInterface = vi.fn();
    const { container } = render(
      <IpamView data={data} onOpenInterface={onOpenInterface} />,
    );
    fireEvent.click(cellByOctet(container, "1", "is-used"));
    expect(onOpenInterface).toHaveBeenCalledWith("d1", "i1");
  });

  it("keeps the unregistered section and manual SSH entry visible without active-IP data", () => {
    render(<IpamView data={data} />);
    expect(screen.getByText("未登録のアクティブIP")).toBeTruthy();
    const input = screen.getByLabelText("SSH接続先IPアドレス");
    const button = screen.getByRole("button", { name: "SSHで接続" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: "192.168.0.5" } });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.change(input, { target: { value: "999.1.1.1" } });
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  // Responding display derives from pochi's interface
  // discovery fragments only (2026-12-27 redesign).
  function discoveryView(overrides: Record<string, unknown> = {}) {
    return {
      projectId: 1,
      updatedAt: "2026-12-27T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: 2,
          pluginName: "pochi.local",
          updatedAt: "2026-12-27T00:00:00.000Z",
          ttlSeconds: 600,
          stale: false,
          count: 2,
        },
      ],
      networks: [],
      interfaces: [
        { ip: "192.168.0.11", route: [], pluginId: 2 },
        {
          ip: "192.168.0.99",
          mac: "b8:27:eb:12:34:56",
          route: [],
          pluginId: 2,
        },
      ],
      services: [],
      ...overrides,
    };
  }

  it("marks only unregistered responders with a dashed frame and opens the cell menu", async () => {
    const onOpenExplore = vi.fn();
    const { container } = render(
      <IpamView
        data={data}
        discovery={discoveryView() as never}
        onOpenExplore={onOpenExplore}
      />,
    );
    // No "?" badge anywhere; registered responder (.11) shows
    // nothing, unregistered (.99) carries the dashed frame.
    expect(container.querySelectorAll(".ouchi-ipam-unknown-badge")).toHaveLength(0);
    const responding = container.querySelectorAll(
      ".ouchi-ipam-cell.is-responding",
    );
    expect(responding).toHaveLength(1);
    expect(responding[0].textContent).toBe("99");
    expect(
      container.querySelector(".ouchi-ipam-cell.is-used.is-responding"),
    ).toBeNull();
    expect(screen.getByText("未登録（応答中）")).toBeTruthy();
    expect(screen.getByText(/アクティブIP 最終更新/)).toBeTruthy();
    expect(screen.getByText(/2件、未登録 1件/)).toBeTruthy();
    expect(screen.getByText("未登録のアクティブIP")).toBeTruthy();
    expect(screen.getByText("b8:27:eb:12:34:56")).toBeTruthy();
    // Clicking the dotted cell opens the context menu: IP and
    // MAC/vendor on top, exactly two items.
    fireEvent.click(responding[0] as HTMLElement);
    const menu = container.querySelector(".ouchi-ipam-cell-menu");
    expect(menu).toBeTruthy();
    expect(menu!.querySelector(".ouchi-ipam-cell-menu-title")!.textContent).toBe(
      "192.168.0.99",
    );
    const macLine = await screen.findByText(
      "b8:27:eb:12:34:56 ・ Raspberry Pi Foundation",
      undefined,
      { timeout: 10000 },
    );
    expect(macLine.classList.contains("ouchi-ipam-cell-menu-sub")).toBe(true);
    const items = menu!.querySelectorAll('[role="menuitem"]');
    expect([...items].map((item) => item.textContent)).toEqual([
      "SSHで接続",
      "台帳に登録",
    ]);
    // Register jumps to 探索 only; no register dialog here.
    fireEvent.click(items[1] as HTMLElement);
    expect(onOpenExplore).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("192.168.0.99 の登録")).toBeNull();
    expect(container.querySelector(".ouchi-ipam-cell-menu")).toBeNull();
  });

  it("marks responders inside the DHCP range too", () => {
    const { container } = render(
      <IpamView
        data={data}
        discovery={
          discoveryView({
            interfaces: [
              { ip: "192.168.0.210", route: [], pluginId: 2 },
            ],
          }) as never
        }
      />,
    );
    const cell = container.querySelector(
      ".ouchi-ipam-cell.is-reserved.is-responding",
    );
    expect(cell).toBeTruthy();
    expect(cell!.textContent).toBe("210");
  });

  it("marks nothing for a stale pochi report", () => {
    const { container } = render(
      <IpamView
        data={data}
        discovery={
          discoveryView({
            stale: true,
            sources: [
              {
                pluginId: 2,
                pluginName: "pochi.local",
                updatedAt: "2026-12-27T00:00:00.000Z",
                ttlSeconds: 600,
                stale: true,
                count: 2,
              },
            ],
          }) as never
        }
      />,
    );
    expect(screen.getByText(/古い情報のため応答中表示なし/)).toBeTruthy();
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-responding"),
    ).toHaveLength(0);
  });

  it("does not derive responding marks from lease fragments", () => {
    const { container } = render(
      <IpamView
        data={data}
        discovery={
          discoveryView({
            sources: [
              {
                pluginId: 4,
                pluginName: "openwrt.local",
                updatedAt: "2026-12-27T00:00:00.000Z",
                ttlSeconds: 300,
                stale: false,
                count: 1,
              },
            ],
            interfaces: [
              {
                ip: "192.168.0.99",
                mac: "b8:27:eb:12:34:56",
                route: [],
                pluginId: 4,
              },
            ],
          }) as never
        }
      />,
    );
    expect(
      container.querySelectorAll(".ouchi-ipam-cell.is-responding"),
    ).toHaveLength(0);
    expect(screen.queryByText(/アクティブIP 最終更新/)).toBeNull();
  });
});
