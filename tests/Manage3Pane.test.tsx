// 3-pane management screen: tabs on top, fixed left list /
// middle / right property editor. Only the devices tab uses
// the middle pane (interfaces over services); other tabs
// leave it blank.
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
) {
  render(
    <Manage3Pane
      activeProjectId={1}
      apiBaseUrl=""
      data={data}
      onReloadData={reload}
      {...extra}
    />,
  );
  return reload;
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
  it("applies an external interface selection with its device in the middle pane", async () => {
    renderPane(vi.fn().mockResolvedValue(undefined), {
      externalSelection: { kind: "interface", id: "2" },
    });
    // sandbox fills the middle pane without a click, eth0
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

  it("shows a device's interfaces and services in the middle pane and edits on the right", async () => {
    const reload = renderPane();
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    // Middle pane: interfaces over the selected device's
    // services only; another device's service stays hidden.
    expect(screen.getByText("eth0（管理）")).toBeTruthy();
    // No grey sublabels in the device list or middle pane.
    expect(screen.queryByText("eth0限定・:3000")).toBeNull();
    expect(screen.queryByText("192.168.0.19")).toBeNull();
    expect(screen.queryByText("— 所属なし —")).toBeNull();
    expect(screen.queryByText("Notion")).toBeNull();

    const hostname = screen.getByLabelText("ホスト名") as HTMLInputElement;
    expect(hostname.value).toBe("nanopi-r2s");
    // The pochi category renders the instruction key typed.
    expect(screen.getByText("pochi")).toBeTruthy();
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "ネットワーク" }));
    fireEvent.click(screen.getByText("おうちLAN"));
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    fireEvent.click(screen.getByText("Gitea"));
    expect(screen.queryByLabelText("表示順")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "関係名" }));
    fireEvent.click(screen.getByText("接続"));
    expect(screen.queryByLabelText("表示順")).toBeNull();
  });

  it("reverts the editor and shows the reason on a validation error", async () => {
    renderPane();
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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
      ["関係", "新規関係"],
      ["関係名", "新規関係名"],
    ];
    for (const [tabLabel, buttonLabel] of cases) {
      fireEvent.click(screen.getByRole("tab", { name: tabLabel }));
      const button = screen.getByRole("button", { name: buttonLabel });
      const list = document.querySelector(".ouchi-m3-left .ouchi-m3-list");
      expect(list).not.toBeNull();
      expect(
        button.compareDocumentPosition(list as Node) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    // No service tab: services live in the devices tab's
    // middle pane.
    expect(screen.queryByRole("tab", { name: "サービス" })).toBeNull();
  });

  it("leaves the middle pane blank outside the devices tab", () => {
    renderPane();
    for (const tabLabel of ["ネットワーク", "関係", "関係名", "共通設定"]) {
      fireEvent.click(screen.getByRole("tab", { name: tabLabel }));
      expect(
        document.querySelector(".ouchi-m3-middle.is-blank"),
      ).not.toBeNull();
      expect(screen.queryByText("インターフェース")).toBeNull();
    }
    fireEvent.click(screen.getByRole("tab", { name: "デバイス" }));
    expect(document.querySelector(".ouchi-m3-middle.is-blank")).toBeNull();
    expect(screen.getByText("インターフェース")).toBeTruthy();
    expect(screen.getByText("サービス")).toBeTruthy();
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    fireEvent.click(screen.getByLabelText("Giteaを削除"));
    fireEvent.click(screen.getByText("削除する"));
    await waitFor(() =>
      expect(api.deleteService).toHaveBeenCalledWith("", "1"),
    );
  });

  it("shows interface properties with a network dropdown", () => {
    renderPane();
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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

  it("adds a relation from the relations tab with the first relation name", async () => {
    renderPane();
    api.createRelation.mockResolvedValue({ id: 9 });
    fireEvent.click(screen.getByRole("tab", { name: "関係" }));
    fireEvent.click(screen.getByRole("button", { name: "新規関係" }));
    await waitFor(() => expect(api.createRelation).toHaveBeenCalled());
    expect(api.createRelation.mock.calls[0][1]).toMatchObject({
      relationName: "接続",
      fromInterfaceId: 1,
      toInterfaceId: 2,
    });
  });

  it("reorders devices with Alt+arrow keys", async () => {
    renderPane();
    api.updateDevice.mockResolvedValue({});
    const row = screen.getByText("NanoPi-R2S");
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
    const source = screen
      .getByText("sandbox")
      .closest(".ouchi-m3-item") as HTMLElement;
    const dataTransfer = {
      effectAllowed: "",
      setData: vi.fn(),
    };
    fireEvent.dragStart(source, { dataTransfer });
    expect(dataTransfer.setData).toHaveBeenCalled();
    const target = screen
      .getByText("NanoPi-R2S")
      .closest(".ouchi-m3-item") as HTMLElement;
    // clientY above the (zero-height) row midpoint = drop before.
    fireEvent.dragOver(target, { dataTransfer, clientY: -1 });
    const freshTarget = screen
      .getByText("NanoPi-R2S")
      .closest(".ouchi-m3-item") as HTMLElement;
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
    await waitFor(() =>
      expect(screen.getByText("pochi.local")).toBeTruthy(),
    );
    expect(screen.getByText("ログファイル")).toBeTruthy();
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
    fireEvent.click(screen.getByRole("tab", { name: "関係名" }));
    fireEvent.click(screen.getByText("接続"));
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
    // Without a selected device the button is disabled:
    // there is no orphan creation path.
    expect(
      (screen.getByRole("button", { name: "新規サービス" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    api.createService.mockResolvedValue({ id: 3 });
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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
    fireEvent.click(screen.getByText("NanoPi-R2S"));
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
});

