import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { StatusView } from "../src/portal/StatusView";
import type { StatusResponseView } from "../src/portal/statusPresentation";
import type { PortalDataV2 } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [{ id: "n1", name: "おうちLAN", accent: "#5a54c4" }],
  devices: [
    { id: "1", name: "r2s", petname: "NanoPi-R2S", category: "network" },
    { id: "2", name: "beelink", petname: "Beelink", category: "physical" },
  ],
  interfaces: [
    {
      id: "i1",
      deviceId: "1",
      name: "eth0",
      networkId: "n1",
      ip: "192.168.0.19",
      monitorEnabled: true,
    },
    {
      id: "i2",
      deviceId: "2",
      name: "eth0",
      networkId: "n1",
      ip: "192.168.0.12",
    },
  ],
  relationNames: [],
  relations: [],
  services: [
    {
      id: "5",
      interfaceId: "i1",
      petname: "おうちGit",
      scheme: "https",
      port: 3000,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      iconKey: null,
      monitorEnabled: true,
    },
  ],
  settings: { domain: "ouchi.local", title: "テスト" },
};

const recent = new Date(Date.now() - 60_000).toISOString();
const status: StatusResponseView = {
  timeoutSeconds: 300,
  devices: [
    {
      id: 1,
      level: "warning",
      description: "ディスク使用率がしきい値を超えています",
      message: "ディスク90%",
      properties: {
        CPU: { type: "int", value: 28, unit: "%" },
        MemFree: { type: "range-int", current: 10, max: 128, unit: "GB" },
        Disks: {
          type: "map",
          items: {
            sda: { type: "range-int", current: 20, max: 240, unit: "GB" },
            sdb: { type: "range-int", current: 310, max: 400, unit: "GB" },
          },
        },
      },
      lastModified: recent,
      timedOut: false,
      effectiveLevel: "warning",
      aggregatedLevel: "warning",
    },
    {
      id: 2,
      level: "healthy",
      description: "ok",
      properties: {
        CPU: { type: "int", value: 6, unit: "%" },
      },
      lastModified: new Date(Date.now() - 3_600_000).toISOString(),
      timedOut: true,
      effectiveLevel: "err",
      aggregatedLevel: "err",
    },
  ],
  services: [
    {
      id: 5,
      deviceId: 1,
      level: "healthy",
      description: "正常稼働",
      properties: {},
      lastModified: recent,
      timedOut: false,
      effectiveLevel: "healthy",
      monitorEnabled: true,
    },
  ],
};

