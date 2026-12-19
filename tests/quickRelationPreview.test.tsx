import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  PortalConnectorLayer,
  type RelationConnector,
} from "../src/portal/PortalConnectorLayer";
import { QuickRelationBuilder } from "../src/portal/QuickRelationBuilder";
import type { PortalDataV2, PortalRelation } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [{ id: "1", name: "LAN", accent: "blue" }],
  devices: [
    { id: "1", name: "dev1", category: "physical" },
    { id: "2", name: "dev2", category: "physical" },
  ] as PortalDataV2["devices"],
  interfaces: [
    { id: "11", deviceId: "1", name: "eth0", networkId: "1", ip: "192.168.0.1" },
    { id: "12", deviceId: "1", name: "eth1", networkId: "1", ip: "192.168.0.2" },
    { id: "21", deviceId: "2", name: "eth0", networkId: "1", ip: "192.168.0.3" },
  ],
  relationNames: [
    {
      id: "1",
      name: "接続",
      color: "#d63a2f",
      lineStart: "circle",
      lineEnd: "arrow",
      relationCount: 1,
    },
    {
      id: "2",
      name: "依存",
      color: "#1d6fd1",
      lineStart: "none",
      lineEnd: "arrow",
      relationCount: 0,
    },
  ],
  relations: [
    {
      id: "100",
      relationNameId: "1",
      relationName: "接続",
      fromDeviceId: "1",
      toDeviceId: "2",
      fromInterfaceId: "11",
      toInterfaceId: "21",
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "LAN",
      toLabel: "WAN",
      color: "#d63a2f",
      lineStart: "circle",
      lineEnd: "arrow",
    },
  ],
  services: [],
};

function renderBuilder() {
  const onPreviewChange = vi.fn<(relation: PortalRelation | null) => void>();
  const view = render(
    <QuickRelationBuilder
      data={data}
      onClose={() => {}}
      onDeleteRequest={() => {}}
      onPreviewChange={onPreviewChange}
      onSave={async () => {}}
    />,
  );
  const lastPreview = () =>
    onPreviewChange.mock.calls[onPreviewChange.mock.calls.length - 1]?.[0];
  return { onPreviewChange, lastPreview, ...view };
}

describe("QuickRelationBuilder preview line", () => {
  it("sends the draft once both endpoints are decided", async () => {
    const user = userEvent.setup();
    const { lastPreview } = renderBuilder();
    expect(lastPreview()).toBeNull();
    await user.selectOptions(screen.getByLabelText("始点"), "i:12");
    expect(lastPreview()).toBeNull();
    await user.selectOptions(screen.getByLabelText("終点"), "i:21");
    const preview = lastPreview();
    expect(preview?.fromInterfaceId).toBe("12");
    expect(preview?.toInterfaceId).toBe("21");
    expect(preview?.color).toBe("#d63a2f");
    await user.click(screen.getByRole("button", { name: "リセット" }));
    expect(lastPreview()).toBeNull();
  });

  it("sends no preview for an unchanged loaded relation, but does after an edit", async () => {
    const user = userEvent.setup();
    const { lastPreview } = renderBuilder();
    await user.selectOptions(screen.getByLabelText("始点"), "i:11");
    await user.selectOptions(screen.getByLabelText("終点"), "i:21");
    // The existing pair loads; its real line is already drawn.
    expect(screen.getByLabelText("始点ラベル")).toHaveValue("LAN");
    expect(lastPreview()).toBeNull();
    await user.type(screen.getByLabelText("始点ラベル"), "X");
    expect(lastPreview()?.fromInterfaceId).toBe("11");
    expect(lastPreview()?.toInterfaceId).toBe("21");
  });

  it("follows relation name and label edits in the preview", async () => {
    const user = userEvent.setup();
    const { lastPreview } = renderBuilder();
    await user.selectOptions(screen.getByLabelText("始点"), "i:12");
    await user.selectOptions(screen.getByLabelText("終点"), "i:21");
    await user.type(screen.getByLabelText("始点ラベル"), "uplink");
    expect(lastPreview()?.fromLabel).toBe("uplink");
    await user.type(screen.getByLabelText("終点ラベル"), "downlink");
    expect(lastPreview()?.toLabel).toBe("downlink");
    await user.selectOptions(screen.getByLabelText("関係"), "依存");
    expect(lastPreview()?.relationName).toBe("依存");
    expect(lastPreview()?.color).toBe("#1d6fd1");
    expect(lastPreview()?.fromLabel).toBe("uplink");
  });

  it("clears the preview on unmount", async () => {
    const user = userEvent.setup();
    const { lastPreview, unmount } = renderBuilder();
    await user.selectOptions(screen.getByLabelText("始点"), "i:12");
    await user.selectOptions(screen.getByLabelText("終点"), "i:21");
    expect(lastPreview()).not.toBeNull();
    unmount();
    expect(lastPreview()).toBeNull();
  });
});

describe("PortalConnectorLayer preview connector", () => {
  it("marks the preview connector and shows its name and labels", () => {
    const connector: RelationConnector = {
      id: "preview-0-0",
      kind: "relation",
      color: "#d63a2f",
      tooltip: "接続",
      preview: true,
      nameLabel: "接続",
      startLabel: "LAN",
      endLabel: "WAN",
      d: "M 0 0 L 100 0",
      startX: 0,
      startY: 0,
      endX: 100,
      endY: 0,
      startSide: "right",
      endSide: "left",
    };
    const { container } = render(
      <PortalConnectorLayer
        connectors={[connector]}
        handlers={{
          onPointerEnter: vi.fn(),
          onPointerLeave: vi.fn(),
          onPointerMove: vi.fn(),
        }}
      />,
    );
    const group = container.querySelector(".ouchi-relation-connector");
    expect(group?.classList.contains("is-preview")).toBe(true);
    expect(screen.getByText("LAN")).toBeInTheDocument();
    expect(screen.getByText("WAN")).toBeInTheDocument();
    const nameChip = container.querySelector(
      ".ouchi-relation-preview-name",
    );
    expect(nameChip?.textContent).toBe("接続");
    expect((nameChip as HTMLElement).style.left).toBe("50px");
    // Unsaved chips blink together with the preview line.
    expect(nameChip?.classList.contains("is-preview")).toBe(true);
    expect(screen.getByText("LAN").classList.contains("is-preview")).toBe(
      true,
    );
    expect(screen.getByText("WAN").classList.contains("is-preview")).toBe(
      true,
    );
  });
});
