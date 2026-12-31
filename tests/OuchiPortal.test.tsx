import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { OuchiPortal } from "../src/portal";
import type {
  PortalApiData,
  PortalDataV2,
  PortalService,
} from "../src/portal/types";
import { EntityDialog } from "../src/portal/EntityDialog";
import { ServiceIcon } from "../src/portal/icons";
import { colorValueForInput } from "../src/portal/colorValue";
import { ledgerYamlToPortalData } from "../src/portal/yamlDataSource";

const sampleYaml = readFileSync(
  resolve(process.cwd(), "public/ouchi-ledger.sample.yaml"),
  "utf8",
);
const portalStyleFiles = [
  "base.css",
  "portal-shell.css",
  "portal-board.css",
  "entity-dialog.css",
  "portal-motion.css",
  "portal.css",
  "portal-connectors.css",
  "portal-board-v2.css",
  "portal-responsive.css",
  "manage-simple.css",
];
const portalStyles = portalStyleFiles
  .map((file) =>
    readFileSync(resolve(process.cwd(), "src/portal/styles", file), "utf8"),
  )
  .join("\n");
const demoServiceLinkMessage =
  "ここをクリックすると設定したURLにジャンプします";

const service = (
  overrides: Partial<PortalService> = {},
): PortalService => ({
  id: "1",
  deviceId: "2",
  interfaceId: "11",
  petname: "おうちGit",
  description: "Gitサーバ",
  scheme: "http",
  port: 3000,
  protocol: "tcp",
  topPath: "/",
  monitorPath: "/api/v1/version",
  iconKey: null,
  monitorEnabled: true,
  url: "http://192.168.0.19:3000/",
  monitorUrl: "http://192.168.0.19:3000/api/v1/version",
  ...overrides,
});

const portalData: PortalDataV2 = {
  version: 2,
  networks: [
    { id: "1", name: "インターネット", accent: "violet", sortOrder: 30 },
    {
      id: "2",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "blue",
      sortOrder: 10,
    },
    {
      id: "3",
      name: "OCIネットワーク",
      cidr: "192.168.253.0/24",
      accent: "orange",
      sortOrder: 20,
    },
  ],
  devices: [
    {
      id: "1",
      name: "fortigate",
      managementInterfaceId: "10",
      category: "network",
      meterEnabled: false,
    },
    {
      id: "2",
      name: "nanopi-r2s",
      managementInterfaceId: "11",
      category: "physical",
      meterEnabled: true,
      ssh: { user: "monitor", port: 22 },
    },
    {
      id: "3",
      name: "openmediavault",
      managementInterfaceId: "12",
      category: "vm",
      meterEnabled: true,
    },
    {
      id: "4",
      name: "notion",
      managementInterfaceId: "13",
      category: "service",
      meterEnabled: false,
    },
  ],
  interfaces: [
    {
      id: "10",
      deviceId: "1",
      name: "lan",
      networkId: "2",
      ip: "192.168.0.1",
      monitorEnabled: true,
    },
    {
      id: "11",
      deviceId: "2",
      name: "eth0",
      networkId: "2",
      ip: "192.168.0.19",
      monitorEnabled: true,
    },
    {
      id: "12",
      deviceId: "3",
      name: "eth0",
      networkId: "2",
      ip: "192.168.0.21",
      monitorEnabled: true,
    },
    {
      id: "13",
      deviceId: "4",
      name: "eth0",
      networkId: "1",
      ip: "",
      monitorEnabled: true,
    },
  ],
  relationNames: [
    {
      id: "relation-name-1",
      name: "バックアップ先",
      color: "#3b82f6",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 1,
    },
  ],
  relations: [
    {
      id: "20",
      relationNameId: "relation-name-1",
      relationName: "バックアップ先",
      fromDeviceId: "3",
      toDeviceId: "2",
      fromInterfaceId: "12",
      toInterfaceId: "11",
      fromServiceId: null,
      toServiceId: null,
      fromLabel: "VM",
      toLabel: "親ホスト",
      color: "#3b82f6",
      lineStart: "circle",
      lineEnd: "circle",
    },
  ],
  services: [
    service(),
    service({
      id: "2",
      deviceId: "4",
      interfaceId: "13",
      petname: "Notion",
      description: "外部SaaS",
      scheme: "https",
      port: 443,
      serviceUrl: "https://www.notion.so/",
      iconKey: "url:https://icons.example/notion.svg",
      monitorEnabled: false,
      url: "https://www.notion.so/",
      monitorUrl: "https://www.notion.so/",
    }),
  ],
  settings: {
    domain: "ouchi.local",
    title: "うちのラボ",
  },
};

const apiData: PortalApiData = {
  version: 2,
  projects: [
    { id: 1, name: "デフォルト", title: "うちのラボ", color: "#c39a4a", properties: {}, pluginProperties: {}, instructionProperties: {} },
  ],
  networks: portalData.networks.map((network, index) => ({
    id: index + 1,
    projectId: 1,
    name: network.name,
    iconKey: null,
    cidr: network.cidr ?? null,
    accent: network.accent,
    description: null,
    properties: {},
    pluginProperties: {}, instructionProperties: {},
    dhcpRanges: [],
    sortOrder: (index + 1) * 10,
  })),
  devices: portalData.devices.map((device, index) => ({
    id: index + 1,
    projectId: 1,
    hostname: device.name,
    petname: device.petname ?? null,
    properties: device.properties ?? {},
    pluginProperties: {}, instructionProperties: {},
    category: device.category,
    sshUser: device.ssh?.user ?? null,
    sshPort: device.ssh?.port ?? null,
    sshEnabled: device.sshEnabled ?? true,
    monitorEnabled: device.monitorEnabled ?? true,
    activeEnabled: device.activeEnabled ?? device.monitorEnabled ?? true,
    statusEnabled: device.statusEnabled ?? device.monitorEnabled ?? true,
    adminWebEnabled: device.adminWebEnabled ?? false,
    adminWebScheme: device.adminWebScheme ?? null,
    adminWebPort: device.adminWebPort ?? null,
    meterEnabled: device.meterEnabled ?? false,
    description: null,
    announcement: device.announcement ?? null,
    iconKey: device.iconKey ?? null,
    sortOrder: (index + 1) * 10,
    managementInterfaceId: device.managementInterfaceId
      ? Number(device.managementInterfaceId)
      : null,
    jumpDeviceId: device.jumpDeviceId ?? null,
    adminForwardInterfaceId: device.adminForwardInterfaceId
      ? Number(device.adminForwardInterfaceId)
      : null,
    adminForwardPort: device.adminForwardPort ?? null,
    interfaces: portalData.interfaces
      .filter((iface) => iface.deviceId === device.id)
      .map((iface) => ({
        id: Number(iface.id),
        projectId: 1,
        deviceId: index + 1,
        name: iface.name,
        kind: iface.kind ?? "physical",
        networkId: iface.networkId ? Number(iface.networkId) : null,
        ip: iface.ip || null,
        mac: iface.mac ?? null,
        monitorEnabled: iface.monitorEnabled ?? false,
        properties: iface.properties ?? {},
        pluginProperties: {}, instructionProperties: {},
      })),
  })),
  services: portalData.services.map((item, index) => ({
    id: index + 1,
    projectId: 1,
    deviceId:
      portalData.devices.findIndex(
        (device) => device.id === item.deviceId,
      ) + 1,
    interfaceId: item.interfaceId ? Number(item.interfaceId) : null,
    petname: item.petname,
    description: item.description ?? null,
    announcement: item.announcement ?? null,
    properties: item.properties ?? {},
    pluginProperties: {}, instructionProperties: {},
    port: item.port,
    protocol: item.protocol,
    scheme: item.scheme,
    topPath: item.topPath,
    monitorPath: item.monitorPath,
    serviceUrl: item.serviceUrl ?? null,
    sshUsername: item.sshUsername ?? null,
    forwardInterfaceId: item.forwardInterfaceId
      ? Number(item.forwardInterfaceId)
      : null,
    forwardPort: item.forwardPort ?? null,
    forwardIp: item.forwardIp ?? null,
    iconKey: item.iconKey,
    monitorEnabled: item.monitorEnabled ?? false,
    sortOrder: (index + 1) * 10,
    url: item.url ?? null,
    monitorUrl: item.monitorUrl ?? null,
  })),
  relationNames: portalData.relationNames.map((relationName, index) => ({
    id: index + 1,
    projectId: 1,
    name: relationName.name,
    color: relationName.color,
    lineStart: relationName.lineStart,
    lineEnd: relationName.lineEnd,
    relationCount: relationName.relationCount,
    sortOrder: (index + 1) * 10,
  })),
  relations: portalData.relations.map((relation, index) => ({
    sortOrder: (index + 1) * 10,
    id: index + 1,
    projectId: 1,
    relationNameId: Number(relation.relationNameId),
    relationName: relation.relationName,
    fromDeviceId: Number(relation.fromDeviceId),
    toDeviceId: Number(relation.toDeviceId),
    fromInterfaceId:
      relation.fromInterfaceId === null
        ? null
        : Number(relation.fromInterfaceId),
    toInterfaceId:
      relation.toInterfaceId === null ? null : Number(relation.toInterfaceId),
    fromInterfaceName:
      portalData.interfaces.find(
        (iface) => iface.id === relation.fromInterfaceId,
      )?.name ?? null,
    toInterfaceName:
      portalData.interfaces.find((iface) => iface.id === relation.toInterfaceId)
        ?.name ?? null,
    fromServiceId:
      relation.fromServiceId === null ? null : Number(relation.fromServiceId),
    toServiceId:
      relation.toServiceId === null ? null : Number(relation.toServiceId),
    fromServiceName: null,
    toServiceName: null,
    fromLabel: relation.fromLabel,
    toLabel: relation.toLabel,
    properties: relation.properties ?? {},
    pluginProperties: {}, instructionProperties: {},
    color: relation.color,
    lineStart: relation.lineStart,
    lineEnd: relation.lineEnd,
  })),
  settings: {
    domain: "ouchi.local",
    title: "うちのラボ",
  },
};

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

describe("OuchiPortal", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    // The portal's view lives in the URL hash; reset it so a view
    // opened by one test does not leak into the next mount.
    window.history.pushState(null, "", "/");
  });

  it("opens the view named by the URL hash and writes navigation back to it", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => jsonResponse(apiData));
    vi.stubGlobal("fetch", fetchMock);
    window.history.pushState(null, "", "/#/status");

    render(<OuchiPortal />);

    expect(
      await screen.findByRole("heading", { name: "ステータス" }),
    ).toBeInTheDocument();

    const memoButton = screen.getByRole("button", { name: /メモ/ });
    fireEvent.click(memoButton);
    expect(window.location.hash).toBe("#/memo?project=1");
    expect(memoButton).toHaveAttribute("aria-pressed", "true");
  });

it("opens the management tab named by the URL hash", async () => {
    const fetchMock = vi.fn((input: string | URL | Request) =>
      String(input).endsWith("/api/plugins")
        ? jsonResponse({ plugins: [] })
        : jsonResponse(apiData),
    );
    vi.stubGlobal("fetch", fetchMock);
    // The old monitoring tab merged into common settings, so
    // the legacy deep link lands there.
    window.history.pushState(null, "", "/#/manage?tab=monitoring");

    render(<OuchiPortal />);

    const settingsTab = await screen.findByRole("tab", {
      name: "共通設定",
    });
    expect(settingsTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("タイトル")).toHaveValue(
      "うちのラボ",
    );
    expect(screen.getByLabelText("ステータスタイムアウト（秒）")).toHaveValue(
      "300",
    );
    expect(window.location.hash).toContain("tab=monitoring");
  });

  it("loads the initial snapshot from the REST API", async () => {
    const fetchMock = vi
      .fn()
      .mockImplementation(() => jsonResponse(apiData));
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(<OuchiPortal />);

    expect(screen.getByText(/台帳を読み込んでいます/)).toBeInTheDocument();
    expect(await screen.findByText("nanopi-r2s")).toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-relation-legend"),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-portal-footer"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("関係先はタグ色")).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/portal",
      expect.objectContaining({ headers: expect.any(Object) }),
    );
  });

