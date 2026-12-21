import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RelationFilterBar } from "../src/portal/PortalBoard";
import {
  JUMP_RELATION_MODE_KEY,
  hasJumpRelation,
  jumpSystemRelations,
} from "../src/portal/systemRelations";
import type { PortalDataV2 } from "../src/portal/types";

function data(overrides: Partial<PortalDataV2> = {}): PortalDataV2 {
  return {
    version: 2,
    networks: [{ id: "1", name: "おうちLAN", accent: "blue" }],
    devices: [
      {
        id: "1",
        name: "sandbox",
        category: "vm",
        managementInterfaceId: "11",
      },
      {
        id: "2",
        name: "omv",
        category: "physical",
        managementInterfaceId: "12",
        jumpDeviceId: 1,
      },
      {
        id: "3",
        name: "nanopi-r2s",
        category: "physical",
        managementInterfaceId: null,
        jumpDeviceId: 1,
      },
    ],
    interfaces: [
      {
        id: "11",
        deviceId: "1",
        name: "eth0",
        networkId: "1",
        ip: "192.168.0.32",
      },
      {
        id: "12",
        deviceId: "2",
        name: "eth0",
        networkId: "1",
        ip: "192.168.0.21",
      },
      {
        id: "13",
        deviceId: "3",
        name: "eth0",
        networkId: "1",
        ip: "192.168.0.19",
      },
    ],
    services: [],
    relationNames: [],
    relations: [],
    ...overrides,
  } as PortalDataV2;
}

describe("jump system relation derivation", () => {
  it("derives jump-to-target relations anchored on management interfaces", () => {
    const relations = jumpSystemRelations(data());
    // nanopi-r2s has no management interface, so it draws no line.
    expect(relations).toHaveLength(1);
    expect(relations[0]).toMatchObject({
      relationName: "踏み台",
      fromDeviceId: "1",
      toDeviceId: "2",
      fromInterfaceId: "11",
      toInterfaceId: "12",
      fromServiceId: null,
      toServiceId: null,
      lineStart: "circle",
      lineEnd: "arrow",
    });
  });

  it("draws no line when the jump device has no management interface", () => {
    const noJumpManagement = data();
    noJumpManagement.devices[0].managementInterfaceId = null;
    expect(jumpSystemRelations(noJumpManagement)).toHaveLength(0);
  });

  it("ignores jump settings pointing at missing or self devices", () => {
    const broken = data();
    broken.devices[1].jumpDeviceId = 99;
    broken.devices[2].jumpDeviceId = 3;
    broken.devices[2].managementInterfaceId = "13";
    expect(jumpSystemRelations(broken)).toHaveLength(0);
    expect(hasJumpRelation(broken)).toBe(false);
  });

  it("reports a jump relation when any device has a jump device", () => {
    expect(hasJumpRelation(data())).toBe(true);
    const none = data();
    none.devices.forEach((device) => {
      device.jumpDeviceId = null;
    });
    expect(hasJumpRelation(none)).toBe(false);
  });
});

describe("RelationFilterBar system relation chip", () => {
  it("shows the 踏み台 chip with a square mark and cycles its own mode key", async () => {
    const user = userEvent.setup();
    const onCycle = vi.fn();
    const { container } = render(
      <RelationFilterBar
        onCycle={onCycle}
        relationNames={[
          {
            id: "1",
            name: "接続",
            color: "#0f766e",
            lineStart: "circle",
            lineEnd: "circle",
            relationCount: 1,
          },
        ]}
        showJumpRelation
      />,
    );
    const userDot = container.querySelector(
      ".ouchi-relation-filter-dot:not(.ouchi-relation-filter-dot--system)",
    );
    expect(userDot).not.toBeNull();
    const chip = screen.getByRole("button", {
      name: "関係フィルター 踏み台（選択時のみ）",
    });
    expect(
      chip.querySelector(".ouchi-relation-filter-dot--system"),
    ).not.toBeNull();
    await user.click(chip);
    expect(onCycle).toHaveBeenCalledWith(JUMP_RELATION_MODE_KEY);
    expect(JUMP_RELATION_MODE_KEY).not.toBe("踏み台");
  });

  it("renders the bar for the system relation alone", () => {
    render(
      <RelationFilterBar onCycle={vi.fn()} relationNames={[]} showJumpRelation />,
    );
    expect(
      screen.getByRole("button", {
        name: "関係フィルター 踏み台（選択時のみ）",
      }),
    ).toBeInTheDocument();
  });
});