describe("StatusView", () => {
  it("renders device cards with metric rows and hides stale metrics", () => {
    render(
      <StatusView
        cardKeys={[
          { key: "CPU" },
          { key: "MemFree", label: "空きメモリ" },
          { key: "Disks" },
        ]}
        data={data}
        status={status}
      />,
    );
    expect(screen.getByRole("heading", { name: "ステータス" })).toBeTruthy();
    expect(screen.getByText("NanoPi-R2S")).toBeTruthy();
    // A labelled key shows its label instead of the key name.
    expect(screen.getAllByText("空きメモリ").length).toBeGreaterThan(0);
    expect(screen.queryByText("MemFree")).toBeNull();
    expect(screen.getByText("28 %")).toBeTruthy();
    expect(screen.getByText("10 / 128 GB")).toBeTruthy();
    // Array elements stack with their labels as keys.
    expect(screen.getByText("sda")).toBeTruthy();
    expect(screen.getByText("sdb")).toBeTruthy();
    expect(screen.getByText("20 / 240 GB")).toBeTruthy();
    expect(screen.getByText("310 / 400 GB")).toBeTruthy();
    // Services are not listed on the cards (2026-12-07).
    expect(screen.queryByText("おうちGit")).toBeNull();
    // The timed-out device keeps its chip but its metrics read as
    // unknown — stale numbers must not look alive.
    expect(screen.getByText("ステータス不明")).toBeTruthy();
    expect(screen.queryByText("6 %")).toBeNull();
  });

  it("warns when reports exist but the display profile hides every metric", () => {
    const onOpenMonitoringSettings = vi.fn();
    const { rerender } = render(
      <StatusView
        cardKeys={[]}
        data={data}
        onOpenMonitoringSettings={onOpenMonitoringSettings}
        status={status}
      />,
    );
    expect(screen.getByText("表示キーを設定してください")).toBeTruthy();
    expect(screen.queryByText("28 %")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "監視設定" }));
    expect(onOpenMonitoringSettings).toHaveBeenCalledTimes(1);
    // With "*" the same reports all show and the warning is gone.
    rerender(<StatusView cardKeys={[{ key: "*" }]} data={data} status={status} />);
    expect(screen.queryByText(/表示キーが未設定のため/)).toBeNull();
    expect(screen.getByText("28 %")).toBeTruthy();
  });

  it("sections the cards by network, launcher-style", () => {
    const grouped: PortalDataV2 = {
      ...data,
      networks: [
        { id: "n1", name: "おうちLAN", cidr: "192.168.0.0/24", accent: "#3b6fd4" },
        { id: "n2", name: "OCI", cidr: "192.168.253.0/24", accent: "#c7509b" },
      ],
      devices: [
        ...data.devices,
        { id: "3", name: "kuro", petname: "OCI-Kuro", category: "vm" },
        { id: "4", name: "notion", petname: "Notion", category: "physical" },
      ],
      interfaces: [
        ...data.interfaces,
        // Device 1 also sits on the second network: its card
        // appears in both sections.
        {
          id: "i9",
          deviceId: "1",
          name: "eth1",
          networkId: "n2",
          ip: "192.168.253.19",
        },
        {
          id: "i3",
          deviceId: "3",
          name: "eth0",
          networkId: "n2",
          ip: "192.168.253.1",
        },
      ],
    };
    render(
      <StatusView
        cardKeys={[]}
        data={grouped}
        status={status}
      />,
    );
    expect(
      screen.getByRole("heading", { name: /おうちLAN192/ }),
    ).toBeTruthy();
    expect(screen.getByRole("heading", { name: /OCI192/ })).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: /ネットワークなし/ }),
    ).toBeTruthy();
    expect(screen.getByText("192.168.0.0/24")).toBeTruthy();
    // NanoPi-R2S is on both networks, so its card renders twice;
    // Notion has no interface and lands in the no-network section.
    expect(screen.getAllByText("NanoPi-R2S")).toHaveLength(2);
    expect(screen.getByText("Notion")).toBeTruthy();
    expect(screen.getByText("OCI-Kuro")).toBeTruthy();
  });

  it("opens the detail popup with the full status and spec when a card is clicked", () => {
    const longNote =
      "とても長い補足テキストです。カードでは見切れてしまうので詳細ウインドウで全文を表示します。";
    const withSpec: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              properties: {
                ...device.properties,
                Note: { type: "long-string", value: longNote },
              },
              spec: {
                properties: {
                  OS: { type: "long-string", value: "Armbian 26.11 trixie" },
                  Cores: { type: "int", value: 4 },
                },
                lastModified: recent,
              },
            }
          : device,
      ),
    };
    render(<StatusView cardKeys={[]} data={data} status={withSpec} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    // The status side: every property, untruncated. The report's
    // summary description is not repeated here (2026-12-07).
    expect(screen.getByText(longNote)).toBeTruthy();
    // The spec side rides along in its own section.
    expect(screen.getByText("スペック")).toBeTruthy();
    expect(screen.getByText("Armbian 26.11 trixie")).toBeTruthy();

    // Escape dismisses the popup.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the reachability band in the detail popup", () => {
    const reachData: PortalDataV2 = {
      ...data,
      interfaces: [
        {
          id: "11",
          deviceId: "1",
          name: "eth0",
          networkId: "n1",
          ip: "192.168.0.19",
          monitorEnabled: true,
        },
      ],
    };
    const reachStatus: StatusResponseView = {
      ...status,
      interfaces: [
        {
          id: 11,
          deviceId: 1,
          level: "warning",
          description: "ping loss 12%",
          message: "パケットロス 12%",
          properties: {},
          lastModified: recent,
          timedOut: false,
          effectiveLevel: "warning",
          monitorEnabled: true,
        },
      ],
    };
    render(<StatusView cardKeys={[]} data={reachData} status={reachStatus} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.getByText("ヘルスチェック")).toBeTruthy();
    const band = screen.getByText(/パケットロス 12%/);
    expect(band.className).toContain("ouchi-status-reach--warning");
  });

  it("keeps the device status message out of the detail popup", () => {
    // Each popup section shows only its own API's reports: the
    // device status message belongs to the card bubble, not to
    // any popup section (2026-12-07).
    const msgStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((deviceEntry) =>
        deviceEntry.id === 1
          ? { ...deviceEntry, message: "ディスク 88.7%" }
          : deviceEntry,
      ),
    };
    render(<StatusView cardKeys={[]} data={data} status={msgStatus} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.queryByText("ディスク 88.7%")).toBeNull();
  });

  it("says the spec is unreported in the detail popup when there is none", () => {
    render(<StatusView cardKeys={[]} data={data} status={status} />);
    fireEvent.click(screen.getByText("Beelink"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      screen.getByText("スペックはまだ報告されていません"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

});