it("opens management from a relative YAML demo source", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(sampleYaml, {
          headers: { "Content-Type": "application/yaml" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const { container } = render(
      <OuchiPortal
        showTitle={false}
        yamlUrl="ouchi-ledger.sample.yaml"
      />,
    );

    expect(
      await screen.findByText("ホームダッシュボード", { exact: true }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "あなたのおうち環境" }),
    ).toBeVisible();
    expect(screen.queryByText("表示専用デモ")).not.toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-relation-legend"),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-portal-footer"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "管理" }),
    ).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    expect(
      within(view).getByText(/デモモードでは保存されません/),
    ).toBeVisible();
    expect(
      within(view).getAllByRole("tab").map((tab) => tab.textContent),
    ).toEqual([
      "ネットワーク",
      "デバイス",
      "関係",
      "プラグイン",
      "鍵",
      "共通設定",
      "ユーティリティ",
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      "ouchi-ledger.sample.yaml",
      expect.objectContaining({
        headers: { Accept: "application/yaml" },
      }),
    );
  });

  it("returns from a sub-view to the portal top through the registered go-home handler", async () => {
    const user = userEvent.setup();
    const goHomeRef: { current: (() => void) | null } = { current: null };
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as typeof window.scrollTo;
    render(
      <OuchiPortal data={portalData} goHomeRef={goHomeRef} showTitle={false} />,
    );

    await user.click(screen.getByRole("button", { name: "管理" }));
    expect(
      screen.getByRole("region", { name: "ouchiを管理" }),
    ).toBeVisible();
    expect(goHomeRef.current).toBeTypeOf("function");

    act(() => {
      goHomeRef.current?.();
    });
    expect(
      screen.queryByRole("region", { name: "ouchiを管理" }),
    ).not.toBeInTheDocument();
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("shows an error with a jump instead of the relation builder when no relation name is registered", async () => {
    const user = userEvent.setup();
    render(
      <OuchiPortal
        data={{ ...portalData, relationNames: [], relations: [] }}
      />,
    );

    await user.click(screen.getByRole("button", { name: "地図のメニュー" }));
    await user.click(screen.getByRole("menuitem", { name: "関係を追加" }));

    expect(
      screen.getByText(
        "関係名が登録されていません。先に関係名を登録してください。",
      ),
    ).toBeVisible();
    expect(
      screen.queryByLabelText("クイック関係構築"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "関係名を登録" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    expect(
      within(view).getByRole("tab", { name: "関係" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(
      screen.queryByText(
        "関係名が登録されていません。先に関係名を登録してください。",
      ),
    ).not.toBeInTheDocument();
  });

  it("opens the launcher from the sidebar nav and returns to the board", async () => {
    const user = userEvent.setup();
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "ランチャー" }));
    expect(
      screen.getByRole("heading", { name: "ランチャー" }),
    ).toBeVisible();
    // Flat list in device order; no network group headings.
    expect(
      screen.queryByRole("heading", { name: /おうちLAN/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: /インターネット/ }),
    ).not.toBeInTheDocument();
    const tile = screen.getByRole("link", { name: /おうちGit/ });
    expect(tile).toHaveAttribute("href", "http://192.168.0.19:3000/");
    expect(tile.textContent).toContain("nanopi-r2s");

    await user.click(screen.getByRole("button", { name: "地図" }));
    expect(
      screen.queryByRole("heading", { name: "ランチャー" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "アイコン表示" }),
    ).toBeVisible();
  });

  it("scrolls to the top from the built-in title home buttons", async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    window.scrollTo = scrollTo as typeof window.scrollTo;
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "トップへ戻る" }));
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
    await user.click(screen.getByRole("button", { name: "ouchi.local" }));
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });

it("opens every management tab in YAML demo mode", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        Promise.resolve(
          new Response(sampleYaml, {
            headers: { "Content-Type": "application/yaml" },
          }),
        ),
      ),
    );

    render(
      <OuchiPortal
        showTitle={false}
        yamlUrl="ouchi-ledger.sample.yaml"
      />,
    );
    await screen.findByText("ホームダッシュボード", { exact: true });
    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });

    // Networks is the initial tab; each tab opens its pane.
    expect(
      within(view).getByRole("tab", { name: "ネットワーク" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(within(view).getByText("ホームラボ", { selector: ".ouchi-m3-item-name" })).toBeVisible();

    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    expect(within(view).getByText("L3 Switch", { selector: ".ouchi-m3-item-name" })).toBeVisible();
    // Services live in the devices tab's left column.
    await user.click(within(view).getByText("L3 Switch", { selector: ".ouchi-m3-item-name" }));
    expect(within(view).getByText("ホームダッシュボード")).toBeVisible();

    await user.click(within(view).getByRole("tab", { name: "関係" }));
    expect(within(view).getByText("レプリケーション", { selector: ".ouchi-m3-item-name" })).toBeVisible();

    await user.click(within(view).getByRole("tab", { name: "プラグイン" }));
    expect(
      within(view).getByText("プラグインの登録"),
    ).toBeVisible();

    await user.click(within(view).getByRole("tab", { name: "関係" }));
    expect(within(view).getAllByText("VM").length).toBeGreaterThan(0);

    await user.click(within(view).getByRole("tab", { name: "共通設定" }));
    expect(within(view).getByLabelText("タイトル")).toHaveValue(
      "あなたのおうち環境",
    );

    await user.click(
      within(view).getByRole("tab", { name: "ユーティリティ" }),
    );
    expect(
      within(view).getByRole("button", { name: "YAMLをエクスポート" }),
    ).toBeEnabled();
    // Renumbering left the utility tab with the 3-pane screen.
    expect(
      within(view).queryByRole("button", {
        name: "表示順を振りなおす",
      }),
    ).not.toBeInTheDocument();
  });

it("keeps demo editing disabled but allows export", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (_input: string | URL | Request, _init?: RequestInit) =>
        Promise.resolve(
          new Response(sampleYaml, {
            headers: { "Content-Type": "application/yaml" },
          }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );

    render(
      <OuchiPortal
        showTitle={false}
        yamlUrl="ouchi-ledger.sample.yaml"
      />,
    );
    await screen.findByText("ホームダッシュボード", { exact: true });
    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });

    // Add and delete in the left tiers are disabled.
    expect(
      within(view).getByRole("button", { name: "新規ネットワーク" }),
    ).toBeDisabled();
    within(view)
      .getAllByLabelText(/を削除$/)
      .forEach((button) => expect(button).toBeDisabled());

    // Selecting a device shows its properties, all read-only.
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("L3 Switch", { selector: ".ouchi-m3-item-name" }));
    expect(within(view).getByLabelText("ホスト名")).toHaveValue(
      "l3-switch",
    );
    expect(within(view).getByLabelText("ホスト名")).toBeDisabled();
    expect(within(view).getByLabelText("種別")).toBeDisabled();

    await user.click(within(view).getByRole("tab", { name: "共通設定" }));
    expect(within(view).getByLabelText("タイトル")).toBeDisabled();
    expect(
      within(view).getByLabelText("ステータスタイムアウト（秒）"),
    ).toBeDisabled();

    await user.click(
      within(view).getByRole("tab", { name: "ユーティリティ" }),
    );
    expect(
      within(view).getByLabelText("インポートするYAMLファイル"),
    ).toBeDisabled();
    const exportButton = within(view).getByRole("button", {
      name: "YAMLをエクスポート",
    });
    expect(exportButton).toBeEnabled();
    await user.click(exportButton);
    expect(
      await within(view).findByText(
        "ouchi-ledger-demo.yaml をダウンロードしました。",
      ),
    ).toBeVisible();
    // Nothing was written: every request stayed a read.
    expect(
      fetchMock.mock.calls.every(
        ([, init]) => !init?.method || init.method === "GET",
      ),
    ).toBe(true);
  });

  it("keeps API mode service tiles as external links", () => {
    render(<OuchiPortal data={portalData} />);

    expect(
      screen.getByRole("link", { name: /おうちGit/ }),
    ).toHaveAttribute("href", "http://192.168.0.19:3000/");
    expect(
      screen.queryByRole("alertdialog"),
    ).not.toBeInTheDocument();
  });

  it("shows the exact in-app alert without navigating for demo service tiles", async () => {
    const user = userEvent.setup();
    let currentYaml = sampleYaml;
    const fetchMock = vi.fn(
      () =>
        Promise.resolve(
          new Response(currentYaml, {
            headers: { "Content-Type": "application/yaml" },
          }),
        ),
    );
    const openSpy = vi
      .spyOn(window, "open")
      .mockImplementation(() => null);
    vi.stubGlobal("fetch", fetchMock);
    const initialLocation = window.location.href;

    const firstRender = render(
      <OuchiPortal
        showTitle={false}
        yamlUrl="ouchi-ledger.sample.yaml"
      />,
    );
    const configuredTile = await screen.findByRole("button", {
      name: /ホームダッシュボードを開く/,
    });
    expect(configuredTile).not.toHaveAttribute("href");

    await user.click(configuredTile);
    let alertDialog = await screen.findByRole("alertdialog");
    expect(
      within(alertDialog).getByText(demoServiceLinkMessage, {
        exact: true,
      }),
    ).toBeVisible();
    expect(openSpy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(initialLocation);

    await user.click(
      within(alertDialog).getByRole("button", { name: "閉じる" }),
    );
    expect(
      screen.queryByRole("alertdialog"),
    ).not.toBeInTheDocument();
    firstRender.unmount();

    currentYaml = sampleYaml.replace(
      "    serviceUrl: https://drive.google.com/",
      "    serviceUrl: null",
    );
    render(
      <OuchiPortal
        showTitle={false}
        yamlUrl="ouchi-ledger.sample.yaml"
      />,
    );
    const missingUrlTile = await screen.findByRole("button", {
      name: "Google Driveを開く",
    });
    expect(missingUrlTile).not.toHaveAttribute("href");

    await user.click(missingUrlTile);
    alertDialog = await screen.findByRole("alertdialog");
    expect(
      within(alertDialog).getByText(demoServiceLinkMessage, {
        exact: true,
      }),
    ).toBeVisible();
    expect(openSpy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(initialLocation);
  });

  it("renders API data and category headings only when non-empty", () => {
    const { container } = render(<OuchiPortal data={portalData} />);
    const networks = container.querySelectorAll(".ouchi-network-card");

    expect(networks[networks.length - 1]).toHaveAttribute(
      "aria-labelledby",
      "network-1",
    );
    const homeLan = screen.getByRole("article", { name: "おうちLAN" });
    expect(
      within(homeLan).getByRole("heading", { name: "ネットワーク機器" }),
    ).toBeInTheDocument();
    expect(
      within(homeLan).getByRole("heading", { name: "物理マシン" }),
    ).toBeInTheDocument();
    expect(
      within(homeLan).getByRole("heading", { name: "VM" }),
    ).toBeInTheDocument();
    expect(
      within(homeLan).queryByRole("heading", { name: "サービス" }),
    ).not.toBeInTheDocument();
    const categoryIcons = Array.from(
      homeLan.querySelectorAll(
        ".ouchi-device-category-header .ouchi-device-category-icon",
      ),
    );
    expect(categoryIcons).toHaveLength(3);
    expect(
      homeLan.querySelector(
        ".ouchi-device-category-icon--network svg",
      ),
    ).toBeInTheDocument();
    expect(
      homeLan.querySelector(
        ".ouchi-device-category-icon--physical svg",
      ),
    ).toBeInTheDocument();
    expect(
      homeLan.querySelector(
        ".ouchi-device-category-icon--vm svg",
      ),
    ).toBeInTheDocument();
  });

  it("falls back to the hostname without duplicating it in the card subline", () => {
    const { container } = render(<OuchiPortal data={portalData} />);
    const card = container.querySelector('[data-device-id="2"]') as HTMLElement;

    expect(within(card).getAllByText("nanopi-r2s", { exact: true })).toHaveLength(
      1,
    );
    expect(card.querySelector(".ouchi-node-address")?.textContent).toBe(
      "192.168.0.19 / eth0",
    );
  });

  it("uses a device petname as the card title and keeps hostname in the subline", () => {
    const namedData: PortalDataV2 = {
      ...portalData,
      devices: portalData.devices.map((device) =>
        device.id === "2" ? { ...device, petname: "門番" } : device,
      ),
    };
    const { container } = render(<OuchiPortal data={namedData} />);
    const card = container.querySelector('[data-device-id="2"]') as HTMLElement;

    expect(within(card).getByText("門番", { exact: true })).toBeVisible();
    expect(card.querySelector(".ouchi-node-address")?.textContent).toBe(
      "192.168.0.19 / nanopi-r2s / eth0",
    );
  });

  it("does not render service status UI even when a provider returns state", () => {
    const providerData: PortalDataV2 = {
      ...portalData,
      services: portalData.services.map((item, index) => ({
        ...item,
        status: index === 0 ? "up" : "down",
      })),
    };
    const { container } = render(<OuchiPortal data={providerData} />);

    expect(
      container.querySelector(".ouchi-service-status"),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-status-legend"),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector(".ouchi-status-dot"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("稼働中")).not.toBeInTheDocument();
    expect(screen.queryByText("停止")).not.toBeInTheDocument();
  });

  it("does not render meter UI even when device resources are present", () => {
    const meterData: PortalDataV2 = {
      ...portalData,
      devices: portalData.devices.map((device) =>
        device.id === "2"
          ? {
              ...device,
              resources: {
                memoryPercent: 42,
                diskPercent: 68,
              },
            }
          : device,
      ),
    };
    const { container } = render(<OuchiPortal data={meterData} />);
    const nanopi = container.querySelector('[data-device-id="2"]');

    expect(nanopi).not.toBeNull();
    expect(
      (nanopi as HTMLElement).querySelector(".ouchi-resource-meters"),
    ).not.toBeInTheDocument();
    expect(
      (nanopi as HTMLElement).querySelector(".ouchi-resource-meter"),
    ).not.toBeInTheDocument();
    expect(within(nanopi as HTMLElement).queryByText("未取得")).not.toBeInTheDocument();
    expect(within(nanopi as HTMLElement).queryByText("42%")).not.toBeInTheDocument();
  });

  it("switches between icon and list views", async () => {
    const user = userEvent.setup();
    const { container } = render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "リスト表示" }));
    expect(container.querySelector(".ouchi-list-stack")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "リスト表示" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("highlights related devices without putting endpoint labels on cards", async () => {
    const user = userEvent.setup();
    const { container } = render(<OuchiPortal data={portalData} />);

    await user.click(
      screen.getByRole("button", { name: "openmediavaultを選択" }),
    );
    // Endpoint labels live on the line hover chips, not on the cards.
    expect(screen.queryByText("親ホスト")).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-device-id="2"]'),
    ).toHaveClass("ouchi-device-card--related");
    expect(
      container.querySelector('[data-device-id="1"]'),
    ).toHaveClass("ouchi-device-card--neutral");
  });

  it("shows the relation's endpoint labels as chips while a device is selected", async () => {
    const user = userEvent.setup();
    const templated = structuredClone(portalData);
    templated.relations[0].fromLabel = "VMhost";
    templated.relations[0].toLabel = "親ホスト8";

    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement) {
          if (this.classList.contains("ouchi-canvas")) {
            return rect(0, 0, 1200, 1000);
          }
          if (this.dataset.deviceId === "3") {
            return rect(20, 40, 240, 160);
          }
          if (this.dataset.deviceId === "2") {
            return rect(20, 400, 240, 160);
          }
          if (this.dataset.deviceId) {
            return rect(900, 40, 240, 160);
          }
        }
        return rect(0, 0, 0, 0);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [this.getBoundingClientRect()] as unknown as DOMRectList;
      },
    );

    const { container } = render(<OuchiPortal data={templated} />);
    await user.click(
      screen.getByRole("button", { name: "openmediavaultを選択" }),
    );
    // The labels appear as endpoint chips in the connector layer,
    // never as content inside a device card.
    const chips = await waitFor(() => {
      const found = container.querySelectorAll(
        ".ouchi-relation-endpoint-label",
      );
      expect(found).toHaveLength(2);
      return found;
    });
    expect(Array.from(chips, (chip) => chip.textContent)).toEqual([
      "VMhost",
      "親ホスト8",
    ]);
    expect(
      container.querySelector('[data-device-id] .ouchi-relation-endpoint-label'),
    ).toBeNull();
    // With endpoint labels set, the relation name does not sit at
    // the line's midpoint; it stays hover-tooltip-only.
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).not.toBeInTheDocument();

    fireEvent.click(container.querySelector(".ouchi-canvas") as HTMLElement);
    expect(
      container.querySelectorAll(".ouchi-relation-endpoint-label"),
    ).toHaveLength(0);
    expect(
      container.querySelector(".ouchi-relation-name-label"),
    ).not.toBeInTheDocument();
  });

  it("cycles relation display modes on the portal filter and persists them locally", async () => {
    const user = userEvent.setup();
    window.localStorage.clear();
    render(<OuchiPortal data={portalData} />);

    const chip = screen.getByRole("button", {
      name: "関係フィルター バックアップ先（選択時のみ）",
    });
    // The mode is shown by appearance (chip class) only: no state label
    // text ever appears, so the chip width never changes with the mode.
    expect(chip).toHaveClass("ouchi-relation-filter-chip--selected");
    expect(chip.textContent).toBe("バックアップ先");
    await user.click(chip);
    const alwaysChip = screen.getByRole("button", {
      name: "関係フィルター バックアップ先（常時表示）",
    });
    expect(alwaysChip).toHaveClass("ouchi-relation-filter-chip--always");
    expect(alwaysChip.textContent).toBe("バックアップ先");
    expect(window.localStorage.getItem("ouchi.relationDisplayModes.v1")).toBe(
      JSON.stringify({ "バックアップ先": "always" }),
    );

    await user.click(alwaysChip);
    const hiddenChip = screen.getByRole("button", {
      name: "関係フィルター バックアップ先（表示しない）",
    });
    expect(hiddenChip).toHaveClass("ouchi-relation-filter-chip--hidden");
    expect(hiddenChip.textContent).toBe("バックアップ先");

    await user.click(hiddenChip);
    expect(
      screen.getByRole("button", {
        name: "関係フィルター バックアップ先（選択時のみ）",
      }),
    ).toHaveClass("ouchi-relation-filter-chip--selected");
    window.localStorage.clear();
  });

it("uses a relation-name selector in the shared relation editor", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "関係" }));
    await user.click(
      within(view).getByText(
        "openmediavault / eth0 → nanopi-r2s / eth0",
      ),
    );
    // The relation name is a selector; color and line shape
    // live on the relation name, not on the relation.
    expect(within(view).getByLabelText("関係名")).toHaveValue(
      "バックアップ先",
    );
    expect(within(view).getByLabelText("接続元")).toHaveValue(
      "interface:12",
    );
    expect(within(view).getByLabelText("接続先")).toHaveValue(
      "interface:11",
    );
    expect(within(view).getByLabelText("接続元ラベル")).toHaveValue("VM");
    expect(within(view).getByLabelText("接続先ラベル")).toHaveValue(
      "親ホスト",
    );
    expect(within(view).queryByLabelText("色")).not.toBeInTheDocument();
  });

it("always shows label inputs and keeps labels across relation names", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const templated = structuredClone(portalData);
    templated.relationNames.push({
      id: "relation-name-2",
      name: "固定ラベル",
      color: "#22c55e",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 0,
    });
    render(<OuchiPortal data={templated} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "関係" }));
    await user.click(
      within(view).getByText(
        "openmediavault / eth0 → nanopi-r2s / eth0",
      ),
    );
    const fromInput = within(view).getByLabelText("接続元ラベル");
    const toInput = within(view).getByLabelText("接続先ラベル");
    expect(fromInput).toHaveValue("VM");
    expect(toInput).toHaveValue("親ホスト");

    await user.clear(fromInput);
    await user.type(fromInput, "host");
    await user.tab();
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/relations/20") &&
          init?.method === "PUT",
      );
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        fromLabel: "host",
        toLabel: "親ホスト",
      });
    });

    // Switching the relation name carries the stored labels
    // along untouched.
    await user.selectOptions(
      within(view).getByLabelText("関係名"),
      "固定ラベル",
    );
    await waitFor(() => {
      const calls = fetchMock.mock.calls.filter(
        ([input, init]) =>
          String(input).endsWith("/api/relations/20") &&
          init?.method === "PUT",
      );
      expect(
        JSON.parse(String(calls[calls.length - 1]?.[1]?.body)),
      ).toMatchObject({
        relationName: "固定ラベル",
        fromLabel: "VM",
        toLabel: "親ホスト",
      });
    });
  });

it("lists the picked name's relations and edits it through the shared relation editor", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "関係" }));

    // Relation names are the upper tier; the lower tier
    // lists the picked name's relations without repeating
    // the name on each row.
    expect(within(view).getByText("バックアップ先", { selector: ".ouchi-m3-item-name" })).toBeVisible();
    const relationRow = within(view)
      .getByText("openmediavault / eth0 → nanopi-r2s / eth0")
      .closest(".ouchi-m3-item") as HTMLElement;
    expect(relationRow.textContent).not.toContain("バックアップ先");
    await user.click(
      within(view).getByText(
        "openmediavault / eth0 → nanopi-r2s / eth0",
      ),
    );
    expect(within(view).getByLabelText("接続元")).toHaveValue(
      "interface:12",
    );
    expect(within(view).getByLabelText("接続先")).toHaveValue(
      "interface:11",
    );
    expect(within(view).getByLabelText("関係名")).toHaveValue(
      "バックアップ先",
    );

    const fromLabel = within(view).getByLabelText("接続元ラベル");
    await user.clear(fromLabel);
    await user.type(fromLabel, "VM2");
    await user.tab();
    await waitFor(() => {
      const updateCall = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/relations/20") &&
          init?.method === "PUT",
      );
      expect(updateCall).toBeDefined();
      expect(JSON.parse(String(updateCall?.[1]?.body))).toEqual({
        fromInterfaceId: 12,
        toInterfaceId: 11,
        fromServiceId: null,
        toServiceId: null,
        relationName: "バックアップ先",
        fromLabel: "VM2",
        toLabel: "親ホスト",
        properties: {},
        instructionProperties: {},
      });
    });
  });

