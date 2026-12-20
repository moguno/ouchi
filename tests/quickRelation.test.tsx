import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { QuickRelationBuilder } from "../src/portal/QuickRelationBuilder";
import type { PortalDataV2 } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [
    { id: "1", name: "LAN", accent: "blue" },
    { id: "2", name: "WAN", accent: "red" },
  ],
  devices: [
    { id: "1", name: "dev1", category: "physical" },
    { id: "2", name: "dev2", category: "physical" },
  ] as PortalDataV2["devices"],
  interfaces: [
    { id: "11", deviceId: "1", name: "eth0", networkId: "1", ip: "192.168.0.1" },
    { id: "12", deviceId: "1", name: "eth1", networkId: "1", ip: "192.168.0.2" },
    { id: "13", deviceId: "1", name: "eth2", networkId: "2", ip: "10.0.0.2" },
    { id: "21", deviceId: "2", name: "eth0", networkId: "1", ip: "192.168.0.3" },
  ],
  relationNames: [
    {
      id: "1",
      name: "接続",
      color: "#6259d8",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 1,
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
      color: "#6259d8",
      lineStart: "circle",
      lineEnd: "circle",
    },
  ],
  services: [
    {
      id: "31",
      deviceId: "2",
      interfaceId: "21",
      petname: "Web",
      scheme: "http",
      port: 80,
      protocol: "tcp",
      topPath: "/",
      iconKey: null,
    } as PortalDataV2["services"][number],
  ],
};

function renderBuilder(overrides = {}) {
  const onSave = vi.fn(async (_relation: unknown) => {});
  const onDeleteRequest = vi.fn();
  render(
    <QuickRelationBuilder
      data={data}
      onClose={() => {}}
      onDeleteRequest={onDeleteRequest}
      onSave={onSave}
      {...overrides}
    />,
  );
  return { onSave, onDeleteRequest };
}

describe("QuickRelationBuilder", () => {
  it("loads an existing pair chosen from the dropdowns", async () => {
    const user = userEvent.setup();
    const { onDeleteRequest } = renderBuilder();
    await user.selectOptions(screen.getByLabelText("始点"), "i:11");
    await user.selectOptions(screen.getByLabelText("終点"), "i:21");
    expect(screen.getByLabelText("始点ラベル")).toHaveValue("LAN");
    expect(screen.getByLabelText("終点ラベル")).toHaveValue("WAN");
    await user.click(screen.getByRole("button", { name: "削除" }));
    expect(onDeleteRequest).toHaveBeenCalledWith("100");
  });

  it("registers a new relation with a service endpoint", async () => {
    const user = userEvent.setup();
    const { onSave } = renderBuilder();
    await user.selectOptions(screen.getByLabelText("始点"), "i:12");
    await user.selectOptions(screen.getByLabelText("終点"), "s:31");
    await user.type(screen.getByLabelText("始点ラベル"), "A");
    await user.click(screen.getByRole("button", { name: "登録" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    const relation = onSave.mock.calls[0]![0] as never as {
      fromInterfaceId: string;
      toServiceId: string;
      toInterfaceId: string | null;
      fromLabel: string;
      relationName: string;
    };
    expect(relation.fromInterfaceId).toBe("12");
    expect(relation.toServiceId).toBe("31");
    expect(relation.toInterfaceId).toBeNull();
    expect(relation.fromLabel).toBe("A");
    expect(relation.relationName).toBe("接続");
  });

  it("picks an endpoint from a device card via the interface popup", async () => {
    const user = userEvent.setup();
    renderBuilder();
    const card = document.createElement("div");
    card.dataset.deviceId = "1";
    card.dataset.interfaceId = "11";
    document.body.appendChild(card);
    await user.click(
      screen.getByRole("button", { name: "始点を地図で指定" }),
    );
    fireEvent.click(card);
    const popup = await screen.findByLabelText("dev1のインターフェース");
    // Only the interfaces in the clicked card's network are
    // candidates; eth2 belongs to another network.
    expect(popup.textContent).not.toContain("eth2");
    await user.click(
      Array.from(popup.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("eth1"),
      )!,
    );
    expect(screen.getByLabelText("始点")).toHaveValue("i:12");
    card.remove();
  });

  it("reads a single-interface device card without the popup", async () => {
    const user = userEvent.setup();
    renderBuilder();
    const card = document.createElement("div");
    card.dataset.deviceId = "2";
    card.dataset.interfaceId = "21";
    document.body.appendChild(card);
    await user.click(
      screen.getByRole("button", { name: "始点を地図で指定" }),
    );
    fireEvent.click(card);
    expect(screen.getByLabelText("始点")).toHaveValue("i:21");
    expect(screen.queryByLabelText("dev2のインターフェース")).toBeNull();
    card.remove();
  });

  it("reads the lone interface in the clicked network directly", async () => {
    const user = userEvent.setup();
    renderBuilder();
    const card = document.createElement("div");
    card.dataset.deviceId = "1";
    card.dataset.interfaceId = "13";
    document.body.appendChild(card);
    await user.click(
      screen.getByRole("button", { name: "始点を地図で指定" }),
    );
    fireEvent.click(card);
    // dev1 has three interfaces overall, but only eth2 is in the
    // clicked card's network, so there is nothing to choose.
    expect(screen.getByLabelText("始点")).toHaveValue("i:13");
    expect(screen.queryByLabelText("dev1のインターフェース")).toBeNull();
    card.remove();
  });

  it("moves by dragging the head handle", () => {
    renderBuilder();
    const windowEl = screen.getByLabelText("クイック関係構築");
    const head = windowEl.querySelector(".ouchi-quick-relation-head")!;
    fireEvent.pointerDown(head, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.pointerMove(window, { clientX: 110, clientY: 60 });
    fireEvent.pointerUp(window);
    expect(windowEl).toHaveStyle({ left: "100px", top: "50px" });
  });

  it("loads a relation from a line-click request and resets", async () => {
    const user = userEvent.setup();
    renderBuilder({ loadRequest: { relationId: "100", nonce: 1 } });
    expect(screen.getByLabelText("始点")).toHaveValue("i:11");
    expect(screen.getByLabelText("終点")).toHaveValue("i:21");
    await user.click(screen.getByRole("button", { name: "リセット" }));
    expect(screen.getByLabelText("始点")).toHaveValue("");
    expect(screen.getByRole("button", { name: "削除" })).toBeDisabled();
  });

  it("closes with the ✕ button (back to browsing mode)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderBuilder({ onClose });
    await user.click(
      screen.getByRole("button", { name: "クイック関係構築を閉じる" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
