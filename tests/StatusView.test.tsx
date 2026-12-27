import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/portal/terminal/TerminalDialog", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../src/portal/terminal/TerminalDialog")
    >();
  return {
    ...actual,
    TerminalDialog: ({ target }: { target: unknown }) => (
      <div aria-label="ターミナル" role="dialog">
        {JSON.stringify(target)}
      </div>
    ),
  };
});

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
      deviceId: "1",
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
      properties: {
        CPU: { type: "int", value: 28, unit: "%", important: true },
        MemFree: {
          type: "range-int",
          current: 10,
          max: 128,
          unit: "GB",
          important: true,
        },
        Disks: {
          type: "map",
          important: true,
          items: {
            sda: { type: "range-int", current: 20, max: 240, unit: "GB" },
            sdb: { type: "range-int", current: 310, max: 400, unit: "GB" },
          },
          alarm: { level: "warning", message: "ディスク90%" },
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
        CPU: { type: "int", value: 6, unit: "%", important: true },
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
  it("focusDeviceId selects that card and scrolls it into view", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const { container } = render(
      <StatusView data={data} focusDeviceId="2" status={status} />,
    );
    const card = container.querySelector(
      '[data-status-device-id="2"]',
    );
    expect(card?.className).toContain("is-selected");
    expect(
      container.querySelector('[data-status-device-id="1"]')?.className,
    ).not.toContain("is-selected");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  });

  it("renders device cards with metric rows and hides stale metrics", () => {
    render(<StatusView data={data} status={status} />);
    expect(screen.getByRole("heading", { name: "ステータス" })).toBeTruthy();
    expect(screen.getByText("NanoPi-R2S")).toBeTruthy();
    // The card shows the keys the reporter flagged important,
    // under their key names.
    expect(screen.getByText("MemFree")).toBeTruthy();
    expect(screen.getByText("28 %")).toBeTruthy();
    expect(screen.getByText("10 / 128 GB")).toBeTruthy();
    // Array elements stack with their labels as keys.
    expect(screen.getByText("sda")).toBeTruthy();
    expect(screen.getByText("sdb")).toBeTruthy();
    expect(screen.getByText("20 / 240 GB")).toBeTruthy();
    expect(screen.getByText("310 / 400 GB")).toBeTruthy();
    // Services are not listed on the cards (2026-12-07).
    expect(screen.queryByText("おうちGit")).toBeNull();
    // The timed-out device's metrics read as unknown — stale
    // numbers must not look alive.
    expect(screen.getAllByText("デバイス情報不明").length).toBeGreaterThan(0);
    expect(screen.queryByText("6 %")).toBeNull();
  });

  it("shows the map view's alarm bubble on cards, cycling several alarms", () => {
    vi.useFakeTimers();
    try {
      const alarmed: StatusResponseView = {
        ...status,
        devices: status.devices.map((device) =>
          device.id === 1
            ? {
                ...device,
                level: "err",
                effectiveLevel: "err",
                aggregatedLevel: "err",
                properties: {
                  CPU: {
                    type: "int",
                    value: 97,
                    unit: "%",
                    important: true,
                    alarm: { level: "warning", message: "CPU高負荷" },
                  },
                  Disks: {
                    type: "map",
                    important: true,
                    items: {
                      sda: {
                        type: "range-int",
                        current: 310,
                        max: 400,
                        unit: "GB",
                      },
                    },
                    alarm: { level: "err", message: "ディスク90%" },
                  },
                },
              }
            : device,
        ),
      };
      const { container } = render(
        <StatusView data={data} status={alarmed} />,
      );
      // Worst alarm colours the bubble; its words cycle every 3s,
      // with the cycle position badge inside (2026-12-22).
      const bubble = container.querySelector(
        ".ouchi-status-bubble--alert",
      );
      expect(bubble?.textContent).toBe("CPU高負荷1/2");
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(bubble?.textContent).toBe("ディスク90%2/2");
      // The timed-out device carries the purple timeout bubble.
      const timeout = container.querySelector(
        ".ouchi-status-bubble--timeout",
      );
      expect(timeout?.textContent).toBe("デバイス情報不明");
      // The header warning/error chip is abolished (2026-12-14):
      // the bubble carries the alarm state on its own.
      expect(container.querySelector(".ouchi-status-chip")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dims the card of a monitoring-off device", () => {
    const unmonitored: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) =>
        device.id === "2" ? { ...device, monitorEnabled: false } : device,
      ),
    };
    render(<StatusView data={unmonitored} status={status} />);
    const card = screen.getByText("Beelink").closest("article");
    expect(card?.className).toContain("is-unmonitored");
    const monitored = screen.getByText("NanoPi-R2S").closest("article");
    expect(monitored?.className).not.toContain("is-unmonitored");
  });

  it("shows only the important-flagged keys on cards, without any warning banner", () => {
    const partial: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              properties: {
                CPU: { type: "int", value: 28, unit: "%", important: true },
                MemFree: { type: "range-int", current: 10, max: 128, unit: "GB" },
              },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={partial} />);
    expect(screen.getByText("28 %")).toBeTruthy();
    // MemFree carries no flag, so it stays off the card — and no
    // "configure the display" warning exists anymore (2026-12-10:
    // the display profile was abolished for the flag).
    expect(screen.queryByText("10 / 128 GB")).toBeNull();
    expect(screen.queryByText("表示キーを設定してください")).toBeNull();
  });

  it("groups the cards by category only, one card per device", () => {
    const grouped: PortalDataV2 = {
      ...data,
      networks: [
        { id: "n1", name: "おうちLAN", cidr: "192.168.0.0/24", accent: "#3b6fd4" },
        { id: "n2", name: "OCI", cidr: "192.168.253.0/24", accent: "#c7509b" },
      ],
      devices: [
        ...data.devices.map((device) =>
          device.id === "1"
            ? { ...device, managementInterfaceId: "i1" }
            : device,
        ),
        { id: "3", name: "kuro", petname: "OCI-Kuro", category: "vm" },
        { id: "4", name: "notion", petname: "Notion", category: "service" },
      ],
      interfaces: [
        ...data.interfaces,
        // Device 1 also sits on the second network: still one
        // card, naming both networks (2026-12-20 A案).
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
    render(<StatusView data={grouped} status={status} />);
    // No network sections: the only headings are the category
    // groups, in category order, with count pills.
    const categoryLabels = ["ネットワーク機器", "物理マシン", "VM", "SaaS"];
    const categoryHeadings = screen
      .getAllByRole("heading", { level: 2 })
      .map((heading) => heading.textContent ?? "")
      .filter((text) =>
        categoryLabels.some((label) => text.startsWith(label)),
      );
    expect(categoryHeadings).toHaveLength(4);
    expect(categoryHeadings[0]).toContain("ネットワーク機器");
    expect(categoryHeadings[1]).toContain("物理マシン");
    expect(categoryHeadings[2]).toContain("VM");
    expect(categoryHeadings[3]).toContain("SaaS");
    // NanoPi-R2S is on both networks but renders once; its card
    // names both networks and lists every interface's IP, the
    // management one marked.
    expect(screen.getAllByText("NanoPi-R2S")).toHaveLength(1);
    expect(screen.getByText("Notion")).toBeTruthy();
    expect(screen.getByText("OCI-Kuro")).toBeTruthy();
    const nanoCard =
      screen.getByText("NanoPi-R2S").closest("article")
        ?.textContent ?? "";
    expect(nanoCard).toContain("おうちLAN・OCI");
    expect(nanoCard).toContain("192.168.0.19（管理）");
    expect(nanoCard).toContain("192.168.253.19");
    expect(nanoCard).not.toContain("192.168.253.19（管理）");
  });

  it("offers the admin web UI in the connect menu and hides the button when everything is off", () => {
    const withWeb: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) =>
        device.id === "2"
          ? {
              ...device,
              adminWebEnabled: true,
              adminWebScheme: "https" as const,
              adminWebPort: 8443,
            }
          : { ...device, sshEnabled: false },
      ),
    };
    render(<StatusView data={withWeb} status={status} />);
    // Device 1 has SSH switched off and no admin web UI: no button.
    expect(
      screen.queryByRole("button", { name: "NanoPi-R2Sのメニュー" }),
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Beelinkのメニュー" }));
    expect(
      screen.getByRole("menuitem", { name: "SSHで接続" }).getAttribute("href"),
    ).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "SFTPで接続" })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "管理画面を開く" }).getAttribute("href"),
    ).toBe("https://192.168.0.12:8443/");
  });


  it("shows the menu button for edit/announcement even with no maintenance targets", () => {
    const allOff: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) => ({
        ...device,
        sshEnabled: false,
      })),
    };
    const onEditDevice = vi.fn();
    render(
      <StatusView
        data={allOff}
        onEditDevice={onEditDevice}
        onEditDeviceAnnouncement={() => undefined}
        status={status}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "NanoPi-R2Sのメニュー" }),
    );
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels).toEqual(["デバイスを編集", "アナウンスを設定"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "デバイスを編集" }));
    expect(onEditDevice).toHaveBeenCalledWith("1");
  });

  it("offers copyable ssh -J commands and the forwarded admin URL behind a jump device", () => {
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    const jumped: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) =>
        device.id === "2"
          ? {
              ...device,
              ssh: { user: "moguno", port: 22 },
              sshPort: null,
              jumpDeviceId: 1,
              adminWebEnabled: true,
              adminWebScheme: "https" as const,
              adminWebPort: 8443,
              adminForwardInterfaceId: "i1",
              adminForwardPort: 18443,
            }
          : {
              ...device,
              ssh: { user: "admin", port: 2222 },
              sshPort: 2222,
            },
      ),
    };
    render(<StatusView data={jumped} status={status} />);
    fireEvent.click(screen.getByRole("button", { name: "Beelinkのメニュー" }));
    // SSH opens the built-in terminal over the jump chain.
    const sshItem = screen.getByRole("menuitem", { name: "SSHで接続" });
    expect(
      screen.queryByRole("menuitem", { name: "SSHコマンドをコピー" }),
    ).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "SFTPで接続" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "SFTPコマンドをコピー" })).toBeNull();
    expect(
      screen.getByRole("menuitem", { name: "管理画面を開く" }).getAttribute("href"),
    ).toBe("https://192.168.0.19:18443/");
    fireEvent.click(sshItem);
    // The terminal target carries the jump hop and destination
    // ledger usernames.
    const terminal = screen.getByRole("dialog", { name: "ターミナル" });
    expect(terminal.textContent).toContain('"username":"moguno"');
    expect(terminal.textContent).toContain('"username":"admin"');
    expect(terminal.textContent).toContain('"host":"192.168.0.19"');
    expect(writeText).not.toHaveBeenCalled();
  });

  it("picking SSH from a card's connect menu does not open the detail popup", () => {
    render(<StatusView data={data} status={status} />);
    fireEvent.click(
      screen.getByRole("button", { name: "NanoPi-R2Sのメニュー" }),
    );
    fireEvent.click(screen.getByRole("menuitem", { name: "SSHで接続" }));
    // The terminal opens; the card detail popup does not.
    expect(screen.getByRole("dialog", { name: "ターミナル" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: /詳細/ })).toBeNull();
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
                  Machine: { type: "short-string", value: "rockchip64" },
                  Hostname: { type: "short-string", value: "nanopi-r2s" },
                },
                lastModified: recent,
              },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={withSpec} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeTruthy();
    // The status side: every property, untruncated. The report's
    // summary description is not repeated here (2026-12-07).
    expect(screen.getByText(longNote)).toBeTruthy();
    // The spec side rides along in its own section — naming
    // facts included, since identity folded into spec
    // (2026-12-10); there is no identity section anymore.
    expect(screen.getByText("スペック")).toBeTruthy();
    expect(screen.getByText("Armbian 26.11 trixie")).toBeTruthy();
    expect(screen.queryByText("アイデンティティ")).toBeNull();
    expect(screen.getByText("rockchip64")).toBeTruthy();
    expect(screen.getByText("nanopi-r2s")).toBeTruthy();
    const text = dialog.textContent ?? "";
    expect(text.indexOf("リソース")).toBeLessThan(text.indexOf("スペック"));

    // Escape dismisses the popup.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows the integrated band in the detail popup", () => {
    // The popup's single band mirrors the opened card's bubble:
    // here the reachability (active) NG wins the tiers, so the
    // band carries its message — and the health section itself
    // keeps only the plain reachability line.
    const reachStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              activeExpected: true,
              active: {
                active: false,
                message: "ping 応答なし",
                lastModified: recent,
                timedOut: false,
                effectiveLevel: "err",
              },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={reachStatus} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.getByText("ヘルスチェック")).toBeTruthy();
    const dialog = screen.getByRole("dialog");
    const band = dialog.querySelector(".ouchi-status-reach");
    expect(band?.className).toContain("ouchi-status-reach--alert");
    expect(band?.textContent).toBe("ping 応答なし");
    // The band sits above the sections, and the health section
    // keeps the reachability report's own line as a solid band
    // of its own (2026-12-10): the same message, red for down.
    const text = dialog.textContent ?? "";
    expect(text.indexOf("ping 応答なし")).toBeLessThan(
      text.indexOf("ヘルスチェック"),
    );
    const line = dialog.querySelector(".ouchi-status-reach-line");
    expect(line?.textContent).toBe("ping 応答なし");
    expect(line?.className).toContain("is-down");
  });

  it("bands the health line yellow-green when reachable, gray when not a target", () => {
    const healthyStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              activeExpected: true,
              active: {
                active: true,
                message: null,
                lastModified: recent,
                timedOut: false,
                effectiveLevel: "healthy",
              },
            }
          : device,
      ),
    };
    const { unmount } = render(
      <StatusView data={data} status={healthyStatus} />,
    );
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const line = screen
      .getByRole("dialog")
      .querySelector(".ouchi-status-reach-line");
    expect(line?.textContent).toBe("到達しています");
    expect(line?.className).toContain("is-healthy");
    unmount();

    // No reachability expected: the gray not-a-target band.
    render(<StatusView data={data} status={status} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const none = screen
      .getByRole("dialog")
      .querySelector(".ouchi-status-reach-line");
    expect(none?.textContent).toBe("到達確認の対象ではありません");
    expect(none?.className).toContain("is-none");
  });

  it("mirrors the device judgement in the popup band", () => {
    // Two networks, one card: the judgement is device-level
    // (2026-12-10), so the band mirrors the card's bubble.
    const dualData: PortalDataV2 = {
      ...data,
      networks: [
        { id: "n1", name: "おうちLAN", accent: "#5a54c4" },
        { id: "n2", name: "別ネット", accent: "#3a9e6e" },
      ],
      devices: [
        {
          id: "1",
          name: "r2s",
          petname: "NanoPi-R2S",
          category: "network",
          managementInterfaceId: "1",
        },
        { id: "2", name: "beelink", petname: "Beelink", category: "physical" },
      ],
      interfaces: [
        { ...data.interfaces[0], id: "1" },
        data.interfaces[1],
        {
          id: "i3",
          deviceId: "1",
          name: "eth1",
          networkId: "n2",
          ip: "192.168.1.19",
        },
      ],
    };
    const dualStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((deviceEntry) =>
        deviceEntry.id === 1
          ? {
              ...deviceEntry,
              statusExpected: true,
              properties: {
                ...deviceEntry.properties,
                Disks: {
                  type: "map" as const,
                  important: true,
                  items: {
                    sda: { type: "range-int" as const, current: 213, max: 240, unit: "GB" },
                  },
                  alarm: { level: "warning", message: "ディスク 88.7%" },
                },
              },
            }
          : deviceEntry,
      ),
    };
    render(<StatusView data={dualData} status={dualStatus} />);
    expect(screen.getAllByText("NanoPi-R2S")).toHaveLength(1);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const dialog = screen.getByRole("dialog");
    const band = dialog.querySelector(".ouchi-status-reach");
    expect(band?.className).toContain("ouchi-status-reach--warning");
    expect(band?.textContent).toContain("ディスク 88.7%");
  });

  it("shows デバイス情報不明 as the popup band when the device status timed out", () => {
    const infoData: PortalDataV2 = {
      ...data,
      devices: [
        {
          id: "1",
          name: "r2s",
          petname: "NanoPi-R2S",
          category: "network",
          managementInterfaceId: "1",
        },
        { id: "2", name: "beelink", petname: "Beelink", category: "physical" },
      ],
      interfaces: [{ ...data.interfaces[0], id: "1" }, data.interfaces[1]],
    };
    const staleStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((deviceEntry) =>
        deviceEntry.id === 1
          ? {
              ...deviceEntry,
              timedOut: true,
              effectiveLevel: "err",
              statusExpected: true,
            }
          : deviceEntry,
      ),
    };
    render(<StatusView data={infoData} status={staleStatus} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const dialog = screen.getByRole("dialog");
    const band = within(dialog).getByText("デバイス情報不明");
    expect(band.className).toContain("ouchi-status-reach--timeout");
  });

  it("keeps an unexpected device's alarms out of the detail popup", () => {
    // A device with no status expected never raises its alarms
    // into a bubble or a popup band (2026-12-05 separation, kept
    // under the alarm redesign).
    const msgStatus: StatusResponseView = {
      ...status,
      devices: status.devices.map((deviceEntry) =>
        deviceEntry.id === 1
          ? {
              ...deviceEntry,
              properties: {
                ...deviceEntry.properties,
                Disks: {
                  type: "map" as const,
                  important: true,
                  items: {
                    sda: { type: "range-int" as const, current: 213, max: 240, unit: "GB" },
                  },
                  alarm: { level: "warning", message: "ディスク 88.7%" },
                },
              },
              statusExpected: false,
            }
          : deviceEntry,
      ),
    };
    render(<StatusView data={data} status={msgStatus} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.queryByText("ディスク 88.7%")).toBeNull();
  });

  it("says the spec is unreported in the detail popup when there is none", () => {
    render(<StatusView data={data} status={status} />);
    fireEvent.click(screen.getByText("Beelink"));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(
      screen.getByText("スペックはまだ報告されていません"),
    ).toBeTruthy();
    expect(screen.queryByText("アイデンティティ")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lays the detail popup out in two columns only when files or spec exist", () => {
    // Neither files nor spec: the single-column width stays.
    const { unmount } = render(<StatusView data={data} status={status} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.getByRole("dialog").className).not.toContain(
      "is-two-column",
    );
    unmount();

    // A spec report fills the right column, so the popup widens.
    const withSpec: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              spec: {
                properties: {
                  OS: { type: "long-string", value: "Debian 12" },
                },
                lastModified: recent,
              },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={withSpec} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.getByRole("dialog").className).toContain("is-two-column");
  });

  it("lists file references in the popup and fetches the content from the reporting plugin", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      text: async () => "line one\nline two\n",
    }));
    vi.stubGlobal("fetch", fetchMock);
    const withFiles: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              properties: {
                ...device.properties,
                Files: {
                  type: "array",
                  value: [
                    {
                      type: "file",
                      name: "config.yaml",
                      path: "/file/1/etc/config.yaml",
                    },
                  ],
                },
                Logs: {
                  type: "array",
                  value: [
                    {
                      type: "logfile",
                      name: "messages",
                      path: "/log/1/var/log/messages",
                    },
                  ],
                },
              },
              reporter: { pluginId: 2, port: 8091 },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={withFiles} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    // The file section groups each array under its key and
    // shows the on-device directory (the callback prefix
    // stripped). File properties live there alone — the
    // resources section must not repeat them as generic rows.
    expect(screen.getAllByText("Files")).toHaveLength(1);
    expect(screen.getAllByText("config.yaml")).toHaveLength(1);
    expect(screen.getAllByText("Logs")).toHaveLength(1);
    expect(screen.getAllByText("messages")).toHaveLength(1);
    expect(screen.getByText("/var/log")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "messagesを開く" }));
    // The viewer fetches the content from the reporting plugin:
    // the current host, its announced port, the callback path.
    expect(await screen.findByText("line one")).toBeTruthy();
    expect(screen.getByText("line two")).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/plugins/2/callback/log/1/var/log/messages",
    );
    expect(screen.getByText(/\/var\/log\/messages/)).toBeTruthy();
    // A logfile's viewer tails by default: the toggle is on.
    expect(
      screen.getByRole("button", { name: "テーリング" }).getAttribute("aria-pressed"),
    ).toBe("true");
    vi.unstubAllGlobals();
  });

  it("shows the viewer's error state when the plugin cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("down");
      }),
    );
    const withFiles: StatusResponseView = {
      ...status,
      devices: status.devices.map((device) =>
        device.id === 1
          ? {
              ...device,
              properties: {
                ...device.properties,
                Logs: {
                  type: "array",
                  value: [
                    {
                      type: "logfile",
                      name: "messages",
                      path: "/log/1/var/log/messages",
                    },
                  ],
                },
              },
              reporter: { pluginId: 2, port: 8091 },
            }
          : device,
      ),
    };
    render(<StatusView data={data} status={withFiles} />);
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    fireEvent.click(screen.getByRole("button", { name: "messagesを開く" }));
    expect(await screen.findByText("取得できませんでした")).toBeTruthy();
    vi.unstubAllGlobals();
  });

});

