import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiscoveryView } from "../src/portal/apiClient";
import { ExploreView } from "../src/portal/ExploreView";
import type { PortalDataV2 } from "../src/portal/types";

const data: PortalDataV2 = {
  version: 2,
  networks: [
    {
      id: "1",
      projectId: "1",
      name: "おうちLAN",
      cidr: "192.168.0.0/24",
      accent: "#5b9bd6",
    },
  ],
  devices: [
    {
      id: "10",
      projectId: "1",
      name: "omv2",
      category: "physical",
      managementInterfaceId: "100",
    },
    {
      id: "11",
      projectId: "1",
      name: "sandbox",
      category: "vm",
      managementInterfaceId: "101",
    },
    { id: "12", projectId: "1", name: "dup-a", category: "physical" },
    { id: "13", projectId: "1", name: "dup-b", category: "physical" },
  ],
  interfaces: [
    {
      id: "100",
      projectId: "1",
      deviceId: "10",
      name: "eth0",
      networkId: "1",
      ip: "192.168.0.222",
    },
    {
      id: "101",
      projectId: "1",
      deviceId: "11",
      name: "eth0",
      networkId: "1",
      ip: "192.168.0.32",
    },
    {
      id: "102",
      projectId: "1",
      deviceId: "12",
      name: "eth0",
      networkId: "1",
      ip: "192.168.0.90",
    },
    {
      id: "103",
      projectId: "1",
      deviceId: "13",
      name: "eth0",
      networkId: "1",
      ip: "192.168.0.90",
    },
  ],
  relationNames: [],
  relations: [],
  services: [
    {
      id: "200",
      projectId: "1",
      deviceId: "11",
      interfaceId: null,
      petname: "ouchi",
      scheme: "http",
      port: 3001,
      protocol: "tcp",
      iconKey: null,
      topPath: "/",
      monitorPath: "/",
    },
  ],
};

const now = new Date().toISOString();
const discovery: DiscoveryView = {
  projectId: 1,
  updatedAt: now,
  stale: false,
  sources: [
    {
      pluginId: 2,
      pluginName: "snake.local",
      updatedAt: now,
      ttlSeconds: 300,
      stale: false,
      count: 9,
    },
    {
      pluginId: 3,
      pluginName: "old.local",
      updatedAt: now,
      ttlSeconds: 60,
      stale: true,
      count: 2,
    },
  ],
  networks: [
    // sandbox is bound to おうちLAN (192.168.0.0/24): resolved.
    { cidr: "192.168.0.0/24", route: [11], pluginId: 2 },
    // omv2 is not bound to a 192.168.50.0/24 network.
    { cidr: "192.168.50.0/24", route: [11, 10], pluginId: 2 },
    // Direct observation without a device ID never resolves.
    { cidr: "10.0.0.0/8", route: [], pluginId: 2 },
  ],
  interfaces: [
    { ip: "192.168.0.5", mac: "b8:27:eb:12:34:56", route: [], pluginId: 2 },
    { ip: "192.168.0.222", route: [], pluginId: 2 },
  ],
  services: [
    {
      ip: "192.168.50.7",
      port: 80,
      protocol: "tcp",
      scheme: "http",
      route: [11, 10],
      pluginId: 2,
    },
    {
      ip: "192.168.0.32",
      port: 3001,
      protocol: "tcp",
      scheme: "http",
      route: [11],
      pluginId: 2,
    },
    {
      ip: "192.168.0.32",
      port: 8090,
      protocol: "tcp",
      scheme: "http",
      route: [11],
      pluginId: 2,
    },
    {
      ip: "192.168.0.90",
      port: 22,
      protocol: "tcp",
      route: [],
      pluginId: 2,
    },
  ],
};

function renderExplore(
  onRegistered = vi.fn(async () => {}),
  jumps: {
    onOpenNetwork?: (id: string) => void;
    onOpenInterface?: (id: string) => void;
    onOpenService?: (id: string) => void;
  } = {},
) {
  render(
    <ExploreView
      data={data}
      discovery={discovery}
      onOpenInterface={jumps.onOpenInterface}
      onOpenNetwork={jumps.onOpenNetwork}
      onOpenService={jumps.onOpenService}
      onRegistered={onRegistered}
      projectId={1}
    />,
  );
  return onRegistered;
}

/** Open the register popup from the card's hamburger menu. */
function openRegister(keyText: string) {
  const card = [...document.querySelectorAll(".ouchi-explore-card")].find(
    (item) =>
      item.querySelector(".ouchi-explore-card-key")?.textContent?.includes(keyText),
  )!;
  fireEvent.click(card.querySelector(".ouchi-connect-trigger")!);
  fireEvent.click(screen.getByRole("menuitem", { name: "台帳に登録" }));
}

