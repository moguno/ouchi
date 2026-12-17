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

  it("frames active IPs, badges unassigned responders outside DHCP with a question mark, and offers registration", async () => {
    const fetchActiveIps = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: 2,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: false,
          count: 2,
        },
      ],
      addresses: [
        { ip: "192.168.0.11", assigned: true, sources: [{ pluginId: 2 }] },
        {
          ip: "192.168.0.99",
          assigned: false,
          sources: [{ pluginId: 2, mac: "aa:bb:cc:dd:ee:ff" }],
        },
      ],
    });
    const onRegisterIp = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <IpamView
        data={data}
        fetchActiveIps={fetchActiveIps}
        onRegisterIp={onRegisterIp}
      />,
    );
    expect((await screen.findAllByText("?")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(
      container.querySelectorAll(".ouchi-ipam-unknown-badge"),
    ).toHaveLength(1);
    // The badge sits on the white unknown cell (.99).
    const unknownCell = container.querySelector(
      ".ouchi-ipam-cell.is-unknown.is-active",
    );
    expect(unknownCell).toBeTruthy();
    expect(unknownCell!.textContent).toBe("99?");
    // Blue frame on both the registered (.11) and the
    // unregistered (.99) responder.
    expect(container.querySelectorAll(".ouchi-ipam-cell.is-active")).toHaveLength(
      2,
    );
    expect(
      container.querySelector(".ouchi-ipam-cell.is-used.is-active"),
    ).toBeTruthy();
    expect(screen.getByText("応答中")).toBeTruthy();
    expect(screen.getByText("未登録（応答中）")).toBeTruthy();
    expect(screen.getByText(/アクティブIP 最終更新/)).toBeTruthy();
    expect(screen.getByText("未登録のアクティブIP")).toBeTruthy();
    expect(screen.getByText("aa:bb:cc:dd:ee:ff")).toBeTruthy();
    // Promotion goes through the ordinary register dialog.
    fireEvent.click(
      container.querySelector(".ouchi-ipam-unknown-badge")!.parentElement!,
    );
    expect(screen.getByText("192.168.0.99 の登録")).toBeTruthy();
    fireEvent.click(
      screen
        .getAllByRole("button", { name: "登録" })
        .find((button) => button.getAttribute("type") === "submit")!,
    );
    await waitFor(() =>
      expect(onRegisterIp).toHaveBeenCalledWith(
        { mode: "new" },
        "192.168.0.99",
        "n1",
      ),
    );
  });

  it("raises neither frames nor question-mark badges for a stale active-IP list", async () => {
    const fetchActiveIps = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: true,
      sources: [
        {
          pluginId: 2,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: true,
          count: 1,
        },
      ],
      addresses: [],
    });
    const { container } = render(
      <IpamView data={data} fetchActiveIps={fetchActiveIps} />,
    );
    expect(
      await screen.findByText(/古い情報のため応答中表示なし/),
    ).toBeTruthy();
    expect(
      container.querySelectorAll(".ouchi-ipam-unknown-badge"),
    ).toHaveLength(0);
    expect(container.querySelectorAll(".ouchi-ipam-cell.is-unknown")).toHaveLength(0);
    expect(container.querySelectorAll(".ouchi-ipam-cell.is-active")).toHaveLength(
      0,
    );
  });
  it("notes multiple sources in the freshness line, stale ones included", async () => {
    const fetchActiveIps = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: 2,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: false,
          count: 1,
        },
        {
          pluginId: 3,
          updatedAt: "2026-12-16T23:00:00.000Z",
          ttlSeconds: 600,
          stale: true,
          count: 5,
        },
      ],
      addresses: [
        { ip: "192.168.0.99", assigned: false, sources: [{ pluginId: 2 }] },
      ],
    });
    render(<IpamView data={data} fetchActiveIps={fetchActiveIps} />);
    expect(
      await screen.findByText(/送信元2件（うち1件は古い情報）/),
    ).toBeTruthy();
  });

  it("frames but does not badge unassigned active IPs inside the DHCP range", async () => {
    const fetchActiveIps = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: 2,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: false,
          count: 2,
        },
      ],
      addresses: [
        // .210 is inside the DHCP range (.201-.254): expected
        // responder, blue frame only. .99 is outside: badge.
        {
          ip: "192.168.0.210",
          assigned: false,
          sources: [{ pluginId: 2, mac: "11:22:33:44:55:66" }],
        },
        { ip: "192.168.0.99", assigned: false, sources: [{ pluginId: 2 }] },
      ],
    });
    const { container } = render(
      <IpamView data={data} fetchActiveIps={fetchActiveIps} />,
    );
    expect((await screen.findAllByText("?")).length).toBeGreaterThan(0);
    expect(screen.queryByText("Unknown")).toBeNull();
    expect(
      container.querySelectorAll(".ouchi-ipam-unknown-badge"),
    ).toHaveLength(1);
    // The badge sits on the white unknown cell (.99).
    const unknownCell = container.querySelector(
      ".ouchi-ipam-cell.is-unknown.is-active",
    );
    expect(unknownCell).toBeTruthy();
    expect(unknownCell!.textContent).toBe("99?");
    const dhcpCell = container.querySelector(
      ".ouchi-ipam-cell.is-reserved.is-active",
    );
    expect(dhcpCell).toBeTruthy();
    expect(dhcpCell!.textContent).toBe("210");
    // No badge, but the registration path stays: the cell is
    // clickable and the unassigned list keeps its button.
    expect(dhcpCell!.classList.contains("is-clickable")).toBe(true);
    fireEvent.click(dhcpCell as HTMLElement);
    expect(screen.getByText("192.168.0.210 の登録")).toBeTruthy();
  });

  it("shows observed MAC, vendor and hostname in the cell popup", async () => {
    const fetchActiveMacs = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: false,
      sources: [
        {
          pluginId: 3,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: false,
          count: 2,
        },
      ],
      entries: [
        {
          mac: "b8:27:eb:12:34:56",
          ip: "192.168.0.99",
          sources: [{ pluginId: 3, hostname: "raspberrypi" }],
        },
        {
          mac: "02:00:00:00:00:01",
          ip: "192.168.0.11",
          sources: [{ pluginId: 3 }],
        },
      ],
    });
    const { container } = render(
      <IpamView data={data} fetchActiveMacs={fetchActiveMacs} />,
    );
    // Unregistered cell (.99): popup with MAC and vendor on one
    // line, hostname on its own line below.
    await waitFor(() => expect(fetchActiveMacs).toHaveBeenCalled());
    fireEvent.mouseOver(cellByOctet(container, "99", "is-free"));
    const macLine = await screen.findByText(
      "b8:27:eb:12:34:56 ・ Raspberry Pi Foundation",
      undefined,
      // The vendor table is a lazy chunk; give it room under load.
      { timeout: 10000 },
    );
    expect(macLine.classList.contains("ouchi-ipam-popup-line")).toBe(true);
    const hostnameLine = screen.getByText("raspberrypi");
    expect(hostnameLine.classList.contains("ouchi-ipam-popup-line")).toBe(
      true,
    );
    expect(macLine.nextElementSibling).toBe(hostnameLine);
    // Registered cell (.11): MAC line joins the existing popup;
    // an unlisted OUI shows no vendor name.
    fireEvent.mouseOver(cellByOctet(container, "11", "is-used"));
    expect(screen.getByText("proxmox1")).toBeTruthy();
    const noHostnameLine = screen.getByText("02:00:00:00:00:01");
    expect(noHostnameLine.classList.contains("ouchi-ipam-popup-line")).toBe(
      true,
    );
    // No hostname observed: no empty line follows the MAC line.
    expect(noHostnameLine.nextElementSibling).toBeNull();
  });

  it("shows no MAC lines for a stale active-MAC list", async () => {
    const fetchActiveMacs = vi.fn().mockResolvedValue({
      networkId: 1,
      updatedAt: "2026-12-17T00:00:00.000Z",
      stale: true,
      sources: [
        {
          pluginId: 3,
          updatedAt: "2026-12-17T00:00:00.000Z",
          ttlSeconds: 600,
          stale: true,
          count: 1,
        },
      ],
      entries: [],
    });
    const { container } = render(
      <IpamView data={data} fetchActiveMacs={fetchActiveMacs} />,
    );
    await waitFor(() => expect(fetchActiveMacs).toHaveBeenCalled());
    fireEvent.mouseOver(cellByOctet(container, "99", "is-free"));
    expect(container.querySelector(".ouchi-ipam-popup")).toBeNull();
  });
});