it("adds and deletes relations from the relations tab", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "関係" }));
    await user.click(
      within(view).getByRole("button", { name: "関係を追加" }),
    );
    // The draft alone registers nothing; endpoints first.
    expect(
      fetchMock.mock.calls.some(
        ([input, init]) =>
          String(input).endsWith("/api/relations") &&
          init?.method === "POST",
      ),
    ).toBe(false);
    await user.selectOptions(
      within(view).getByLabelText("接続元"),
      "interface:10",
    );
    // No register button: completing both endpoints
    // registers the relation by itself.
    expect(
      within(view).queryByRole("button", { name: "登録" }),
    ).toBeNull();
    await user.selectOptions(
      within(view).getByLabelText("接続先"),
      "interface:11",
    );

    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/relations") &&
          init?.method === "POST",
      );
      expect(createCall).toBeDefined();
      expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({
        relationName: "バックアップ先",
        fromInterfaceId: 10,
        toInterfaceId: 11,
        fromServiceId: null,
        toServiceId: null,
      });
    });

    await user.click(
      within(view).getByLabelText("openmediavault / eth0 → nanopi-r2s / eth0を削除"),
    );
    const confirm = screen.getByRole("alertdialog", {
      name: "削除しますか",
    });
    await user.click(within(confirm).getByRole("button", { name: "削除する" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/relations/20",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });

it("creates, edits, counts, and deletes unused relation names", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const templated = structuredClone(portalData);
    templated.relationNames.push({
      id: "relation-name-2",
      name: "未使用",
      color: "#22c55e",
      lineStart: "circle",
      lineEnd: "circle",
      relationCount: 0,
    });
    render(<OuchiPortal data={templated} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "関係" }));
    await user.click(
      within(view).getByRole("button", { name: "新規関係名" }),
    );
    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/relation-names") &&
          init?.method === "POST",
      );
      expect(createCall).toBeDefined();
      expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({
        name: "新規関係名",
        color: "#6259d8",
        lineStart: "none",
        lineEnd: "arrow",
      });
    });

    // Edit the used name's color on the right; its count shows.
    await user.click(within(view).getByText("バックアップ先", { selector: ".ouchi-m3-item-name" }));
    expect(within(view).getByText("関係数")).toBeVisible();
    expect(
      within(view).getByText("1", { exact: true }),
    ).toBeVisible();
    const colorInput = within(view).getByLabelText("色");
    await user.clear(colorInput);
    await user.type(colorInput, "#ef4444");
    await user.tab();
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith(
            "/api/relation-names/relation-name-1",
          ) && init?.method === "PUT",
      );
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        name: "バックアップ先",
        color: "#ef4444",
      });
    });

    // A used name cannot be deleted; an unused one can.
    await user.click(
      within(view).getByLabelText("バックアップ先を削除"),
    );
    const blocked = screen.getByRole("alertdialog", {
      name: "削除できません",
    });
    expect(
      within(blocked).getByText("関係 1 が紐づくため削除できません"),
    ).toBeVisible();
    await user.click(within(blocked).getByRole("button", { name: "OK" }));

    await user.click(
      within(view).getByLabelText("未使用を削除"),
    );
    const confirm = screen.getByRole("alertdialog", {
      name: "削除しますか",
    });
    await user.click(within(confirm).getByRole("button", { name: "削除する" }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/relation-names/relation-name-2",
        expect.objectContaining({ method: "DELETE" }),
      ),
    );
  });

it("keeps a named relation-name color as text with a fallback swatch", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    const namedColorData = structuredClone(portalData);
    namedColorData.relationNames[0].color = "blue";
    render(<OuchiPortal data={namedColorData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(screen.getByRole("tab", { name: "関係" }));
    await user.click(screen.getByText("バックアップ先", { selector: ".ouchi-m3-item-name" }));

    expect(screen.getByLabelText("色")).toHaveValue("blue");
    // The swatch only speaks #rrggbb, so a named color
    // falls back to gray while the text keeps the name.
    expect(screen.getByLabelText("色（色）")).toHaveValue("#888888");
    expect(colorValueForInput("rebeccapurple")).toBe("#663399");
  });

  it("draws adjacent pairs between duplicate device displays", async () => {
    const user = userEvent.setup();
    const duplicateData: PortalDataV2 = {
      ...portalData,
      interfaces: [
        ...portalData.interfaces,
        {
          id: "14",
          deviceId: "1",
          name: "oci",
          networkId: "3",
          ip: "192.168.253.1",
        },
        {
          id: "15",
          deviceId: "1",
          name: "wan1",
          networkId: "1",
          ip: "10.0.0.1",
        },
      ],
      relations: [],
      services: [],
    };
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement) {
          if (this.classList.contains("ouchi-canvas")) {
            return rect(0, 0, 1200, 1000);
          }
          const interfaceId = this
            .getAttribute("aria-labelledby")
            ?.replace("device-", "");
          if (this.dataset.deviceId && interfaceId) {
            const top =
              interfaceId === "14"
                ? 40
                : interfaceId === "10"
                  ? 220
                  : interfaceId === "15"
                    ? 420
                    : 700;
            return rect(20, top, 240, 160);
          }
        }
        return rect(0, 0, 0, 0);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [this.getBoundingClientRect()] as unknown as DOMRectList;
      },
    );

    const { container } = render(<OuchiPortal data={duplicateData} />);
    await user.click(
      screen.getAllByRole("button", { name: "fortigateを選択" })[0],
    );

    await waitFor(() => {
      expect(
        container.querySelectorAll(".ouchi-relation-connector--same-device"),
      ).toHaveLength(2);
    });
    const circles = container.querySelectorAll(
      ".ouchi-relation-connector--same-device circle",
    );
    expect(Array.from(circles, (circle) => circle.getAttribute("cx"))).toEqual(
      ["140", "104.33333333333333", "175.66666666666666", "140"],
    );
    expect(
      Array.from(
        circles,
        (circle) => circle.getAttribute("cy"),
      ).sort(),
    ).toEqual(["188", "188", "232", "432"]);
    expect(
      Array.from(
        container.querySelectorAll(
          ".ouchi-relation-connector--same-device .ouchi-relation-visible",
        ),
        (path) => path.getAttribute("d"),
      ),
    ).toEqual([
      "M 140 232 L 104.33333333333333 188",
      "M 175.66666666666666 188 L 140 432",
    ]);
    expect(
      container.querySelector(".ouchi-relation-card-mask"),
    ).not.toBeInTheDocument();
  });

  it("draws service-endpoint relations from tile icon to tile icon", async () => {
    const user = userEvent.setup();
    const tileData: PortalDataV2 = {
      version: 2,
      networks: [
        { id: "1", name: "おうちLAN", accent: "blue", sortOrder: 10 },
      ],
      devices: [
        { id: "1", name: "app-a", category: "physical", meterEnabled: false, managementInterfaceId: "11" },
        { id: "2", name: "app-b", category: "physical", meterEnabled: false, managementInterfaceId: "12" },
      ],
      interfaces: [
        {
          id: "11",
          deviceId: "1",
          name: "eth0",
          networkId: "1",
          ip: "192.168.0.51",
        },
        {
          id: "12",
          deviceId: "2",
          name: "eth0",
          networkId: "1",
          ip: "192.168.0.52",
        },
      ],
      relationNames: [
        {
          id: "rn1",
          name: "Webhook",
          color: "#7c3aed",
          lineStart: "circle",
          lineEnd: "circle",
          relationCount: 1,
        },
      ],
      relations: [
        {
          id: "r1",
          relationNameId: "rn1",
          relationName: "Webhook",
          fromDeviceId: "1",
          toDeviceId: "2",
          fromInterfaceId: null,
          toInterfaceId: null,
          fromServiceId: "s1",
          toServiceId: "s2",
          fromLabel: "",
          toLabel: "",
          color: "#7c3aed",
          lineStart: "circle",
          lineEnd: "circle",
        },
      ],
      services: [
        service({ id: "s1", deviceId: "1", interfaceId: "11", petname: "appa" }),
        service({ id: "s2", deviceId: "2", interfaceId: "12", petname: "appb" }),
      ],
      settings: { domain: "ouchi.local", title: "タイル確認" },
    };
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        x: left,
        y: top,
        left,
        top,
        width,
        height,
        right: left + width,
        bottom: top + height,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement) {
          if (this.classList.contains("ouchi-canvas")) {
            return rect(0, 0, 1200, 1000);
          }
          if (this.classList.contains("ouchi-service-icon-wrap")) {
            const serviceId =
              this.closest("[data-service-id]")?.getAttribute(
                "data-service-id",
              );
            if (serviceId === "s1") {
              return rect(40, 100, 50, 50);
            }
            if (serviceId === "s2") {
              return rect(420, 100, 50, 50);
            }
          }
          if (this.dataset.deviceId === "1") {
            return rect(20, 40, 240, 300);
          }
          if (this.dataset.deviceId === "2") {
            return rect(400, 40, 240, 300);
          }
        }
        return rect(0, 0, 0, 0);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [this.getBoundingClientRect()] as unknown as DOMRectList;
      },
    );

    const { container } = render(<OuchiPortal data={tileData} />);
    // Device selection alone never draws a tile relation.
    await user.click(screen.getByRole("button", { name: "app-aを選択" }));
    await waitFor(() => {
      expect(
        container.querySelectorAll(
          ".ouchi-relation-connector .ouchi-relation-visible",
        ),
      ).toHaveLength(0);
    });

    // Selecting the tile draws its relations.
    await user.click(container.querySelector('[data-service-id="s1"]')!);
    const lines = await waitFor(() => {
      const found = container.querySelectorAll(
        ".ouchi-relation-connector .ouchi-relation-visible",
      );
      expect(found).toHaveLength(1);
      return found;
    });
    // Icon centres are (65, 125) and (445, 125); the line runs from
    // 8px outside the first icon's right edge to 8px outside the
    // second icon's left edge.
    expect(lines[0].getAttribute("d")).toBe("M 98 125 L 412 125");
    // Only the selected tile carries a selection frame; the
    // counterpart tile is never highlighted in conjunction.
    expect(
      container.querySelector(
        '[data-service-id="s1"]',
      )?.classList.contains("ouchi-service-tile--selected"),
    ).toBe(true);
    expect(
      container.querySelector(
        '[data-service-id="s2"]',
      )?.classList.contains("ouchi-service-tile--selected"),
    ).toBe(false);
    expect(
      container.querySelector(".ouchi-service-tile--related"),
    ).toBeNull();

    // Selecting a card clears the tile selection and its lines.
    await user.click(screen.getByRole("button", { name: "app-bを選択" }));
    await waitFor(() => {
      expect(
        container.querySelectorAll(
          ".ouchi-relation-connector .ouchi-relation-visible",
        ),
      ).toHaveLength(0);
    });
    expect(
      container.querySelector(
        '[data-service-id="s1"]',
      )?.classList.contains("ouchi-service-tile--selected"),
    ).toBe(false);
  });

  it("draws the l3-switch demo chain between adjacent top and bottom points", async () => {
    const user = userEvent.setup();
    const demoData = ledgerYamlToPortalData(sampleYaml);
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement && this.classList.contains("ouchi-canvas")) {
          return rect(0, 0, 1200, 1600);
        }
        if (this instanceof HTMLElement && this.dataset.deviceId === "device-1") {
          const interfaceId = this
            .getAttribute("aria-labelledby")
            ?.replace("device-", "");
          const top =
            interfaceId === "interface-1"
              ? 100
              : interfaceId === "interface-2"
                ? 400
                : interfaceId === "interface-3"
                  ? 700
                  : interfaceId === "interface-4"
                    ? 1000
                    : 1300;
          return rect(20, top, 240, 160);
        }
        return rect(20, 1200, 240, 160);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [
          this.getBoundingClientRect(),
        ] as unknown as DOMRectList;
      },
    );

    const { container } = render(
      <OuchiPortal data={demoData} showTitle={false} />,
    );
    await user.click(
      screen.getAllByRole("button", { name: "L3 Switchを選択" })[0],
    );

    await waitFor(() => {
      expect(
        container.querySelectorAll(
          ".ouchi-relation-connector--same-device .ouchi-relation-visible",
        ),
      ).toHaveLength(4);
    });
    const paths = Array.from(
      container.querySelectorAll<SVGPathElement>(
        ".ouchi-relation-connector--same-device .ouchi-relation-visible",
      ),
      (path) => path.getAttribute("d"),
    );
    expect(paths).toEqual([
      "M 140 248 L 140 412",
      "M 140 548 L 140 712",
      "M 140 848 L 140 1012",
      "M 140 1148 L 140 1312",
    ]);
    expect(paths.every((path) => path?.includes(" L "))).toBe(true);
    expect(paths.every((path) => !path?.includes(" C "))).toBe(true);
  });

  it("draws cedar-host's three VM relations from separate bottom points", async () => {
    const user = userEvent.setup();
    const demoData = ledgerYamlToPortalData(sampleYaml);
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement && this.classList.contains("ouchi-canvas")) {
          return rect(0, 0, 1200, 1600);
        }
        if (this instanceof HTMLElement && this.dataset.deviceId) {
          const interfaceId = this
            .getAttribute("aria-labelledby")
            ?.replace("device-", "");
          if (interfaceId === "interface-6") {
            return rect(20, 200, 240, 160);
          }
          if (interfaceId === "interface-16") {
            return rect(20, 500, 240, 160);
          }
          if (interfaceId === "interface-15") {
            return rect(300, 500, 240, 160);
          }
          if (interfaceId === "interface-17") {
            return rect(580, 500, 240, 160);
          }
        }
        return rect(20, 1200, 240, 160);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [
          this.getBoundingClientRect(),
        ] as unknown as DOMRectList;
      },
    );

    const { container } = render(
      <OuchiPortal data={demoData} showTitle={false} />,
    );
    await user.click(
      screen.getByRole("button", { name: "Aliciaを選択" }),
    );

    const relationPaths = await waitFor(() => {
      const paths = Array.from(
        container.querySelectorAll<SVGPathElement>(
          ".ouchi-relation-connector--relation .ouchi-relation-visible",
        ),
        (path) => path.getAttribute("d"),
      );
      expect(paths).toHaveLength(3);
      return paths;
    });
    expect(relationPaths).toEqual([
      "M 140 348 L 420 512",
      "M 86.5 348 L 140 512",
      "M 193.5 348 L 700 512",
    ]);
    expect(
      container.querySelector(".ouchi-relation-card-mask"),
    ).not.toBeInTheDocument();
  });

  it("shows endpoint labels at both ends while a device is selected", async () => {
    const user = userEvent.setup();
    const rect = (
      left: number,
      top: number,
      width: number,
      height: number,
    ): DOMRect =>
      ({
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
        x: left,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this instanceof HTMLElement) {
          if (this.classList.contains("ouchi-canvas")) {
            return rect(0, 0, 1200, 1000);
          }
          if (this.dataset.deviceId === "3") {
            return rect(20, 40, 240, 160);
          }
          if (this.dataset.deviceId === "2") {
            return rect(20, 400, 240, 160);
          }
          if (this.dataset.deviceId) {
            return rect(900, 40, 240, 160);
          }
        }
        return rect(0, 0, 0, 0);
      },
    );
    vi.spyOn(Element.prototype, "getClientRects").mockImplementation(
      function (this: Element) {
        return [this.getBoundingClientRect()] as unknown as DOMRectList;
      },
    );

    const { container } = render(<OuchiPortal data={portalData} />);
    await user.click(
      screen.getByRole("button", { name: "openmediavaultを選択" }),
    );

    const group = await waitFor(() => {
      const found = container.querySelector(
        ".ouchi-relation-connector--relation",
      );
      expect(found).not.toBeNull();
      return found as Element;
    });
    // Selecting the device already shows both endpoint labels.
    const labels = await waitFor(() => {
      const found = container.querySelectorAll(
        ".ouchi-relation-endpoint-label",
      );
      expect(found).toHaveLength(2);
      return found;
    });
    expect(Array.from(labels, (label) => label.textContent)).toEqual([
      "VM",
      "親ホスト",
    ]);
    expect(labels[0]).toHaveClass("ouchi-relation-endpoint-label--bottom");
    expect((labels[0] as HTMLElement).style.left).toBe("140px");
    expect((labels[0] as HTMLElement).style.top).toBe("188px");
    expect(labels[1]).toHaveClass("ouchi-relation-endpoint-label--top");
    expect((labels[1] as HTMLElement).style.left).toBe("140px");
    expect((labels[1] as HTMLElement).style.top).toBe("412px");

    fireEvent.pointerEnter(group, { clientX: 140, clientY: 300 });
    fireEvent.pointerMove(group, { clientX: 140, clientY: 300 });
    expect(screen.getByRole("tooltip")).toHaveTextContent("バックアップ先");

    // Leaving the line keeps the labels: the selection still holds.
    fireEvent.pointerLeave(group);
    expect(
      container.querySelectorAll(".ouchi-relation-endpoint-label"),
    ).toHaveLength(2);
  });

  it("clears selection when clicking outside a device", () => {
    const { container } = render(<OuchiPortal data={portalData} />);
    const card = container.querySelector('[data-device-id="2"]');
    fireEvent.click(card as HTMLElement);
    expect(card).toHaveClass("ouchi-device-card--selected");
    fireEvent.click(container.querySelector(".ouchi-canvas") as HTMLElement);
    expect(card).not.toHaveClass("ouchi-device-card--selected");
  });