describe("range-map folded display (2026-12-13)", () => {
  it("shows gauges on the card and folds in the detail popup", () => {
    const rangeStatus: StatusResponseView = {
      timeoutSeconds: 300,
      devices: [
        {
          id: 1,
          level: "warning",
          description: "disk",
          properties: {
            Disks: {
              type: "range-map-int",
              important: true,
              value: [
                { label: "/", current: 49, max: 94, unit: "GB" },
                {
                  label: "/data",
                  current: 182,
                  max: 200,
                  unit: "GB",
                  alarm: { level: "warning", message: "/data 91%" },
                },
              ],
            },
          },
          lastModified: recent,
          timedOut: false,
          effectiveLevel: "warning",
          aggregatedLevel: "warning",
        },
      ],
      services: [],
    };
    const { container } = render(
      <StatusView data={data} status={rangeStatus} />,
    );
    // Card: folded gauges only — no element labels or values.
    expect(screen.getByText("Disks")).toBeTruthy();
    expect(screen.queryByText("/data")).toBeNull();
    expect(
      container.querySelectorAll(".ouchi-status-range-map-gauges .ouchi-status-segmeter"),
    ).toHaveLength(2);
    // Detail: folded by default, tinted by the element alarm.
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const toggle = screen.getByRole("button", { name: /Disks/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("/data")).toBeNull();
    expect(
      container.querySelector(
        ".ouchi-status-metric-row.is-range-map.ouchi-status-metric-alarm--warning",
      ),
    ).toBeTruthy();
    // Expanded: element lines appear, the alarmed one tinted.
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("/data")).toBeTruthy();
    expect(screen.getByText("182 / 200 GB")).toBeTruthy();
    expect(
      container.querySelector(
        ".ouchi-status-metric-row.is-range-map-item.ouchi-status-metric-alarm--warning",
      ),
    ).toBeTruthy();
  });
});

