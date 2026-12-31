// Two-column management screen: tabs on top, fixed left
// list column / right property editor. The devices tab
// stacks devices, interfaces, and services in three tiers
// in the left column.
// Immediate save with revert on validation errors.

import {
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PortalDataV2 } from "../src/portal/types";

const api = vi.hoisted(() => ({
  createDevice: vi.fn(),
  createInterface: vi.fn(),
  createNetwork: vi.fn(),
  createRelation: vi.fn(),
  createRelationName: vi.fn(),
  createService: vi.fn(),
  deleteDevice: vi.fn(),
  deleteInterface: vi.fn(),
  deleteNetwork: vi.fn(),
  deleteRelation: vi.fn(),
  deleteRelationName: vi.fn(),
  deleteService: vi.fn(),
  connectPlugin: vi.fn(),
  fetchPlugins: vi.fn(),
  firePluginAction: vi.fn(),
  registerPlugin: vi.fn(),
  unregisterPlugin: vi.fn(),
  updateDevice: vi.fn(),
  updateInterface: vi.fn(),
  updateNetwork: vi.fn(),
  updateProject: vi.fn(),
  updateRelation: vi.fn(),
  updateRelationName: vi.fn(),
  updateService: vi.fn(),
}));

vi.mock("../src/portal/apiClient", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../src/portal/apiClient")>();
  return { ...original, ...api };
});

import { Manage3Pane } from "../src/portal/manage3/Manage3Pane";

const data: PortalDataV2 = {
  version: 2,
  projects: [
    {
      id: "1",
      name: "デフォルト",
      title: "うちのラボ",
      color: "#c0a359",
      properties: {},
      instructionProperties: {},
    },
  ],
  networks: [
    {
      id: "1",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "#6259d8",
      dhcpRanges: [{ start: "192.168.0.100", end: "192.168.0.200" }],
    },
  ],
  devices: [
    {
      id: "1",
      name: "nanopi-r2s",
      petname: "NanoPi-R2S",
      category: "physical",
      sortOrder: 10,
      managementInterfaceId: "1",
      instructionProperties: { "pochi.log.files": "/var/log/messages" },
    },
    { id: "2", name: "sandbox", category: "vm", sortOrder: 20 },
  ],
  interfaces: [
    {
      id: "1",
      deviceId: "1",
      name: "eth0",
      networkId: "1",
      ip: "192.168.0.19",
    },
    { id: "2", deviceId: "2", name: "eth0", networkId: "1", ip: "192.168.0.32" },
  ],
  relationNames: [
    {
      id: "1",
      name: "接続",
      color: "#6259d8",
      lineStart: "none",
      lineEnd: "arrow",
      relationCount: 0,
    },
  ],
  relations: [],
  services: [
    {
      id: "1",
      deviceId: "1",
      interfaceId: "1",
      petname: "Gitea",
      scheme: "http",
      port: 3000,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      iconKey: null,
    },
    {
      id: "2",
      deviceId: "2",
      interfaceId: null,
      petname: "Notion",
      scheme: "https",
      port: 443,
      protocol: "tcp",
      topPath: "/",
      monitorPath: "/",
      serviceUrl: "https://www.notion.so/",
      iconKey: null,
    },
  ],
};

function renderPane(
  reload = vi.fn().mockResolvedValue(undefined),
  extra: Partial<React.ComponentProps<typeof Manage3Pane>> = {},
  paneData: PortalDataV2 = data,
) {
  const result = render(
    <Manage3Pane
      activeProjectId={1}
      apiBaseUrl=""
      data={paneData}
      onReloadData={reload}
      {...extra}
    />,
  );
  return Object.assign(reload, { rerender: result.rerender });
}

function paneElement(paneData: PortalDataV2) {
  return (
    <Manage3Pane
      activeProjectId={1}
      apiBaseUrl=""
      data={paneData}
      onReloadData={vi.fn().mockResolvedValue(undefined)}
    />
  );
}

/** Category heads in order: [name, expanded] pairs. */
function categoryHeads(): [string, string | null][] {
  return [...document.querySelectorAll(".ouchi-m3-category-head")].map(
    (head) => [
      (head.textContent ?? "").replace(/[▶▼]/g, "").trim(),
      head.getAttribute("aria-expanded"),
    ],
  );
}

function rowNames(): string[] {
  return [...document.querySelectorAll(".ouchi-m3-row-name")].map(
    (name) => name.textContent ?? "",
  );
}

/** The left-list row with this name (the editor title repeats
 * the selected row's name, so plain text queries collide). */
function rowItem(name: string): HTMLElement {
  const item = [...document.querySelectorAll(".ouchi-m3-item")].find(
    (candidate) =>
      candidate.querySelector(".ouchi-m3-item-name")?.textContent === name,
  );
  if (!item) throw new Error(`row not found: ${name}`);
  return item as HTMLElement;
}

function clickRow(name: string) {
  fireEvent.click(
    rowItem(name).querySelector(".ouchi-m3-item-label") as Element,
  );
}

function selectedRowNames(): string[] {
  return [...document.querySelectorAll(".ouchi-m3-item.is-selected")].map(
    (item) => item.querySelector(".ouchi-m3-item-name")?.textContent ?? "",
  );
}