it("shows API-backed management data and no localStorage copy", async () => {
    const user = userEvent.setup();
    const storageSpy = vi.spyOn(Storage.prototype, "setItem");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    expect(within(view).getByText("おうちLAN", { selector: ".ouchi-m3-item-name" })).toBeVisible();
    expect(within(view).queryByText(/localStorage/)).not.toBeInTheDocument();
    expect(storageSpy).not.toHaveBeenCalled();
  });

it("blocks device deletion while dependents remain", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(() => jsonResponse({ plugins: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(screen.getByRole("tab", { name: "デバイス" }));
    await user.click(
      screen.getByLabelText("nanopi-r2sを削除"),
    );
    const blocked = screen.getByRole("alertdialog", {
      name: "削除できません",
    });
    expect(
      within(blocked).getByText(
        "I/F 1・サービス 1・関係 1 が紐づくため削除できません",
      ),
    ).toBeVisible();
    expect(
      within(blocked).queryByRole("button", { name: "削除する" }),
    ).not.toBeInTheDocument();
    await user.click(within(blocked).getByRole("button", { name: "OK" }));
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/devices/2",
      expect.objectContaining({ method: "DELETE" }),
    );
  });

it("switches to a full-screen seven-tab management view and preserves portal state", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    const { container } = render(<OuchiPortal data={portalData} />);

    await user.click(
      screen.getByRole("button", { name: "nanopi-r2sを選択" }),
    );
    expect(container.querySelector('[data-device-id="2"]')).toHaveClass(
      "ouchi-device-card--selected",
    );

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    expect(view).toHaveClass("ouchi-manage-view");
    expect(
      screen.queryByRole("dialog", { name: "ouchiを管理" }),
    ).not.toBeInTheDocument();

    const tabs = within(view).getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "ネットワーク",
      "デバイス",
      "関係",
      "プラグイン",
      "鍵",
      "共通設定",
      "ユーティリティ",
    ]);
    expect(
      within(view).getByRole("tab", { name: "ネットワーク" }),
    ).toHaveAttribute("aria-selected", "true");

    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    expect(
      within(view).getByRole("tab", { name: "デバイス" }),
    ).toHaveAttribute("aria-selected", "true");
    expect(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" })).toBeVisible();
    expect(within(view).queryByRole("table")).not.toBeInTheDocument();

    await user.click(within(view).getByRole("tab", { name: "関係" }));
    expect(within(view).getByText("バックアップ先", { selector: ".ouchi-m3-item-name" })).toBeVisible();

    expect(within(view).getByText("使用 1件")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "地図" }));
    expect(container.querySelector('[data-device-id="2"]')).toHaveClass(
      "ouchi-device-card--selected",
    );
  });

it("shows petname as the management device title without a grey address", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    const namedData: PortalDataV2 = {
      ...portalData,
      devices: portalData.devices.map((device) =>
        device.id === "2" ? { ...device, petname: "門番" } : device,
      ),
    };
    render(<OuchiPortal data={namedData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));

    const row = within(view)
      .getByText("門番", { exact: true, selector: ".ouchi-m3-item-name" })
      .closest(".ouchi-m3-item") as HTMLElement;
    expect(within(row).queryByText("192.168.0.19", { exact: true })).toBeNull();

    await user.click(within(view).getByText("門番", { exact: true, selector: ".ouchi-m3-item-name" }));
    expect(within(view).getByLabelText("表示名")).toHaveValue("門番");
    expect(within(view).getByLabelText("ホスト名")).toHaveValue(
      "nanopi-r2s",
    );
  });

it("shows the petname row with its fallback description", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));

    const petnameInput = within(view).getByLabelText("表示名");
    expect(within(view).getByLabelText("ホスト名")).toHaveValue(
      "nanopi-r2s",
    );
    await user.click(petnameInput);
    expect(
      within(view).getByText("表示用の名前。空ならホスト名を表示します。"),
    ).toBeVisible();
  });