describe("array element alarms (2026-12-14)", () => {
  it("tints the alarmed element lines on the card and in the detail", () => {
    const arrayStatus: StatusResponseView = {
      timeoutSeconds: 300,
      devices: [
        {
          id: 1,
          level: "err",
          description: "fan",
          properties: {
            Fans: {
              type: "array",
              important: true,
              value: [
                { type: "int", value: 1200, unit: "rpm" },
                {
                  type: "int",
                  value: 0,
                  unit: "rpm",
                  alarm: { level: "err", message: "fan2 停止" },
                },
                {
                  type: "short-string",
                  value: "fan3 低速",
                  alarm: { level: "warning", message: "fan3 低速" },
                },
              ],
            },
          },
          lastModified: recent,
          timedOut: false,
          effectiveLevel: "err",
          aggregatedLevel: "err",
        },
      ],
      services: [],
    };
    const { container } = render(
      <StatusView data={data} status={arrayStatus} />,
    );
    // Card: only the alarmed element lines tint, not the whole
    // value area.
    expect(
      container.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--alert",
      ),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--warning",
      ),
    ).toHaveLength(1);
    expect(
      container.querySelector("dd.ouchi-status-metric-alarm--alert"),
    ).toBeNull();
    // Detail: the same element lines tint there too.
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const dialog = screen.getByRole("dialog");
    expect(
      dialog.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--alert",
      ),
    ).toHaveLength(1);
    expect(
      dialog.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--warning",
      ),
    ).toHaveLength(1);
  });
});