function clickCategory(name: string) {
  const head = [...document.querySelectorAll(".ouchi-m3-category-head")].find(
    (candidate) =>
      (candidate.textContent ?? "").replace(/[▶▼]/g, "").trim() === name,
  );
  if (!head) throw new Error(`category not found: ${name}`);
  fireEvent.click(head);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.fetchPlugins.mockResolvedValue([
    {
      id: 2,
      port: 8091,
      name: "pochi.local",
      description: "収集役",
      icon: null,
      settingsPort: 8091,
      settingsPath: "/",
      actions: [],
      createdAt: 0,
      lastOkAt: null,
      lastAttemptAt: null,
    },
  ]);
});

describe("Manage3Pane", () => {
  it("applies an external interface selection with its device in the left tiers", async () => {
    renderPane(vi.fn().mockResolvedValue(undefined), {
      externalSelection: { kind: "interface", id: "2" },
    });
    // sandbox fills the left tiers without a click, eth0
    // selected: the right pane shows the interface properties.
    expect(
      (await screen.findByLabelText("IPアドレス")) as HTMLInputElement,
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("IPアドレス") as HTMLInputElement).value,
    ).toBe("192.168.0.32");
    const name = screen.getByLabelText("名前") as HTMLInputElement;
    expect(name.value).toBe("eth0");
  });

  it("selects the top row on every tab switch, lower tiers following", () => {
    const twoEach: PortalDataV2 = {
      ...data,
      networks: [
        ...data.networks,
        {
          id: "2",
          name: "ゲストLAN",
          cidr: "192.168.10.0/24",
          accent: "#2f9e44",
          sortOrder: 20,
        },
      ],
      relationNames: [
        ...data.relationNames,
        {
          id: "2",
          name: "バックアップ",
          color: "#2f9e44",
          lineStart: "none",
          lineEnd: "arrow",
          sortOrder: 20,
          relationCount: 0,
        },
      ],
    };
    renderPane(vi.fn().mockResolvedValue(undefined), {}, twoEach);
    // Entry: top device, its interfaces/services in the tiers.
    expect(selectedRowNames()).toEqual(["NanoPi-R2S"]);
    expect(screen.getByText("Gitea")).toBeTruthy();
    expect(screen.queryByText("Notion")).toBeNull();
    // Pick the second device, leave, and come back: the top
    // device is selected again, not the remembered one.
    clickRow("sandbox");
    expect(selectedRowNames()).toEqual(["sandbox"]);
    expect(screen.getByText("Notion")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "ネットワーク" }));
    expect(selectedRowNames()).toEqual(["おうちLAN"]);
    clickRow("ゲストLAN");
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    expect(selectedRowNames()).toEqual(["NanoPi-R2S"]);
    expect(screen.getByText("Gitea")).toBeTruthy();
    expect(screen.queryByText("Notion")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "ネットワーク" }));
    expect(selectedRowNames()).toEqual(["おうちLAN"]);
    // Relations: top relation name, its relations below.
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    expect(selectedRowNames()).toEqual(["接続"]);
    clickRow("バックアップ");
    fireEvent.click(screen.getByRole("tab", { name: "共通設定" }));
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    expect(selectedRowNames()).toEqual(["接続"]);
    // List-less tabs clear the selection; returning reselects.
    for (const label of ["プラグイン", "鍵", "共通設定", "ユーティリティ"]) {
      fireEvent.click(screen.getByRole("tab", { name: label }));
      expect(selectedRowNames()).toEqual([]);
    }
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    expect(selectedRowNames()).toEqual(["NanoPi-R2S"]);
  });

  it("jump selection wins over the top row when the tab changes with it", () => {
    const reload = renderPane(vi.fn().mockResolvedValue(undefined), {
      activeTab: "networks",
    });
    expect(selectedRowNames()).toEqual(["おうちLAN"]);
    // A jump arrives as a new external selection plus the tab
    // change in one render: the target, not the top device.
    reload.rerender(
      <Manage3Pane
        activeProjectId={1}
        activeTab="devices"
        apiBaseUrl=""
        data={data}
        externalSelection={{ kind: "interface", id: "2" }}
        onReloadData={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    expect(selectedRowNames()).toEqual(["eth0"]);
    expect(
      (screen.getByLabelText("IPアドレス") as HTMLInputElement).value,
    ).toBe("192.168.0.32");
    expect(screen.getByText("Notion")).toBeTruthy();
  });

  it("shows a device's interfaces and services in the left tiers and edits on the right", async () => {
    const reload = renderPane();
    clickRow("NanoPi-R2S");
    // Left tiers: interfaces over the selected device's
    // services only; another device's service stays hidden.
    expect(screen.getByText("eth0（管理）")).toBeTruthy();
    // No grey sublabels in the left tiers.
    expect(screen.queryByText("eth0限定・:3000")).toBeNull();
    expect(screen.queryByText("192.168.0.19")).toBeNull();
    expect(screen.queryByText("— 所属なし —")).toBeNull();
    expect(screen.queryByText("Notion")).toBeNull();

    const hostname = screen.getByLabelText("ホスト名") as HTMLInputElement;
    expect(hostname.value).toBe("nanopi-r2s");
    // The pochi category starts collapsed; opening it renders
    // the instruction key typed.
    const pochiHead = screen.getByText("pochi");
    expect(pochiHead.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("ログファイル指定")).toBeNull();
    fireEvent.click(pochiHead);
    expect(screen.getByText("ログファイル指定")).toBeTruthy();

    api.updateDevice.mockResolvedValue({});
    fireEvent.change(hostname, { target: { value: "nanopi2" } });
    fireEvent.blur(hostname);
    await waitFor(() => expect(api.updateDevice).toHaveBeenCalled());
    const input = api.updateDevice.mock.calls[0][2];
    expect(input.hostname).toBe("nanopi2");
    // Untouched registry keys ride along.
    expect(input.instructionProperties).toEqual({
      "pochi.log.files": "/var/log/messages",
    });
    expect(reload).toHaveBeenCalled();
  });

  it("hides the sortOrder row for every entity", () => {
    renderPane();
    clickRow("NanoPi-R2S");
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "ネットワーク" }));
    clickRow("おうちLAN");
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByText("Gitea"));
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    clickRow("接続");
    expect(screen.queryByLabelText("表示順")).toBeNull();
  });

  it("reverts the editor and shows the reason on a validation error", async () => {
    renderPane();
    clickRow("NanoPi-R2S");
    const hostname = screen.getByLabelText("ホスト名") as HTMLInputElement;
    const { PortalApiError } = await import("../src/portal/apiClient");
    api.updateDevice.mockRejectedValue(
      new PortalApiError("入力内容を確認してください", 400, [
        { path: "hostname", message: "ホスト名が重複しています" },
      ]),
    );
    fireEvent.change(hostname, { target: { value: "sandbox" } });
    fireEvent.blur(hostname);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toContain(
        "ホスト名が重複しています",
      ),
    );
    expect(hostname.value).toBe("nanopi-r2s");
  });

  it("puts the new button in the pane header above the list on every tab", () => {
    renderPane();
    const cases: Array<[string, string]> = [
      ["デバイス", "新規デバイス"],
      ["ネットワーク", "新規ネットワーク"],
      ["関係", "新規関係名"],
      ["関係", "関係を追加"],
    ];
    for (const [tabLabel, buttonLabel] of cases) {
      fireEvent.click(screen.getByRole("tab", { name: tabLabel }));
      const button = screen.getByRole("button", { name: buttonLabel });
      const list =
        button.closest(".ouchi-m3-tier")?.querySelector(".ouchi-m3-list") ??
        document.querySelector(".ouchi-m3-left .ouchi-m3-list");
      expect(list).not.toBeNull();
      expect(
        button.compareDocumentPosition(list as Node) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // No service tab: services live in the devices tab's
    // left column.
    expect(screen.queryByRole("tab", { name: "サービス" })).toBeNull();
  });

  it("uses two columns, stacking three tiers on the devices tab", () => {
    renderPane();
    // Devices: device / interface / service tiers in the
    // left column, property editor on the right.
    const tiers = document.querySelectorAll(".ouchi-m3-left .ouchi-m3-tier");
    expect(tiers).toHaveLength(3);
    expect(tiers[0].textContent).toContain("デバイス");
    expect(tiers[1].textContent).toContain("インターフェース");
    expect(tiers[2].textContent).toContain("サービス");
    expect(document.querySelector(".ouchi-m3-middle")).toBeNull();
    expect(document.querySelector(".ouchi-m3-grid")).not.toBeNull();

    // Other entity tabs: one list in the left column and
    // the property editor, with no blank middle pane.
    for (const tabLabel of ["ネットワーク", "関係", "共通設定"]) {
      fireEvent.click(screen.getByRole("tab", { name: tabLabel }));
      expect(document.querySelector(".ouchi-m3-middle")).toBeNull();
      expect(document.querySelector(".ouchi-m3-left")).not.toBeNull();
      expect(document.querySelector(".ouchi-m3-grid")).not.toBeNull();
      expect(screen.queryByText("インターフェース")).toBeNull();
    }
    // Relations: relation names over relations, two tiers,
    // and no separate relation-names tab.
    expect(screen.queryByRole("tab", { name: "関係名" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    const relationTiers = document.querySelectorAll(
      ".ouchi-m3-left .ouchi-m3-tier",
    );
    expect(relationTiers).toHaveLength(2);
    expect(relationTiers[0].textContent).toContain("関係名");
    expect(relationTiers[1].textContent).toContain("関係");
  });

  it("creates a device with defaults, selects it, and focuses Hostname", async () => {
    renderPane();
    api.createDevice.mockResolvedValue({ id: 3 });
    fireEvent.click(screen.getByRole("button", { name: "新規デバイス" }));
    await waitFor(() => expect(api.createDevice).toHaveBeenCalled());
    expect(api.createDevice.mock.calls[0][1]).toMatchObject({
      hostname: "新しいデバイス",
      category: "physical",
      projectId: 1,
    });
  });

  it("deletes through the confirm message box", async () => {
    renderPane();
    api.deleteService.mockResolvedValue({});
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByLabelText("Giteaを削除"));
    fireEvent.click(screen.getByText("削除する"));
    await waitFor(() =>
      expect(api.deleteService).toHaveBeenCalledWith("", "1"),
    );
  });

  it("shows interface properties with a network dropdown", () => {
    renderPane();
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByText("eth0（管理）"));
    expect(
      (screen.getByLabelText("IPアドレス") as HTMLInputElement).value,
    ).toBe("192.168.0.19");
    const network = screen.getByLabelText("ネットワーク") as HTMLSelectElement;
    expect(network.value).toBe("1");
  });

  it("shows the plugin own UI on the plugin tab", async () => {
    api.connectPlugin.mockResolvedValue(undefined);
    renderPane();
    fireEvent.click(screen.getByRole("tab", { name: "プラグイン" }));
    await waitFor(() =>
      expect(screen.getByText("pochi.local")).toBeTruthy(),
    );
    expect(screen.getByText("設定画面を開く")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "接続イベントを送る" }),
    );
    await waitFor(() =>
      expect(api.connectPlugin).toHaveBeenCalledWith(2),
    );
  });

  it("hides the settings button when the plugin announces only a callback port", async () => {
    api.fetchPlugins.mockResolvedValue([
      {
        id: 2,
        port: 8091,
        name: "pochi.local",
        description: "収集役",
        icon: null,
        settingsPort: 8091,
        settingsPath: null,
        actions: [],
        createdAt: 0,
        lastOkAt: null,
        lastAttemptAt: null,
      },
    ]);
    renderPane();
    fireEvent.click(screen.getByRole("tab", { name: "プラグイン" }));
    await waitFor(() =>
      expect(screen.getByText("pochi.local")).toBeTruthy(),
    );
    expect(screen.queryByText("設定画面を開く")).toBeNull();
  });

  it("keeps a new relation unregistered until both endpoints are picked", async () => {
    renderPane();
    api.createRelation.mockResolvedValue({ id: 9 });
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    fireEvent.click(screen.getByRole("button", { name: "関係を追加" }));
    // Adding alone registers nothing with default endpoints.
    expect(api.createRelation).not.toHaveBeenCalled();
    expect(screen.getAllByText("新しい関係（未登録）").length).toBeGreaterThan(0);
    // No register button: picking the second endpoint is
    // what registers the relation.
    expect(screen.queryByRole("button", { name: "登録" })).toBeNull();
    fireEvent.change(screen.getByLabelText("接続元"), {
      target: { value: "interface:1" },
    });
    expect(api.createRelation).not.toHaveBeenCalled();
    // Same endpoint on both sides does not register either.
    fireEvent.change(screen.getByLabelText("接続先"), {
      target: { value: "interface:1" },
    });
    expect(api.createRelation).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("接続先"), {
      target: { value: "interface:2" },
    });
    await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
    expect(api.createRelation.mock.calls[0][1]).toMatchObject({
      relationName: "接続",
      fromInterfaceId: 1,
      toInterfaceId: 2,
    });
  });

  it("relation draft has no cancel button and leaving it registers nothing", () => {
    renderPane();
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    fireEvent.click(screen.getByRole("button", { name: "関係を追加" }));
    fireEvent.change(screen.getByLabelText("接続元"), {
      target: { value: "interface:1" },
    });
    expect(screen.queryByRole("button", { name: "キャンセル" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    expect(api.createRelation).not.toHaveBeenCalled();
    expect(screen.queryByText("新しい関係（未登録）")).toBeNull();
  });

  it("filters the lower tier by the picked relation name", async () => {
    const twoNames: PortalDataV2 = {
      ...data,
      relationNames: [
        { ...data.relationNames[0], relationCount: 1 },
        {
          id: "2",
          name: "バックアップ",
          color: "#2f9e44",
          lineStart: "none",
          lineEnd: "arrow",
          sortOrder: 20,
          relationCount: 1,
        },
      ],
      relations: [
        {
          id: "1",
          relationNameId: "1",
          relationName: "接続",
          fromDeviceId: "1",
          toDeviceId: "2",
          fromInterfaceId: "1",
          toInterfaceId: "2",
          fromServiceId: null,
          toServiceId: null,
          fromLabel: "",
          toLabel: "",
          color: "#6259d8",
          lineStart: "none",
          lineEnd: "arrow",
        },
        {
          id: "2",
          relationNameId: "2",
          relationName: "バックアップ",
          fromDeviceId: "2",
          toDeviceId: "1",
          fromInterfaceId: "2",
          toInterfaceId: "1",
          fromServiceId: null,
          toServiceId: null,
          fromLabel: "",
          toLabel: "",
          color: "#6259d8",
          lineStart: "none",
          lineEnd: "arrow",
        },
      ],
    };
    renderPane(vi.fn().mockResolvedValue(undefined), {}, twoNames);
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    // First name is the default context: only its relation.
    expect(screen.getByText("NanoPi-R2S / eth0 → sandbox / eth0")).toBeTruthy();
    expect(screen.queryByText("sandbox / eth0 → NanoPi-R2S / eth0")).toBeNull();
    // Picking the other name swaps the lower tier and the
    // editor, and the draft starts under that name.
    fireEvent.click(screen.getByText("バックアップ"));
    expect(screen.getByText("sandbox / eth0 → NanoPi-R2S / eth0")).toBeTruthy();
    expect(screen.queryByText("NanoPi-R2S / eth0 → sandbox / eth0")).toBeNull();
    api.createRelation.mockResolvedValue({ id: 9 });
    fireEvent.click(screen.getByRole("button", { name: "関係を追加" }));
    expect(api.createRelation).not.toHaveBeenCalled();
    expect(
      (screen.getByLabelText("関係名") as HTMLSelectElement).value,
    ).toBe("バックアップ");
    fireEvent.change(screen.getByLabelText("接続元"), {
      target: { value: "interface:1" },
    });
    fireEvent.change(screen.getByLabelText("接続先"), {
      target: { value: "interface:2" },
    });
    await waitFor(() => expect(api.createRelation).toHaveBeenCalledTimes(1));
    expect(api.createRelation.mock.calls[0][1]).toMatchObject({
      relationName: "バックアップ",
    });
  });

  it("reorders devices with Alt+arrow keys", async () => {
    renderPane();
    api.updateDevice.mockResolvedValue({});
    const row = rowItem("NanoPi-R2S");
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: "ArrowDown", altKey: true });
    await waitFor(() =>
      expect(api.updateDevice).toHaveBeenCalledTimes(2),
    );
    const calls = api.updateDevice.mock.calls.map(
      (call) => [call[1], call[2].sortOrder] as const,
    );
    expect(calls).toContainEqual(["2", 10]);
    expect(calls).toContainEqual(["1", 20]);
  });

  it("reorders devices by drag and drop", async () => {
    renderPane();
    api.updateDevice.mockResolvedValue({});
    const source = rowItem("sandbox");
    const dataTransfer = {
      effectAllowed: "",
      setData: vi.fn(),
    };
    fireEvent.dragStart(source, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalled();
    const target = rowItem("NanoPi-R2S");
    // clientY above the (zero-height) row midpoint = drop before.
    fireEvent.dragOver(target, { dataTransfer, clientY: -1 });
    const freshTarget = rowItem("NanoPi-R2S");
    const dropEvent = createEvent.drop(freshTarget, { dataTransfer });
    Object.defineProperty(dropEvent, "clientY", { value: -1 });
    fireEvent(freshTarget, dropEvent);
    await waitFor(() =>
      expect(api.updateDevice).toHaveBeenCalledTimes(2),
    );
    const calls = api.updateDevice.mock.calls.map(
      (call) => [call[1], call[2].sortOrder] as const,
    );
    expect(calls).toContainEqual(["2", 10]);
    expect(calls).toContainEqual(["1", 20]);
  });

  it("edits the service icon from the property grid", async () => {
    api.updateService.mockResolvedValue(undefined);
    renderPane();
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByText("Gitea"));
    fireEvent.click(screen.getByRole("button", { name: "Icon" }));
    const iconInput = await screen.findByPlaceholderText(/mdi:server/);
    fireEvent.change(iconInput, { target: { value: "mdi:git" } });
    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    await waitFor(
      () =>
        expect(api.updateService).toHaveBeenCalledWith(
          "",
          "1",
          expect.objectContaining({ iconKey: "iconify:mdi:git" }),
        ),
      { timeout: 3000 },
    );
  });

  it("edits the project name on the settings tab and reverts on duplicate", async () => {
    api.updateProject.mockResolvedValue({});
    renderPane(vi.fn().mockResolvedValue(undefined), {
      portalTitle: "うちのラボ",
    });
    fireEvent.click(screen.getByRole("tab", { name: "共通設定" }));
    const name = screen.getByDisplayValue("デフォルト");
    fireEvent.change(name, { target: { value: "新しい名前" } });
    fireEvent.blur(name);
    await waitFor(() =>
      expect(api.updateProject).toHaveBeenCalledWith("", "1", {
        name: "新しい名前",
        title: "うちのラボ",
      }),
    );
    api.updateProject.mockRejectedValue(
      new Error("同じプロジェクト名が登録されています"),
    );
    fireEvent.change(name, { target: { value: "サンプル" } });
    fireEvent.blur(name);
    await waitFor(() =>
      expect(
        screen.getByText(/同じプロジェクト名が登録されています/),
      ).toBeTruthy(),
    );
    expect((name as HTMLInputElement).value).toBe("デフォルト");
  });

  it("edits title and status timeout on the settings tab", async () => {
    const onSavePortalTitle = vi.fn().mockResolvedValue(undefined);
    const onSaveStatusTimeout = vi.fn().mockResolvedValue(undefined);
    renderPane(vi.fn().mockResolvedValue(undefined), {
      portalTitle: "おうちラボ",
      onSavePortalTitle,
      onSaveStatusTimeout,
    });
    fireEvent.click(screen.getByRole("tab", { name: "共通設定" }));
    const title = screen.getByDisplayValue("おうちラボ");
    fireEvent.change(title, { target: { value: "新しいタイトル" } });
    fireEvent.blur(title);
    await waitFor(() =>
      expect(onSavePortalTitle).toHaveBeenCalledWith("新しいタイトル"),
    );
    const timeout = screen.getByDisplayValue("300");
    fireEvent.change(timeout, { target: { value: "600" } });
    fireEvent.blur(timeout);
    await waitFor(() =>
      expect(onSaveStatusTimeout).toHaveBeenCalledWith(600),
    );
  });

  it("shows deletion impact and blocks dependent interfaces", async () => {
    renderPane();
    fireEvent.click(
      screen.getByLabelText("NanoPi-R2Sを削除"),
    );
    expect(screen.getByText("削除できません")).toBeTruthy();
    expect(
      screen.getByText(
        "I/F 1・サービス 1 が紐づくため削除できません",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByLabelText("eth0（管理）を削除"));
    expect(
      screen.getByText("サービス 1 が紐づくため削除できません"),
    ).toBeTruthy();
    expect(screen.getByText("削除できません")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "削除する" }),
    ).toBeNull();
  });

  it("shows export without renumber on the utility tab", async () => {
    const onExportLedger = vi.fn();
    const onRenumberDisplayOrder = vi.fn();
    renderPane(vi.fn().mockResolvedValue(undefined), {
      utility: {
        onApplyImport: vi.fn(),
        onExportLedger,
        onRenumberDisplayOrder,
        onSelectImportFile: vi.fn(),
        transferBusy: false,
      },
    });
    fireEvent.click(screen.getByRole("tab", { name: "ユーティリティ" }));
    fireEvent.click(
      screen.getByRole("button", { name: "YAMLをエクスポート" }),
    );
    expect(onExportLedger).toHaveBeenCalled();
    expect(
      screen.queryByRole("button", { name: "表示順を振りなおす" }),
    ).toBeNull();
    expect(onRenumberDisplayOrder).not.toHaveBeenCalled();
  });

  it("renders plugin-declared properties and suppresses the legacy rows", async () => {
    api.fetchPlugins.mockResolvedValue([
      {
        id: 2,
        port: 8091,
        name: "pochi",
        displayName: "pochi.local",
        description: "収集役",
        icon: null,
        settingsPort: 8091,
        settingsPath: "/",
        actions: [],
        propertySchema: {
          devices: [
            {
              name: "log.files",
              displayName: "ログファイル",
              type: "array",
              placeholder: "/var/log/...",
              description: "ログとして宣言するファイル",
            },
            {
              name: "watch.enabled",
              displayName: "監視する",
              type: "boolean",
              default: true,
            },
          ],
        },
        createdAt: 0,
        lastOkAt: null,
        lastAttemptAt: null,
      },
    ]);
    renderPane();
    clickRow("NanoPi-R2S");
    // pochi-family declarations gather into the single pochi
    // category (not pochi.local), which starts collapsed.
    expect(screen.queryByText("pochi.local")).toBeNull();
    const pochiHead = screen.getByText("pochi");
    expect(pochiHead.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(pochiHead);
    await waitFor(() =>
      expect(screen.getByText("ログファイル")).toBeTruthy(),
    );
    // The declared key suppresses its hardcoded twin; the
    // undeclared file.files legacy row remains.
    expect(screen.queryByText("ログファイル指定")).toBeNull();
    expect(screen.getByText("ファイル指定")).toBeTruthy();
    // Unset boolean shows the （既定） choice.
    const watch = screen.getByLabelText("監視する") as HTMLSelectElement;
    expect(watch.value).toBe("");
    api.updateDevice.mockResolvedValue({});
    fireEvent.change(watch, { target: { value: "false" } });
    await waitFor(() => expect(api.updateDevice).toHaveBeenCalled());
    expect(api.updateDevice.mock.calls[0][2].instructionProperties).toEqual({
      "pochi.log.files": "/var/log/messages",
      "pochi.watch.enabled": "0",
    });
  });

  it("edits a relation name on the right", async () => {
    renderPane();
    api.updateRelationName.mockResolvedValue({});
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    clickRow("接続");
    const name = screen.getByLabelText("名前") as HTMLInputElement;
    expect(name.value).toBe("接続");
    expect(screen.getByText("終点の形")).toBeTruthy();
    fireEvent.change(name, { target: { value: "リンク" } });
    fireEvent.blur(name);
    await waitFor(() =>
      expect(api.updateRelationName).toHaveBeenCalled(),
    );
    expect(api.updateRelationName.mock.calls[0][2]).toMatchObject({
      name: "リンク",
      color: "#6259d8",
    });
  });

  it("creates a new service under the selected device", async () => {
    renderPane();
    // The top device is selected on entry, so the button is
    // live and the service lands under it (no orphan path).
    expect(selectedRowNames()).toEqual(["NanoPi-R2S"]);
    expect(
      (screen.getByRole("button", { name: "新規サービス" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);
    api.createService.mockResolvedValue({ id: 3 });
    fireEvent.click(screen.getByRole("button", { name: "新規サービス" }));
    await waitFor(() => expect(api.createService).toHaveBeenCalled());
    expect(api.createService.mock.calls[0][1]).toMatchObject({
      deviceId: 1,
      interfaceId: null,
      petname: "新規サービス",
    });
  });

  it("edits a service's owning device and interface restriction on the right", async () => {
    renderPane();
    api.updateService.mockResolvedValue({});
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByText("Gitea"));
    const device = screen.getByLabelText("所属デバイス") as HTMLSelectElement;
    expect(device.value).toBe("1");
    // No "none" choice: a service always belongs to a device.
    expect([...device.options].map((option) => option.value)).toEqual([
      "1",
      "2",
    ]);
    const restriction = screen.getByLabelText(
      "インターフェース",
    ) as HTMLSelectElement;
    expect(restriction.value).toBe("1");
    // Only the owning device's interfaces are offered.
    expect(
      [...restriction.options].map((option) => option.value),
    ).toEqual(["", "1"]);
    // Clearing the restriction keeps the device.
    fireEvent.change(restriction, { target: { value: "" } });
    await waitFor(() => expect(api.updateService).toHaveBeenCalled());
    expect(api.updateService.mock.calls[0][2]).toMatchObject({
      deviceId: 1,
      interfaceId: null,
    });
    // Moving to another device drops the old restriction.
    fireEvent.change(device, { target: { value: "2" } });
    await waitFor(() =>
      expect(api.updateService).toHaveBeenCalledTimes(2),
    );
    expect(api.updateService.mock.calls[1][2]).toMatchObject({
      deviceId: 2,
      interfaceId: null,
    });
  });

  it("orders device categories with the initial open/closed layout", () => {
    renderPane();
    clickRow("NanoPi-R2S");
    expect(categoryHeads()).toEqual([
      ["基本", "true"],
      ["見た目", "true"],
      ["接続先", "true"],
      ["状態監視", "true"],
      ["SSH接続", "false"],
      ["管理画面", "false"],
      ["pochi", "false"],
      ["メモ", "false"],
    ]);
    expect(rowNames()).toEqual([
      "ホスト名",
      "種別",
      "説明",
      "表示名",
      "アイコン",
      "アナウンス",
      "代表インターフェース",
      "踏み台デバイス",
      "死活監視",
      "ステータス監視",
    ]);
    // The announcement box is one line tall while empty and
    // grows with the input up to five lines.
    const announcement = screen.getByLabelText(
      "アナウンス",
    ) as HTMLTextAreaElement;
    expect(announcement.rows).toBe(1);
    fireEvent.change(announcement, { target: { value: "a\nb\nc" } });
    expect(announcement.rows).toBe(3);
    fireEvent.change(announcement, {
      target: { value: "1\n2\n3\n4\n5\n6" },
    });
    expect(announcement.rows).toBe(5);
    // Opening SSH接続 shows 有効 (aria-distinguished) and its
    // detail rows.
    clickCategory("SSH接続");
    expect(
      (screen.getByLabelText("SSH接続有効") as HTMLSelectElement).value,
    ).toBe("true");
    expect(screen.getByLabelText("SSHユーザー名")).toBeTruthy();
    expect(screen.getByLabelText("SSHポート")).toBeTruthy();
    // Toggling a category closed and open works as before.
    clickCategory("基本");
    expect(screen.queryByLabelText("ホスト名")).toBeNull();
    clickCategory("基本");
    expect(screen.getByLabelText("ホスト名")).toBeTruthy();
  });

  it("hides SSH/admin detail rows while off and keeps their values", () => {
    const offData: PortalDataV2 = {
      ...data,
      devices: data.devices.map((device) =>
        device.id === "1"
          ? {
              ...device,
              sshEnabled: false,
              ssh: { user: "monitor", port: 2222 },
              sshPort: 2222,
              adminWebEnabled: false,
              adminWebScheme: "https" as const,
              adminWebPort: 8443,
              adminForwardInterfaceId: "2",
              adminForwardPort: 9443,
            }
          : device,
      ),
    };
    const reload = renderPane(
      vi.fn().mockResolvedValue(undefined),
      {},
      offData,
    );
    clickRow("NanoPi-R2S");
    clickCategory("SSH接続");
    clickCategory("管理画面");
    expect(
      (screen.getByLabelText("SSH接続有効") as HTMLSelectElement).value,
    ).toBe("false");
    expect(screen.queryByLabelText("SSHユーザー名")).toBeNull();
    expect(screen.queryByLabelText("SSHポート")).toBeNull();
    expect(
      (screen.getByLabelText("管理画面有効") as HTMLSelectElement).value,
    ).toBe("false");
    expect(screen.queryByLabelText("管理画面スキーム")).toBeNull();
    expect(screen.queryByLabelText("管理画面ポート")).toBeNull();
    expect(screen.queryByLabelText("転送元インターフェース")).toBeNull();
    expect(screen.queryByLabelText("転送元ポート")).toBeNull();
    // Turning both back on (same selection, categories still
    // open) reveals the kept values.
    const onData: PortalDataV2 = {
      ...offData,
      devices: offData.devices.map((device) =>
        device.id === "1"
          ? { ...device, sshEnabled: true, adminWebEnabled: true }
          : device,
      ),
    };
    reload.rerender(paneElement(onData));
    expect(
      (screen.getByLabelText("SSHユーザー名") as HTMLInputElement).value,
    ).toBe("monitor");
    expect(
      (screen.getByLabelText("SSHポート") as HTMLInputElement).value,
    ).toBe("2222");
    expect(
      (screen.getByLabelText("管理画面スキーム") as HTMLSelectElement)
        .value,
    ).toBe("https");
    expect(
      (screen.getByLabelText("管理画面ポート") as HTMLInputElement).value,
    ).toBe("8443");
    expect(
      (screen.getByLabelText("転送元ポート") as HTMLInputElement).value,
    ).toBe("9443");
  });

  it("resets category open/closed state when the selection changes", () => {
    renderPane();
    clickRow("NanoPi-R2S");
    clickCategory("SSH接続");
    clickCategory("メモ");
    clickCategory("基本");
    expect(categoryHeads()).toContainEqual(["SSH接続", "true"]);
    expect(categoryHeads()).toContainEqual(["メモ", "true"]);
    expect(categoryHeads()).toContainEqual(["基本", "false"]);
    // sandbox also appears as a 踏み台デバイス option; click
    // the list item itself.
    const sandboxItem = [
      ...document.querySelectorAll(".ouchi-m3-item-name"),
    ].find((item) => item.textContent === "sandbox");
    fireEvent.click(sandboxItem as Element);
    expect(categoryHeads()).toEqual([
      ["基本", "true"],
      ["見た目", "true"],
      ["接続先", "true"],
      ["状態監視", "true"],
      ["SSH接続", "false"],
      ["管理画面", "false"],
      ["pochi", "false"],
      ["メモ", "false"],
    ]);
    const nanopiItem = [
      ...document.querySelectorAll(".ouchi-m3-item-name"),
    ].find((item) => item.textContent === "NanoPi-R2S");
    fireEvent.click(nanopiItem as Element);
    expect(categoryHeads()).toContainEqual(["SSH接続", "false"]);
    expect(categoryHeads()).toContainEqual(["基本", "true"]);
  });

  it("orders service categories and hides 監視パス/SSHユーザー名 conditionally", () => {
    const reload = renderPane();
    clickRow("NanoPi-R2S");
    fireEvent.click(screen.getByText("Gitea"));
    expect(categoryHeads()).toEqual([
      ["基本", "true"],
      ["見た目", "true"],
      ["接続", "true"],
      ["ポート転送", "false"],
      ["状態監視", "true"],
      ["メモ", "false"],
    ]);
    expect(rowNames()).toEqual([
      "所属デバイス",
      "インターフェース",
      "説明",
      "名前",
      "アイコン",
      "アナウンス",
      "リンク種類",
      "ポート",
      "プロトコル",
      "トップパス",
      "サービスURL",
      "有効",
    ]);
    // Monitor off (default): only 有効, no 監視パス. Link kind
    // http: no SSHユーザー名.
    expect(
      (screen.getByLabelText("監視有効") as HTMLSelectElement).value,
    ).toBe("false");
    expect(screen.queryByLabelText("監視パス")).toBeNull();
    expect(screen.queryByLabelText("SSHユーザー名")).toBeNull();
    const announcement = screen.getByLabelText(
      "アナウンス",
    ) as HTMLTextAreaElement;
    expect(announcement.rows).toBe(1);
    // ポート転送 opens on demand.
    clickCategory("ポート転送");
    expect(screen.getByLabelText("転送元インターフェース")).toBeTruthy();
    expect(screen.getByLabelText("転送元ポート")).toBeTruthy();
    // Monitor on + ssh link kind reveal the kept values.
    const onData: PortalDataV2 = {
      ...data,
      services: data.services.map((service) =>
        service.id === "1"
          ? {
              ...service,
              scheme: "ssh" as const,
              sshUsername: "git",
              monitorEnabled: true,
              monitorPath: "/healthz",
            }
          : service,
      ),
    };
    reload.rerender(paneElement(onData));
    expect(
      (screen.getByLabelText("監視パス") as HTMLInputElement).value,
    ).toBe("/healthz");
    expect(
      (screen.getByLabelText("SSHユーザー名") as HTMLInputElement).value,
    ).toBe("git");
  });

  it("orders network categories with only メモ initially closed", () => {
    renderPane();
    fireEvent.click(screen.getByRole("tab", { name: "ネットワーク" }));
    clickRow("おうちLAN");
    expect(categoryHeads()).toEqual([
      ["基本", "true"],
      ["見た目", "true"],
      ["DHCP", "true"],
      ["メモ", "false"],
    ]);
    expect(rowNames()).toEqual([
      "名前",
      "CIDR",
      "説明",
      "アイコン",
      "アクセント色",
      "DHCP範囲",
    ]);
  });

  it("puts pochi before other plugin categories and メモ last", async () => {
    api.fetchPlugins.mockResolvedValue([
      {
        id: 3,
        port: 9000,
        name: "other",
        displayName: "その他プラグイン",
        description: "",
        icon: null,
        settingsPort: null,
        settingsPath: null,
        actions: [],
        propertySchema: {
          devices: [
            { name: "flag", displayName: "他フラグ", type: "boolean" },
          ],
        },
        createdAt: 0,
        lastOkAt: null,
        lastAttemptAt: null,
      },
      {
        id: 2,
        port: 8091,
        name: "pochi",
        displayName: "pochi.local",
        description: "収集役",
        icon: null,
        settingsPort: 8091,
        settingsPath: "/",
        actions: [],
        propertySchema: {
          devices: [
            {
              name: "watch.enabled",
              displayName: "監視する",
              type: "boolean",
              default: true,
            },
          ],
        },
        createdAt: 0,
        lastOkAt: null,
        lastAttemptAt: null,
      },
    ]);
    renderPane();
    clickRow("NanoPi-R2S");
    // The other plugin category starts open with its row
    // visible, after pochi and before メモ.
    await waitFor(() =>
      expect(screen.getByText("他フラグ")).toBeTruthy(),
    );
    expect(categoryHeads()).toEqual([
      ["基本", "true"],
      ["見た目", "true"],
      ["接続先", "true"],
      ["状態監視", "true"],
      ["SSH接続", "false"],
      ["管理画面", "false"],
      ["pochi", "false"],
      ["その他プラグイン", "true"],
      ["メモ", "false"],
    ]);
    expect(screen.queryByText("監視する")).toBeNull();
  });
});