it("shows services under their device and keeps icon selection on the right", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));

    // The device's services sit in the left column's service
    // tier; the row carries the name only, no grey sublabel.
    const gitRow = within(view)
      .getByText("おうちGit", { exact: true })
      .closest(".ouchi-m3-item") as HTMLElement;
    expect(gitRow.textContent).not.toContain("eth0限定・:3000");

    await user.click(within(view).getByText("おうちGit"));
    expect(within(view).getByLabelText("名前")).toHaveValue("おうちGit");
    const iconButton = within(view).getByRole("button", { name: "Icon" });
    expect(iconButton.textContent).toContain("デフォルト");

    // Notion belongs to the notion device; pick it there.
    // It carries an explicit icon; the button previews it.
    await user.click(within(view).getByText("notion", { selector: ".ouchi-m3-item-name" }));
    await user.click(within(view).getByText("Notion"));
    const notionIcon = within(view).getByRole("button", { name: "Icon" });
    expect(notionIcon.textContent).toContain(
      "https://icons.example/notion.svg",
    );
    expect(
      notionIcon.querySelector(".ouchi-service-mark--url"),
    ).not.toBeNull();
  });

  it("keeps management styling to plain tables, borders, and native dialogs", () => {
    const manageStyles = readFileSync(
      resolve(process.cwd(), "src/portal/styles/manage-simple.css"),
      "utf8",
    );
    expect(manageStyles).toContain("font-family: system-ui");
    expect(manageStyles).toMatch(/\.ouchi-manage-table \{/);
    expect(manageStyles).toMatch(/\.ouchi-manage-dialog::backdrop/);
    expect(manageStyles).not.toMatch(/linear-gradient|radial-gradient/);
    expect(manageStyles).not.toMatch(/box-shadow/);
  });

  it("unifies the map header bar with the other views", () => {
    expect(portalStyles).toMatch(
      /\.ouchi-portal-header \{[^}]*padding: 10px 16px;[^}]*border-bottom: 1px solid #ccc;/,
    );
    // Header actions must track the title's fluid line height, or the
    // map header grows taller than the other views' at narrower widths
    // (their titles shrink with the viewport, fixed buttons do not).
    expect(portalStyles).toMatch(
      /\.ouchi-segmented button \{\s*(?:\/\*[\s\S]*?\*\/\s*)?min-height: calc\(clamp\(24px, 2\.3vw, 31px\) \* 1\.15 - 2px\);/,
    );
    const quickRelationStyles = readFileSync(
      resolve(process.cwd(), "src/portal/styles/quick-relation.css"),
      "utf8",
    );
    expect(quickRelationStyles).toMatch(
      /\.ouchi-map-menu-trigger \{[^}]*width: calc\(clamp\(24px, 2\.3vw, 31px\) \* 1\.15\);\s*height: calc\(clamp\(24px, 2\.3vw, 31px\) \* 1\.15\);/,
    );
  });

it("displays settings.title and saves changes through the API", async () => {
    const user = userEvent.setup();
    let currentTitle = "うちのラボ";
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/plugins")) {
          return jsonResponse({ plugins: [] });
        }
        if (url.endsWith("/api/projects/1") && init?.method === "PUT") {
          currentTitle = JSON.parse(String(init.body)).title;
          return jsonResponse({
            id: 1,
            name: "デフォルト",
            title: currentTitle,
            color: "#c0a359",
            properties: {},
          });
        }
        const snapshot = structuredClone(apiData);
        snapshot.projects[0].title = currentTitle;
        snapshot.settings.title = currentTitle;
        return jsonResponse(snapshot);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal showTitle={false} />);

    expect(
      await screen.findByRole("heading", {
        name: "うちのラボ",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(screen.getByRole("tab", { name: "共通設定" }));
    const input = screen.getByLabelText("タイトル");
    expect(input).toHaveValue("うちのラボ");
    await user.clear(input);
    await user.type(input, "我が家のポータル");
    await user.tab();

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([request, init]) =>
          String(request).endsWith("/api/projects/1") &&
          init?.method === "PUT",
      );
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        name: "デフォルト",
        title: "我が家のポータル",
      });
    });
    expect(
      await screen.findByText("ポータルタイトルを保存しました。"),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "地図" }));
    expect(
      await screen.findByRole("heading", { name: "我が家のポータル" }),
    ).toBeVisible();
  });

it("saves the status timeout from the common settings tab", async () => {
    const user = userEvent.setup();
    let timeout = 300;
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/plugins")) {
          return jsonResponse({ plugins: [] });
        }
        if (url.endsWith("/api/settings") && init?.method === "PUT") {
          timeout = JSON.parse(String(init.body)).statusTimeoutSeconds;
          return jsonResponse({
            domain: "ouchi.local",
            title: "うちのラボ",
            properties: {},
            statusTimeoutSeconds: timeout,
          });
        }
        const snapshot = structuredClone(apiData);
        snapshot.settings = {
          domain: "ouchi.local",
          title: "うちのラボ",
          properties: {},
          statusTimeoutSeconds: timeout,
        };
        return jsonResponse(snapshot);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal showTitle={false} />);

    await user.click(
      await screen.findByRole("button", { name: "管理" }),
    );
    await user.click(screen.getByRole("tab", { name: "共通設定" }));
    const input = screen.getByLabelText("ステータスタイムアウト（秒）");
    expect(input).toHaveValue("300");
    await user.clear(input);
    await user.type(input, "120");
    await user.tab();

    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([request, init]) =>
          String(request).endsWith("/api/settings") &&
          init?.method === "PUT",
      );
      expect(JSON.parse(String(call?.[1]?.body))).toEqual({
        title: "うちのラボ",
        statusTimeoutSeconds: 120,
      });
    });
    expect(
      await screen.findByText("ステータスのタイムアウトを保存しました。"),
    ).toBeVisible();
  });

  it("shows status bubbles from /api/status polling", async () => {
    // The tiered per-card judgement (2026-12-08): device tiers
    // live on the card holding the information-retrieval
    // interface, so the fixture devices name theirs.
    const data: PortalDataV2 = {
      ...portalData,
      devices: portalData.devices.map((device) =>
        device.id === "1"
          ? { ...device, managementInterfaceId: "10" }
          : device.id === "2"
            ? { ...device, managementInterfaceId: "11" }
            : device,
      ),
    };
    const statusResponse = {
      timeoutSeconds: 300,
      devices: [
        {
          id: 1,
          level: "err",
          description: "down",
          properties: {
            CPU: {
              type: "int",
              value: 99,
              alarm: { level: "err", message: "down" },
            },
          },
          lastModified: "2026-12-03T00:01:00.000Z",
          timedOut: false,
          effectiveLevel: "err",
          aggregatedLevel: "err",
          statusExpected: true,
        },
        {
          id: 2,
          level: null,
          description: null,
          properties: {},
          lastModified: "2026-12-03T00:00:00.000Z",
          timedOut: true,
          effectiveLevel: "err",
          aggregatedLevel: "err",
          statusExpected: true,
        },
      ],
      services: [
        {
          id: 1,
          deviceId: 1,
          level: "warning",
          description: "hot",
          properties: {
            CPU: {
              type: "int",
              value: 92,
              alarm: { level: "warning", message: "熱い" },
            },
          },
          lastModified: "2026-12-03T00:01:00.000Z",
          timedOut: false,
          effectiveLevel: "warning",
          monitorEnabled: true,
        },
      ],
      interfaces: [
        {
          id: 10,
          deviceId: 1,
          level: "healthy",
          description: "到達確認",
          properties: {},
          lastModified: "2026-12-03T00:01:00.000Z",
          timedOut: false,
          effectiveLevel: "healthy",
          monitorEnabled: true,
        },
        {
          id: 11,
          deviceId: 2,
          level: "healthy",
          description: "到達確認",
          properties: {},
          lastModified: "2026-12-03T00:01:00.000Z",
          timedOut: false,
          effectiveLevel: "healthy",
          monitorEnabled: true,
        },
      ],
    };
    const fetchMock = vi.fn((input: string | URL | Request) =>
      String(input).endsWith("/api/status")
        ? jsonResponse(statusResponse)
        : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={data} />);

    // Device 1's own err alarm drives its card bubble (tier 4);
    // the bubble text is the alarm's message.
    expect(
      await screen.findByRole("img", { name: "異常ステータス：down" }),
    ).toBeVisible();
    const warningBubble = screen.getByRole("img", {
      name: "警告ステータス：熱い",
    });
    expect(warningBubble).toBeVisible();
    expect(warningBubble).toHaveTextContent("熱い");
    // Only the service tile carries the warning: services no
    // longer aggregate into their device.
    expect(
      screen.getAllByRole("img", { name: "警告ステータス：熱い" }),
    ).toHaveLength(1);
    // Device 2's status went silent: the device-unknown tier
    // with its fixed wording.
    const timeoutBubble = screen.getByRole("img", {
      name: "ステータス不明（タイムアウト）：ステータス取得できません",
    });
    expect(timeoutBubble).toBeVisible();
    expect(timeoutBubble).toHaveTextContent("ステータス取得できません");
    expect(screen.queryByText("HELP!")).toBeNull();
  });

  it("downloads YAML and requires a visible content check before importing", async () => {
    const user = userEvent.setup();
    const yaml = [
      "format: ouchi-ledger/1",
      "exportedAt: 2026-11-21T00:00:00.000Z",
      "settings:",
      "  domain: ouchi.local",
      "  title: うちのラボ",
      "networks: []",
      "devices: []",
      "relations: []",
      "services: []",
      "sshKeys: []",
      "deviceKeys: []",
      "",
    ].join("\n");
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/export")) {
          return Promise.resolve(
            new Response(yaml, {
              headers: {
                "Content-Disposition":
                  'attachment; filename="ouchi-ledger-test.yaml"',
                "Content-Type": "application/yaml",
              },
            }),
          );
        }
        if (url.endsWith("/api/import") && init?.method === "POST") {
          return jsonResponse({
            ok: true,
            imported: {
              networks: 0,
              devices: 0,
              memberships: 0,
              relationNames: 0,
              relations: 0,
              services: 0,
              sshKeys: 0,
              deviceKeys: 0,
            },
          });
        }
        return jsonResponse(apiData);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
      () => undefined,
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(screen.getByRole("tab", { name: "ユーティリティ" }));
    await user.click(
      screen.getByRole("button", { name: "YAMLをエクスポート" }),
    );
    expect(
      await screen.findByText(
        "ouchi-ledger-test.yaml をダウンロードしました。",
      ),
    ).toBeVisible();

    const file = new File([yaml], "ledger.yaml", {
      type: "application/yaml",
    });
    Object.defineProperty(file, "text", {
      configurable: true,
      value: () => Promise.resolve(yaml),
    });
    await user.upload(
      screen.getByLabelText("インポートするYAMLファイル"),
      file,
    );
    expect(await screen.findByText("ledger.yaml")).toBeVisible();
    expect(
      screen.getByRole("alert").textContent,
    ).toContain("現在のネットワーク");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/import"),
      expect.anything(),
    );

    await user.click(
      screen.getByRole("button", {
        name: "内容を確認して全置き換え",
      }),
    );
    await waitFor(() => {
      const importCall = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/import") &&
          init?.method === "POST",
      );
      expect(importCall?.[1]?.body).toBe(yaml);
    });
    expect(
      await screen.findByText(/全置き換えが完了しました/),
    ).toBeVisible();
  });

it("adds a service with defaults and shows no status input", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ id: 99 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));

    // An existing service's rows: link settings, no subdomain
    // or initial-status input.
    await user.click(within(view).getByText("おうちGit"));
    expect(within(view).getByLabelText("名前")).toHaveValue("おうちGit");
    expect(within(view).getByLabelText("リンク種類")).toHaveValue("http");
    expect(within(view).getByLabelText("プロトコル")).toHaveValue("tcp");
    expect(
      within(view).queryByText(/サブドメイン|初期状態|状態プロバイダ|稼働状態/),
    ).not.toBeInTheDocument();

    await user.click(
      within(view).getByRole("button", { name: "新規サービス" }),
    );
    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/services") &&
          init?.method === "POST",
      );
      expect(createCall).toBeDefined();
      // A new service belongs to the selected device,
      // with no interface restriction.
      expect(JSON.parse(String(createCall?.[1]?.body))).toEqual({
        deviceId: 2,
        interfaceId: null,
        petname: "新規サービス",
        port: 80,
        protocol: "tcp",
        scheme: "http",
      });
    });
  });