describe("map element alarms (2026-12-14)", () => {
  it("tints the alarmed item lines on the card and in the detail", () => {
    const mapStatus: StatusResponseView = {
      timeoutSeconds: 300,
      devices: [
        {
          id: 1,
          level: "err",
          description: "temp",
          properties: {
            Temp: {
              type: "map",
              important: true,
              items: {
                cpu: { type: "double", value: 55, unit: "°C" },
                nvme: {
                  type: "double",
                  value: 82,
                  unit: "°C",
                  alarm: { level: "err", message: "nvme 82°C" },
                },
                board: {
                  type: "double",
                  value: 61,
                  unit: "°C",
                  alarm: { level: "warning", message: "board 61°C" },
                },
              },
            },
          },
          lastModified: recent,
          timedOut: false,
          effectiveLevel: "err",
          aggregatedLevel: "err",
        },
      ],
      services: [],
    };
    const { container } = render(
      <StatusView data={data} status={mapStatus} />,
    );
    // Card: only the alarmed item lines tint, not the whole
    // value area.
    expect(
      container.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--alert",
      ),
    ).toHaveLength(1);
    expect(
      container.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--warning",
      ),
    ).toHaveLength(1);
    expect(
      container.querySelector("dd.ouchi-status-metric-alarm--alert"),
    ).toBeNull();
    // Detail: the same item lines tint there too.
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    const dialog = screen.getByRole("dialog");
    expect(
      dialog.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--alert",
      ),
    ).toHaveLength(1);
    expect(
      dialog.querySelectorAll(
        ".ouchi-status-metric-item.ouchi-status-metric-alarm--warning",
      ),
    ).toHaveLength(1);
  });
});
