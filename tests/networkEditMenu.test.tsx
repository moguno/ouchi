import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { IconBoard, ListBoard } from "../src/portal/PortalBoard";
import type { PortalDataV2 } from "../src/portal/types";

// Network hamburger menu (2026-12-19): ネットワークを編集 on the
// map network frame (icon and list headings alike), opening the
// management screen with the network selected. Absent when no
// edit handler is passed (demo / read-only).
const data: PortalDataV2 = {
  version: 2,
  networks: [
    {
      id: "2",
      name: "おうちLAN",
      iconKey: null,
      cidr: "192.168.0.0/24",
      accent: "#2f5067",
    },
  ],
  devices: [],
  interfaces: [],
  relationNames: [],
  relations: [],
  services: [],
};

const shared = {
  data,
  demoMode: false,
  onDemoServiceClick: () => undefined,
  onSelect: () => undefined,
  onSelectService: () => undefined,
};

describe("network edit menu", () => {
  it("icon board: ネットワークを編集 passes the network id", () => {
    const onEditNetwork = vi.fn();
    render(
      <IconBoard
        {...shared}
        allowRemoteIcons={false}
        iconBaseUrl=""
        onEditNetwork={onEditNetwork}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "おうちLANのメニュー" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "ネットワークを編集" }),
    );
    expect(onEditNetwork).toHaveBeenCalledWith("2");
  });

  it("list board: ネットワークを編集 passes the network id", () => {
    const onEditNetwork = vi.fn();
    render(<ListBoard {...shared} onEditNetwork={onEditNetwork} />);
    fireEvent.click(
      screen.getByRole("button", { name: "おうちLANのメニュー" }),
    );
    fireEvent.click(
      screen.getByRole("menuitem", { name: "ネットワークを編集" }),
    );
    expect(onEditNetwork).toHaveBeenCalledWith("2");
  });

  it("label and counts sit left, the menu at the right end", () => {
    const follows = (a: Element, b: Element) =>
      Boolean(
        a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
      );
    const icon = render(
      <IconBoard
        {...shared}
        allowRemoteIcons={false}
        iconBaseUrl=""
        onEditNetwork={() => undefined}
      />,
    );
    const label = screen.getByText("おうちLAN");
    const cidr = screen.getByText("192.168.0.0/24");
    const menu = screen.getByRole("button", { name: "おうちLANのメニュー" });
    expect(follows(label, cidr)).toBe(true);
    expect(follows(cidr, menu)).toBe(true);
    icon.unmount();

    render(<ListBoard {...shared} onEditNetwork={() => undefined} />);
    const listLabel = screen.getByText("おうちLAN");
    const count = screen.getByText(/デバイス 0台/);
    const listMenu = screen.getByRole("button", {
      name: "おうちLANのメニュー",
    });
    expect(follows(listLabel, count)).toBe(true);
    expect(follows(count, listMenu)).toBe(true);
  });

  it("no menu without an edit handler (demo / read-only)", () => {
    render(
      <IconBoard {...shared} allowRemoteIcons={false} iconBaseUrl="" />,
    );
    expect(
      screen.queryByRole("button", { name: "おうちLANのメニュー" }),
    ).toBeNull();
  });
});