it("edits link settings on the right, keeping a hand-set port", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));
    await user.click(within(view).getByText("おうちGit"));

    expect(within(view).getByLabelText("ポート")).toHaveValue("3000");
    // SSHユーザー名 only shows for the ssh link kind.
    expect(
      within(view).queryByLabelText("SSHユーザー名"),
    ).not.toBeInTheDocument();
    await user.selectOptions(within(view).getByLabelText("リンク種類"), "ssh");
    await waitFor(() => {
      const call = fetchMock.mock.calls.find(
        ([input, init]) =>
          String(input).endsWith("/api/services/1") &&
          init?.method === "PUT",
      );
      // 3000 is hand-set, so it does not follow the kind.
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        scheme: "ssh",
        port: 3000,
      });
    });
    // After the save reloads with scheme ssh, the
    // SSHユーザー名 row appears in 接続.
    rerender(
      <OuchiPortal
        data={{
          ...portalData,
          services: portalData.services.map((item) =>
            item.id === "1" ? { ...item, scheme: "ssh" as const } : item,
          ),
        }}
      />,
    );
    expect(within(view).getByLabelText("SSHユーザー名")).toBeInTheDocument();
  });

  it("saves the service monitor checkbox from the base tab", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    // services[1] (Notion) is explicitly unmonitored.
    render(
      <EntityDialog
        data={portalData}
        editingId={portalData.services[1].id}
        kind="service"
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "サービスを編集" });
    const checkbox = within(dialog).getByRole("checkbox", {
      name: /監視する/,
    });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledWith(
      "service",
      expect.objectContaining({ monitorEnabled: true }),
    );
  });

it("has no per-interface monitor switch in the property grid", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));

    // Monitoring is switched per device, split into the
    // reachability and status switches.
    await user.click(within(view).getByText("fortigate", { selector: ".ouchi-m3-item-name" }));
    expect(within(view).getByLabelText("死活監視")).toHaveValue(
      "true",
    );
    expect(within(view).getByLabelText("ステータス監視")).toHaveValue(
      "true",
    );

    // Per-interface liveness monitoring was abolished
    // (2026-12-10): the interface rows carry no monitor switch.
    await user.click(within(view).getByText("lan（管理）"));
    expect(within(view).getByLabelText("IPアドレス")).toHaveValue(
      "192.168.0.1",
    );
    expect(
      within(view).queryByLabelText("死活監視"),
    ).not.toBeInTheDocument();
    expect(
      within(view).queryByLabelText("ステータス監視"),
    ).not.toBeInTheDocument();
  });

  it("preserves the stored interface monitor flag when saving a device", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EntityDialog
        data={portalData}
        editingId={portalData.devices[0].id}
        kind="device"
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "デバイスを編集" });
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    // The flag is inert data now (kept in the ledger, unread by
    // the monitoring judgement): a save round-trips it untouched.
    expect(onSave).toHaveBeenCalledWith(
      "device",
      expect.objectContaining({
        interfaces: expect.arrayContaining([
          expect.objectContaining({ monitorEnabled: true }),
        ]),
      }),
    );
  });

  it("edits the connect-menu settings on the device dialog's monitor tab", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EntityDialog
        data={portalData}
        editingId={portalData.devices[0].id}
        kind="device"
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "デバイスを編集" });
    await user.click(within(dialog).getByRole("tab", { name: "監視・管理" }));
    // Every attribute stays editable whatever the switches say;
    // the switches only govern the connect menu and monitoring.
    const webCheckbox = within(dialog).getByLabelText(
      "管理画面を接続メニューに出す",
    );
    expect(webCheckbox).not.toBeChecked();
    expect(
      within(dialog).getByLabelText("管理画面のポート"),
    ).not.toBeDisabled();
    expect(within(dialog).getByLabelText("SSHユーザー")).not.toBeDisabled();
    await user.click(webCheckbox);
    await user.selectOptions(
      within(dialog).getByLabelText("管理画面のスキーム"),
      "https",
    );
    await user.type(
      within(dialog).getByLabelText("管理画面のポート"),
      "8443",
    );
    // SFTP was removed (2026-12-27); no switch remains.
    expect(
      within(dialog).queryByLabelText("SFTPを接続メニューに出す"),
    ).toBeNull();
    const activeCheckbox =
      within(dialog).getByLabelText("死活監視を有効にする");
    const statusCheckbox =
      within(dialog).getByLabelText("ステータス監視を有効にする");
    expect(activeCheckbox).toBeChecked();
    expect(statusCheckbox).toBeChecked();
    await user.click(activeCheckbox);
    await user.click(statusCheckbox);
    await user.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledWith(
      "device",
      expect.objectContaining({
        device: expect.objectContaining({
          adminWebEnabled: true,
          adminWebScheme: "https",
          adminWebPort: 8443,
          sshEnabled: true,
          activeEnabled: false,
          statusEnabled: false,
          monitorEnabled: false,
        }),
      }),
    );
  });

  it("can unset the icon from the launcher tab", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EntityDialog
        data={portalData}
        editingId={portalData.services[0].id}
        kind="service"
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "サービスを編集" });
    await user.click(within(dialog).getByRole("tab", { name: "ランチャー" }));

    await user.clear(
      within(dialog).getByRole("textbox", { name: "アイコン" }),
    );
    await user.click(
      within(dialog).getByRole("button", { name: "保存" }),
    );
    expect(onSave).toHaveBeenCalledWith(
      "service",
      expect.objectContaining({
        id: portalData.services[0].id,
        iconKey: null,
      }),
    );
  });

  it("can enter an explicit image URL in the launcher tab", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(
      <EntityDialog
        data={portalData}
        editingId={portalData.services[1].id}
        kind="service"
        onClose={() => undefined}
        onSave={onSave}
      />,
    );
    const dialog = screen.getByRole("dialog", { name: "サービスを編集" });
    await user.click(within(dialog).getByRole("tab", { name: "ランチャー" }));

    await user.clear(
      within(dialog).getByRole("textbox", { name: "アイコン" }),
    );
    await user.type(
      within(dialog).getByRole("textbox", { name: "アイコン" }),
      "https://icons.example/service.svg",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "保存" }),
    );
    expect(onSave).toHaveBeenCalledWith(
      "service",
      expect.objectContaining({
        id: portalData.services[1].id,
        iconKey: "url:https://icons.example/service.svg",
      }),
    );
  });

  it("renders URL references, falling back on load errors", () => {
    const { container } = render(
      <ServiceIcon iconKey="url:https://icons.example/service.svg" />,
    );
    expect(container.querySelector("img")).toHaveAttribute(
      "src",
      "https://icons.example/service.svg",
    );
    fireEvent.error(container.querySelector("img")!);
    expect(
      container.querySelector(".ouchi-service-mark > svg"),
    ).toBeInTheDocument();
  });

  it("uses only bundled assets for remote references in read-only mode", () => {
    const remoteIconData: PortalDataV2 = {
      ...portalData,
      services: [
        service({
          iconKey:
            "url:https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/plex.svg",
        }),
      ],
    };
    const { container } = render(
      <OuchiPortal data={remoteIconData} readOnly showTitle={false} />,
    );

    expect(container.querySelector(".ouchi-remote-icon")).toBeNull();
    expect(
      container.querySelector(".ouchi-service-tile .ouchi-service-mark > svg"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "管理" }),
    ).not.toBeInTheDocument();
  });

it("shows category and connect-menu rows without meter controls", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ plugins: [] })),
    );
    render(<OuchiPortal data={portalData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(screen.getByRole("tab", { name: "デバイス" }));
    await user.click(screen.getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));

    expect(
      screen.queryByText(/メモリ|ディスク|使用率|SSHリソース収集/),
    ).not.toBeInTheDocument();
    const hostnameInput = screen.getByLabelText("ホスト名");
    const categorySelect = screen.getByLabelText("種別");
    expect(categorySelect).toHaveValue("physical");
    expect(
      hostnameInput.compareDocumentPosition(categorySelect) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // SSH接続 starts collapsed; its 有効 row carries the
    // distinguishing aria-label SSH接続有効.
    await user.click(
      screen.getByRole("button", { name: /SSH接続$/ }),
    );
    expect(screen.getByLabelText("SSHユーザー名")).toHaveValue("monitor");
    expect(screen.getByLabelText("SSH接続有効")).toHaveValue("true");
  });

it("loads every device property in the memo row and sends the complete map on save", async () => {
    const user = userEvent.setup();
    const propertyData: PortalDataV2 = {
      ...portalData,
      devices: portalData.devices.map((device) =>
        device.id === "2"
          ? {
              ...device,
              properties: {
                vault_path: "sops/devices/nanopi",
                note: "HDD SMART怪しい",
              },
            }
          : device,
      ),
    };
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={propertyData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));
    // The メモ category starts collapsed.
    await user.click(
      within(view).getByRole("button", { name: /メモ$/ }),
    );
    await user.click(
      within(view).getByRole("button", { name: /2 件/ }),
    );
    expect(within(view).getAllByLabelText("キー")[0]).toHaveValue(
      "vault_path",
    );
    expect(within(view).getAllByLabelText("値")[0]).toHaveValue(
      "sops/devices/nanopi",
    );
    await user.click(
      within(view).getByRole("button", { name: "＋ 項目を追加" }),
    );
    await user.type(within(view).getAllByLabelText("キー")[2], "maintenance_owner");
    await user.type(within(view).getAllByLabelText("値")[2], "kyle");
    await user.tab();

    await waitFor(() => {
      const updateCalls = fetchMock.mock.calls.filter(
        ([input, init]) =>
          String(input).endsWith("/api/devices/2") &&
          init?.method === "PUT",
      );
      const last = updateCalls[updateCalls.length - 1];
      expect(last).toBeDefined();
      expect(JSON.parse(String(last?.[1]?.body))).toMatchObject({
        properties: {
          vault_path: "sops/devices/nanopi",
          note: "HDD SMART怪しい",
          maintenance_owner: "kyle",
        },
      });
    });
  });

it("loads every service property in the memo row and sends the complete map on save", async () => {
    const user = userEvent.setup();
    const propertyData: PortalDataV2 = {
      ...portalData,
      services: portalData.services.map((item) =>
        item.id === "1"
          ? {
              ...item,
              properties: {
                sops_key: "services/gitea",
                ai_note: "共有Git",
              },
            }
          : item,
      ),
    };
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) =>
        String(input).endsWith("/api/plugins")
          ? jsonResponse({ plugins: [] })
          : jsonResponse({ ok: true }),
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={propertyData} />);

    await user.click(screen.getByRole("button", { name: "管理" }));
    const view = screen.getByRole("region", { name: "ouchiを管理" });
    await user.click(within(view).getByRole("tab", { name: "デバイス" }));
    await user.click(within(view).getByText("nanopi-r2s", { selector: ".ouchi-m3-item-name" }));
    await user.click(within(view).getByText("おうちGit"));
    // The メモ category starts collapsed.
    await user.click(
      within(view).getByRole("button", { name: /メモ$/ }),
    );
    await user.click(
      within(view).getByRole("button", { name: /2 件/ }),
    );
    expect(within(view).getAllByLabelText("キー")[0]).toHaveValue(
      "sops_key",
    );
    expect(within(view).getAllByLabelText("値")[1]).toHaveValue("共有Git");

    // Deleting an entry sends the map without it.
    await user.click(within(view).getAllByLabelText("削除")[0]);
    await waitFor(() => {
      const updateCalls = fetchMock.mock.calls.filter(
        ([input, init]) =>
          String(input).endsWith("/api/services/1") &&
          init?.method === "PUT",
      );
      const last = updateCalls[updateCalls.length - 1];
      expect(last).toBeDefined();
      expect(JSON.parse(String(last?.[1]?.body))).toMatchObject({
        properties: { ai_note: "共有Git" },
      });
    });
  });