describe("ExploreView", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows cards, reporter, no filter bar or add buttons", () => {
    const onOpenInterface = vi.fn();
    renderExplore(vi.fn(async () => {}), { onOpenInterface });
    expect(screen.getByRole("heading", { name: "探索" })).toBeTruthy();
    // No unregistered total in the header (2026-12-27).
    expect(screen.queryByText(/未登録 \d+件/)).toBeNull();
    expect(screen.getByRole("tab", { name: /ネットワーク/ })).toBeTruthy();
    // Tab counts stay even though the left-nav badge is gone.
    const tabBadges = document.querySelectorAll(".ouchi-explore-tab-badge");
    expect(tabBadges).toHaveLength(3);
    expect([...tabBadges].every((badge) => /^\d+$/.test(badge.textContent ?? ""))).toBe(true);
    // Card layout; no header row, no reporter filter bar, no
    // add button, no jump counts.
    expect(document.querySelector(".ouchi-explore-header-row")).toBeNull();
    expect(document.querySelectorAll(".ouchi-explore-card").length).toBe(1);
    expect(screen.queryByText(/最終報告/)).toBeNull();
    expect(screen.queryByText(/期限切れ/)).toBeNull();
    expect(screen.queryByRole("button", { name: "追加" })).toBeNull();
    expect(screen.queryByText(/踏み台/)).toBeNull();
    expect(screen.queryByText(/観測経路/)).toBeNull();
    // Cards carry the reporter name with freshness; no detail
    // pane, and nothing is selected until a card is clicked.
    expect(document.querySelector(".ouchi-explore-detail")).toBeNull();
    expect(document.querySelector(".ouchi-explore-card.is-selected")).toBeNull();
    expect(screen.getAllByText(/snake\.local（たった今）/).length).toBeGreaterThan(0);
    // Registered cards are hidden. The unregistered card
    // carries mdi:help-circle-outline at 24px with 未登録
    // under it.
    expect(screen.queryByText("192.168.0.222")).toBeNull();
    expect(document.querySelectorAll(".ouchi-explore-state").length).toBe(1);
    expect(
      document.querySelector(".ouchi-explore-state svg")?.getAttribute("width"),
    ).toBe("24");
    expect(screen.getByText("未登録")).toBeTruthy();
    expect(screen.queryByText("登録済み")).toBeNull();
    expect(document.querySelectorAll(".ouchi-connect-trigger").length).toBe(1);
    fireEvent.click(document.querySelector(".ouchi-connect-trigger")!);
    expect(screen.getByRole("menuitem", { name: "台帳に登録" })).toBeTruthy();
    // No open probed ports for this address: no connect
    // entries and no 保守 heading (2026-12-31).
    expect(document.querySelector(".ouchi-connect-menu-heading")).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "SSHで接続" })).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });

    expect(onOpenInterface).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: /ネットワーク/ }));
    // The registered bound CIDR is hidden; the jump-observed
    // and direct ones stay unregistered. The observing device
    // name only, no jump count.
    expect(screen.queryByText("192.168.0.0/24")).toBeNull();
    expect(screen.queryByText(/おうちLAN/)).toBeNull();
    expect(document.querySelectorAll(".ouchi-explore-card").length).toBe(2);
    expect(screen.getAllByText("omv2").length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("tab", { name: /サービス/ }));
    // Unregistered resolved service shows the device name in
    // the card without a link; the registered service card
    // is hidden.
    expect(screen.getAllByText("sandbox").length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /sandbox \/ ouchi/ })).toBeNull();
    expect(screen.queryByText("192.168.0.32:3001/tcp")).toBeNull();
    expect(document.querySelectorAll(".ouchi-explore-card").length).toBe(3);
    expect(screen.getAllByText("HTTP").length).toBeGreaterThan(0);
  });

  it("card carries MAC, vendor, observer name only and reporter freshness", async () => {
    renderExplore();
    expect(document.querySelector(".ouchi-explore-detail")).toBeNull();
    const macCard = [...document.querySelectorAll(".ouchi-explore-card")].find(
      (item) => item.textContent?.includes("192.168.0.5"),
    )!;
    expect(macCard.textContent).toContain("MACアドレス");
    expect(macCard.textContent).toContain("b8:27:eb:12:34:56");
    await waitFor(() =>
      expect(macCard.textContent).toContain("Raspberry Pi"),
    );
    expect(macCard.textContent).toContain("ベンダー");
    // Direct observation: no observing device row.
    expect(macCard.textContent).not.toContain("観測デバイス");
    expect(macCard.textContent).toContain("報告者");
    expect(macCard.textContent).toContain("snake.local（たった今）");

    // The jump-observed service shows only the observing
    // device name (route end), never its management IP.
    fireEvent.click(screen.getByRole("tab", { name: /サービス/ }));
    const serviceCard = [...document.querySelectorAll(".ouchi-explore-card")].find(
      (item) => item.textContent?.includes("192.168.50.7:80/tcp"),
    )!;
    expect(serviceCard.textContent).toContain("観測デバイス");
    expect(serviceCard.textContent).toContain("omv2");
    expect(serviceCard.textContent).not.toContain("192.168.0.222");
    expect(serviceCard.textContent).not.toContain("sandbox 192.168.0.32");
  });

  it("labels random and unknown MAC vendors on cards", async () => {
    const labelled: DiscoveryView = {
      ...discovery,
      interfaces: [
        { ip: "192.168.0.87", mac: "02:11:22:33:44:55", route: [], pluginId: 2 },
        { ip: "192.168.0.88", mac: "04:11:22:33:44:55", route: [], pluginId: 2 },
      ],
      services: [],
    };
    render(
      <ExploreView
        data={data}
        discovery={labelled}
        onRegistered={vi.fn(async () => {})}
        projectId={1}
      />,
    );
    const cardFor = (ip: string) =>
      [...document.querySelectorAll(".ouchi-explore-card")].find((item) =>
        item.textContent?.includes(ip),
      )!;
    await waitFor(() =>
      expect(cardFor("192.168.0.87").textContent).toContain("ランダムMAC"),
    );
    expect(cardFor("192.168.0.87").textContent).toContain("ベンダー");
    expect(cardFor("192.168.0.88").textContent).toContain("ベンダー不明");
  });

  it("open probed ports show as chips and connect entries only", () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    const probed: DiscoveryView = {
      ...discovery,
      interfaces: [
        { ip: "192.168.0.87", mac: "b8:27:eb:12:34:56", route: [], pluginId: 2 },
        { ip: "192.168.0.140", route: [], pluginId: 2 },
      ],
      services: [
        { ip: "192.168.0.87", port: 22, protocol: "tcp", route: [], pluginId: 2 },
        { ip: "192.168.0.87", port: 80, protocol: "tcp", route: [], pluginId: 2 },
        // Another reporter's fragment does not attach.
        { ip: "192.168.0.140", port: 443, protocol: "tcp", route: [], pluginId: 3 },
      ],
    };
    render(
      <ExploreView
        data={data}
        discovery={probed}
        onRegistered={vi.fn(async () => {})}
        projectId={1}
      />,
    );
    const card = [...document.querySelectorAll(".ouchi-explore-card")].find(
      (item) => item.textContent?.includes("192.168.0.87"),
    )!;
    expect(
      [...card.querySelectorAll(".ouchi-explore-port-chip")].map(
        (chip) => chip.textContent,
      ),
    ).toEqual(["SSH", "HTTP"]);
    const quiet = [...document.querySelectorAll(".ouchi-explore-card")].find(
      (item) => item.textContent?.includes("192.168.0.140"),
    )!;
    expect(quiet.querySelectorAll(".ouchi-explore-port-chip")).toHaveLength(0);
    fireEvent.click(card.querySelector(".ouchi-connect-trigger")!);
    expect(
      document.querySelector(".ouchi-connect-menu-heading")?.textContent,
    ).toBe("保守");
    expect(screen.getByRole("menuitem", { name: "SSHで接続" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "HTTPSで開く" })).toBeNull();
    fireEvent.click(screen.getByRole("menuitem", { name: "HTTPで開く" }));
    expect(open).toHaveBeenCalledWith(
      "http://192.168.0.87/",
      "_blank",
      "noopener",
    );
  });

  it("card click selects, and focusIp selects that interface card", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    renderExplore();
    const card = [...document.querySelectorAll(".ouchi-explore-card")].find(
      (item) =>
        item
          .querySelector(".ouchi-explore-card-key")
          ?.textContent?.includes("192.168.0.5"),
    )!;
    fireEvent.click(card);
    expect(card.className).toContain("is-selected");
    expect(card.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(card);
    expect(card.className).not.toContain("is-selected");
  });

  it("focusIp arrival selects and scrolls to the interface card", () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(
      <ExploreView
        data={data}
        discovery={discovery}
        focusIp="192.168.0.5"
        onRegistered={vi.fn(async () => {})}
        projectId={1}
      />,
    );
    const selected = document.querySelector(
      ".ouchi-explore-card.is-selected",
    );
    expect(
      selected?.querySelector(".ouchi-explore-card-key")?.textContent,
    ).toContain("192.168.0.5");
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "center" });
  });

  it("network popup registers name, CIDR and color", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ id: 60 }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const onRegistered = renderExplore();
    fireEvent.click(screen.getByRole("tab", { name: /ネットワーク/ }));
    openRegister("192.168.50.0/24");
    expect(screen.getByLabelText("CIDR")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("ネットワーク名"), {
      target: { value: "カメラLAN" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "ネットワークとして登録" }),
    );
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/networks");
    expect(calls[0].body).toMatchObject({
      name: "カメラLAN",
      cidr: "192.168.50.0/24",
    });
  });

  it("interface popup offers new device and existing device", () => {
    renderExplore();
    fireEvent.click(screen.getByRole("tab", { name: /インターフェース/ }));
    openRegister("192.168.0.5");
    expect(screen.getByText("新規デバイスとして登録")).toBeTruthy();
    expect(
      screen.getByText("既存デバイスのインターフェースとして追加"),
    ).toBeTruthy();
    fireEvent.click(
      screen.getByLabelText(/既存デバイスのインターフェースとして追加/),
    );
    expect(screen.getByLabelText("既存デバイス")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "インターフェースとして追加" }),
    ).toBeTruthy();
  });

  it("service popup: no candidate creates device + interface + service", async () => {
    const calls: Array<{
      url: string;
      method?: string;
      body: Record<string, unknown>;
    }> = [];
    let nextId = 50;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          method: init?.method,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ id: nextId++ }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const onRegistered = renderExplore();
    fireEvent.click(screen.getByRole("tab", { name: /サービス/ }));
    openRegister("192.168.50.7:80/tcp");
    fireEvent.change(screen.getByLabelText("サービス名"), {
      target: { value: "カメラ" },
    });
    fireEvent.change(screen.getByLabelText("新規デバイス名"), {
      target: { value: "camera1" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "デバイスとサービスを登録" }),
    );
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(calls.map((call) => call.url)).toEqual([
      "/api/devices",
      "/api/interfaces",
      "/api/devices/50",
      "/api/services",
    ]);
    expect(calls[1].body).toMatchObject({ ip: "192.168.50.7" });
    // The new device's interface becomes its management interface.
    expect(calls[2].method).toBe("PUT");
    expect(calls[2].body).toMatchObject({ managementInterfaceId: 51 });
    expect(calls[3].body).toMatchObject({
      petname: "カメラ",
      port: 80,
      protocol: "tcp",
      scheme: "http",
    });
  });

  it("interface popup: new device gets the interface as management interface", async () => {
    const calls: Array<{
      url: string;
      method?: string;
      body: Record<string, unknown>;
    }> = [];
    let nextId = 50;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          method: init?.method,
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ id: nextId++ }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const onRegistered = renderExplore();
    openRegister("192.168.0.5");
    fireEvent.change(screen.getByLabelText("デバイス名"), {
      target: { value: "newhost" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "デバイスとして登録" }),
    );
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    expect(calls.map((call) => call.url)).toEqual([
      "/api/devices",
      "/api/interfaces",
      "/api/devices/50",
    ]);
    expect(calls[2].method).toBe("PUT");
    expect(calls[2].body).toMatchObject({ managementInterfaceId: 51 });
  });

  it("interface popup: existing device keeps its management interface", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body)),
        });
        return new Response(JSON.stringify({ id: 60 }), {
          status: 201,
          headers: { "content-type": "application/json" },
        });
      }),
    );
    const onRegistered = renderExplore();
    openRegister("192.168.0.5");
    fireEvent.click(
      screen.getByLabelText(/既存デバイスのインターフェースとして追加/),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "インターフェースとして追加" }),
    );
    await waitFor(() => expect(onRegistered).toHaveBeenCalled());
    // Only the interface is created; no device update at all.
    expect(calls.map((call) => call.url)).toEqual(["/api/interfaces"]);
  });

  it("service popup: multiple candidates are picked from, resolved is fixed", () => {
    renderExplore();
    fireEvent.click(screen.getByRole("tab", { name: /サービス/ }));
    openRegister("192.168.0.90:22/tcp");
    expect(screen.getByText("dup-a")).toBeTruthy();
    expect(screen.getByText("dup-b")).toBeTruthy();
    expect(screen.getByText("新規デバイスを作成")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));

    // Resolved (sandbox) service: device fixed, no picker.
    openRegister("192.168.0.32:8090/tcp");
    expect(screen.getByText("名寄せ済み")).toBeTruthy();
    expect(screen.queryByText("新規デバイスを作成")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));

    // Registered sandbox service card is hidden; the three
    // unregistered service cards each have a hamburger.
    expect(document.querySelectorAll(".ouchi-explore-card").length).toBe(3);
    expect(screen.queryByText("192.168.0.32:3001/tcp")).toBeNull();
    expect(document.querySelectorAll(".ouchi-connect-trigger").length).toBe(3);
  });
});
