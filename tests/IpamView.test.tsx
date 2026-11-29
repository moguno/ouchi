import { fireEvent, render, screen } from "@testing-library/react";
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
    const { container } = render(<IpamView data={data} onBack={() => {}} />);
    expect(screen.getByRole("heading", { name: "IPAM" })).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "ポータルに戻る" }),
    ).toBeTruthy();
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

  it("calls onBack from the header button", () => {
    const onBack = vi.fn();
    render(<IpamView data={data} onBack={onBack} />);
    fireEvent.click(screen.getByRole("button", { name: "ポータルに戻る" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("pops up the device and interface on a used cell hover", () => {
    const { container } = render(<IpamView data={data} onBack={() => {}} />);
    const cell = container.querySelector(".ouchi-ipam-cell.is-used");
    expect(cell).toBeTruthy();
    fireEvent.mouseOver(cell as HTMLElement);
    expect(screen.getByText("fortigate")).toBeTruthy();
    expect(screen.getByText(/lan ・ 192\.168\.0\.1/)).toBeTruthy();
  });

  it("colors used cells by device category and labels them in the legend", () => {
    const { container } = render(<IpamView data={data} onBack={() => {}} />);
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
    render(<IpamView data={data} onBack={() => {}} />);
    const select = screen.getByLabelText("ネットワーク") as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "n2" } });
    expect(screen.getByText(/CIDRが設定されていないため/)).toBeTruthy();
  });

  it("drills down from the /16 block view into a /24 block", () => {
    const { container } = render(<IpamView data={data} onBack={() => {}} />);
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
});