it("sends a network create request and reloads the API snapshot", async () => {
    const user = userEvent.setup();
    let portalReadCount = 0;
    const fetchMock = vi.fn(
      (input: string | URL | Request, _init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/plugins")) {
          return jsonResponse({ plugins: [] });
        }
        if (url.endsWith("/api/networks")) {
          return jsonResponse(
            {
              id: 4,
              name: "新規ネットワーク",
              cidr: null,
              accent: "#6259d8",
              description: null,
            },
            201,
          );
        }
        portalReadCount += 1;
        const next = structuredClone(apiData);
        if (portalReadCount > 1) {
          next.networks.push({
            id: 4,
            projectId: 1,
            name: "新規ネットワーク",
            iconKey: null,
            cidr: null,
            accent: "#6259d8",
            description: null,
            properties: {},
            pluginProperties: {}, instructionProperties: {},
            dhcpRanges: [],
            sortOrder: 40,
          });
        }
        return jsonResponse(next);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal />);
    await screen.findByText("nanopi-r2s");

    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(
      screen.getByRole("button", { name: "新規ネットワーク" }),
    );

    await waitFor(() =>
      expect(screen.getAllByText("新規ネットワーク").length).toBeGreaterThan(0),
    );
    const postCall = fetchMock.mock.calls.find(
      ([input, init]) =>
        String(input).endsWith("/api/networks") &&
        init?.method === "POST",
    );
    expect(postCall).toBeDefined();
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      projectId: 1,
      name: "新規ネットワーク",
      accent: "#6259d8",
    });
    // The reloaded snapshot drives the right pane.
    expect(screen.getByLabelText("名前")).toHaveValue("新規ネットワーク");
    expect(screen.getByLabelText("アクセント色")).toHaveValue("#6259d8");
  });

it("blocks deleting a network with memberships before calling the API", async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(() => jsonResponse({ plugins: [] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal data={portalData} />);
    await user.click(screen.getByRole("button", { name: "管理" }));
    await user.click(
      screen.getByLabelText("おうちLANを削除"),
    );
    const blocked = screen.getByRole("alertdialog", {
      name: "削除できません",
    });
    expect(
      within(blocked).getByText("I/F 3 が紐づくため削除できません"),
    ).toBeVisible();
    expect(
      within(blocked).queryByRole("button", { name: "削除する" }),
    ).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/api/networks/"),
      expect.objectContaining({ method: "DELETE" }),
    );
  });

  it("does not refocus the first field on parent rerenders", () => {
    vi.useFakeTimers();
    const { rerender } = render(
      <EntityDialog
        data={portalData}
        editingId="2"
        kind="device"
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    vi.runOnlyPendingTimers();
    const ipField = screen.getByRole("textbox", { name: "IPアドレス 1" });
    ipField.focus();
    rerender(
      <EntityDialog
        data={portalData}
        editingId="2"
        kind="device"
        onClose={() => undefined}
        onSave={() => undefined}
      />,
    );
    expect(ipField).toHaveFocus();
    vi.useRealTimers();
  });

  it("starts with the project side menu collapsed by default", () => {
    window.localStorage.clear();
    const { container } = render(
      <OuchiPortal
        data={{
          ...portalData,
          projects: [
            {
              id: "1",
              name: "自宅",
              title: "自宅のおうち",
              color: "#b3543f",
              properties: {},
            },
          ],
        }}
      />,
    );
    expect(
      container.querySelector(".ouchi-project-sidebar.is-collapsed"),
    ).not.toBeNull();
    expect(screen.queryByText("自宅")).not.toBeInTheDocument();
  });

  it("switches the whole board when another project is picked in the side menu", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const twoProjects: PortalDataV2 = {
      ...portalData,
      projects: [
        {
          id: "1",
          name: "自宅",
          title: "自宅のおうち",
          color: "#b3543f",
          properties: {},
        },
        {
          id: "2",
          name: "実家",
          title: "実家のおうち",
          color: "#3f6fb5",
          properties: {},
        },
      ],
      networks: [
        {
          id: "1",
          projectId: "1",
          name: "自宅LAN",
          cidr: "192.168.0.0/24",
          accent: "blue",
          sortOrder: 10,
        },
        {
          id: "2",
          projectId: "2",
          name: "実家LAN",
          cidr: "192.168.1.0/24",
          accent: "green",
          sortOrder: 10,
        },
      ],
      devices: [
        {
          id: "1",
          projectId: "1",
          name: "home-box",
          category: "physical",
          meterEnabled: false,
        },
        {
          id: "2",
          projectId: "2",
          name: "jikka-box",
          category: "physical",
          meterEnabled: false,
        },
      ],
      interfaces: [
        {
          id: "10",
          projectId: "1",
          deviceId: "1",
          name: "eth0",
          networkId: "1",
          ip: "192.168.0.2",
        },
        {
          id: "11",
          projectId: "2",
          deviceId: "2",
          name: "eth0",
          networkId: "2",
          ip: "192.168.1.2",
        },
      ],
      relationNames: [],
      relations: [],
      services: [],
    };
    render(<OuchiPortal data={twoProjects} />);
    expect(screen.getByText("自宅LAN")).toBeVisible();
    expect(screen.queryByText("実家LAN")).not.toBeInTheDocument();

    // The side menu always starts collapsed; open it to pick a row.
    await user.click(
      screen.getByRole("button", { name: "サイドメニューを開く" }),
    );
    await user.click(screen.getByText("実家"));

    expect(screen.getByText("実家LAN")).toBeVisible();
    expect(screen.queryByText("自宅LAN")).not.toBeInTheDocument();
  });

  it("carries the picked project in the URL hash and restores it from there", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const twoProjects: PortalDataV2 = {
      ...portalData,
      projects: [
        {
          id: "1",
          name: "自宅",
          title: "自宅のおうち",
          color: "#b3543f",
          properties: {},
        },
        {
          id: "2",
          name: "実家",
          title: "実家のおうち",
          color: "#3f6fb5",
          properties: {},
        },
      ],
      networks: [
        {
          id: "1",
          projectId: "1",
          name: "自宅LAN",
          cidr: "192.168.0.0/24",
          accent: "blue",
          sortOrder: 10,
        },
        {
          id: "2",
          projectId: "2",
          name: "実家LAN",
          cidr: "192.168.1.0/24",
          accent: "green",
          sortOrder: 10,
        },
      ],
      devices: [],
      interfaces: [],
      relationNames: [],
      relations: [],
      services: [],
    };
    const first = render(<OuchiPortal data={twoProjects} />);
    await user.click(
      screen.getByRole("button", { name: "サイドメニューを開く" }),
    );
    await user.click(screen.getByText("実家"));
    expect(window.location.hash).toBe("#/board?project=2");
    first.unmount();

    // A bookmarked URL names its project: a fresh mount with the
    // hash set starts on that project, not the remembered one.
    window.localStorage.clear();
    window.history.pushState(null, "", "/#/board?project=2");
    render(<OuchiPortal data={twoProjects} />);
    expect(screen.getByText("実家LAN")).toBeVisible();
    expect(screen.queryByText("自宅LAN")).not.toBeInTheDocument();
  });

  it("deletes a project from the side menu after a confirmation", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const remaining = structuredClone(apiData);
    const twoProjects = structuredClone(apiData);
    twoProjects.projects.push({
      id: 2,
      name: "実家",
      title: "実家のおうち",
      color: "#3f6fb5",
      properties: {},
      pluginProperties: {}, instructionProperties: {},
    });
    let deleted = false;
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith("/api/projects/2") && init?.method === "DELETE") {
          deleted = true;
          return jsonResponse({ ok: true });
        }
        return jsonResponse(deleted ? remaining : twoProjects);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal />);

    // The side menu always starts collapsed; open it to reach the row.
    await user.click(
      await screen.findByRole("button", { name: "サイドメニューを開く" }),
    );
    expect(await screen.findByText("実家")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "実家のメニュー" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "削除" }));
    expect(
      screen.getByText(/中のネットワーク・デバイス・サービス・関係もすべて削除されます/),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "削除する" }));

    await waitFor(() => {
      expect(deleted).toBe(true);
      expect(screen.queryByText("実家")).not.toBeInTheDocument();
    });
  });

  it("shows a blank pane inviting a new project when no projects exist", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    render(
      <OuchiPortal
        data={{
          ...portalData,
          projects: [],
          networks: [],
          devices: [],
          interfaces: [],
          relationNames: [],
          relations: [],
          services: [],
        }}
      />,
    );
    expect(
      screen.getByText("プロジェクトを追加してください"),
    ).toBeVisible();
    // The side menu always starts collapsed; open it for the labeled
    // add button.
    await user.click(
      screen.getByRole("button", { name: "サイドメニューを開く" }),
    );
    expect(
      screen.getByRole("button", { name: "＋ プロジェクトを追加" }),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "管理" }),
    ).not.toBeInTheDocument();
  });

  it("shows the getting-started tutorial while the project is empty", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const emptyProject: PortalDataV2 = {
      ...portalData,
      projects: [
        {
          id: "1",
          name: "プロジェクト2",
          title: "うちのラボ",
          color: "#79c059",
          properties: {},
        },
      ],
      networks: [],
      devices: [],
      interfaces: [],
      services: [],
      relationNames: [],
      relations: [],
    };
    render(<OuchiPortal data={emptyProject} />);

    expect(screen.getByText("さぁ、はじめよう！")).toBeVisible();
    expect(screen.getByText("自動で描く")).toBeVisible();
    expect(
      screen.getByText(
        "ouchi.localが動いているサーバーのネットワーク・デバイス・サービスを自動で登録します。",
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("button", { name: "初期セットアップ" }),
    ).toBeVisible();
    expect(screen.getByText("自分で描く")).toBeVisible();
    expect(screen.getByText("ネットワークを作る")).toBeVisible();
    expect(
      screen.getByText(
        "デバイスに管理インターフェースを設定する",
      ),
    ).toBeVisible();
    expect(screen.getByText("AIに描いてもらう")).toBeVisible();
    // The MCP settings are always visible, no toggle.
    expect(screen.getByText("http://localhost:3333/mcp")).toBeVisible();
    expect(screen.getByText(/"mcpServers"/)).toBeVisible();

    // The add button opens the management screen (networks tab).
    await user.click(
      screen.getByRole("button", { name: "ネットワークを追加" }),
    );
    expect(
      await screen.findByRole("tab", { name: /ネットワーク/ }),
    ).toHaveAttribute("aria-selected", "true");
  });

  it("reloads the ledger after initial setup until the generated network appears", async () => {
    window.localStorage.clear();
    const user = userEvent.setup();
    const empty = structuredClone(apiData);
    empty.networks = [];
    empty.devices = [];
    empty.services = [];
    empty.relationNames = [];
    empty.relations = [];
    let generated = false;
    const fetchMock = vi.fn(
      (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (
          url.endsWith("/api/projects/1/initial-setup") &&
          init?.method === "POST"
        ) {
          generated = true;
          return jsonResponse({ requestId: "test" });
        }
        if (url.endsWith("/api/portal")) {
          return jsonResponse(generated ? apiData : empty);
        }
        if (url.endsWith("/api/plugins")) {
          return jsonResponse({ plugins: [] });
        }
        if (url.includes("/api/reports")) {
          return jsonResponse({ reports: [], unreadCount: 0 });
        }
        return jsonResponse(apiData);
      },
    );
    vi.stubGlobal("fetch", fetchMock);
    render(<OuchiPortal />);

    await user.click(
      await screen.findByRole("button", { name: "初期セットアップ" }),
    );
    // The generated network replaces the tutorial without a
    // manual reload.
    expect(
      await screen.findByText("おうちLAN", undefined, {
        timeout: 3000,
      }),
    ).toBeVisible();
    expect(
      screen.queryByText("さぁ、はじめよう！"),
    ).not.toBeInTheDocument();
  });

  it("has no detectable structural accessibility violations", async () => {
    const { container } = render(<OuchiPortal data={portalData} />);
    const result = await axe.run(container, {
      rules: { "color-contrast": { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});
