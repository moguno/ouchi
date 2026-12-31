import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  configurePluginActions,
  PluginActionMenuButton,
} from "../src/portal/PluginActionMenu";
import {
  DeviceConnectButton,
  MapMenuButton,
  NetworkMenuButton,
} from "../src/portal/SshConnectMenu";

// Hamburger menu grouping (2026-12-19): デバイスを編集／サービスを編集 at the top with no
// heading, maintenance items under 保守 (device) and plugin
// actions under プラグイン (service).
describe("hamburger menu headings", () => {
  it("device menu: デバイスを編集 first, then 保守 heading over SSHで接続/管理画面を開く", () => {
    render(
      <DeviceConnectButton
        deviceName="門番"
        onEdit={() => undefined}
        targets={{
          sshUrl: "ssh://root@192.168.0.19:22",
          webUrl: "http://192.168.0.19/",
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels).toEqual(["デバイスを編集", "保守", "SSHで接続", "管理画面を開く"]);
    // Jump items (another screen) carry the mark; SSH (terminal
    // dialog here) does not (2026-12-27).
    expect(
      screen.getByRole("menuitem", { name: "デバイスを編集" }).querySelector("svg"),
    ).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: "管理画面を開く" }).querySelector("svg"),
    ).toBeTruthy();
    expect(
      screen.getByRole("menuitem", { name: "SSHで接続" }).querySelector("svg"),
    ).toBeNull();
  });

  it("network menu: ネットワークを編集 carries the jump icon", () => {
    render(<NetworkMenuButton networkName="おうちLAN" onEdit={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "おうちLANのメニュー" }));
    expect(
      screen
        .getByRole("menuitem", { name: "ネットワークを編集" })
        .querySelector("svg"),
    ).toBeTruthy();
  });

  it("map device menu: ステータスを見る under デバイスを編集, with the jump icon", () => {
    const onViewStatus = vi.fn();
    render(
      <DeviceConnectButton
        deviceName="門番"
        onEdit={() => undefined}
        onEditAnnouncement={() => undefined}
        onViewStatus={onViewStatus}
        targets={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels).toEqual([
      "デバイスを編集",
      "ステータスを見る",
      "アナウンスを設定",
    ]);
    const item = screen.getByRole("menuitem", {
      name: "ステータスを見る",
    });
    expect(item.querySelector("svg")).toBeTruthy();
    fireEvent.click(item);
    expect(onViewStatus).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("device menu without maintenance targets: edit/announcement only, no 保守 heading", () => {
    render(
      <DeviceConnectButton
        deviceName="門番"
        onEdit={() => undefined}
        onEditAnnouncement={() => undefined}
        targets={null}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "門番のメニュー" }));
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels).toEqual(["デバイスを編集", "アナウンスを設定"]);
  });

  it("device menu with nothing to show renders no button", () => {
    render(<DeviceConnectButton deviceName="門番" targets={null} />);
    expect(
      screen.queryByRole("button", { name: "門番のメニュー" }),
    ).toBeNull();
  });

  it("service menu: サービスを編集 first, then プラグイン heading over the actions", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          plugins: [
            {
              id: 1,
              port: 8091,
              name: "pochi.local",
              displayName: null,
              description: null,
              icon: null,
              settingsPort: null,
              settingsPath: null,
              actions: [
                {
                  id: "act",
                  label: "アクション名",
                  presentation: "menu",
                  targets: ["service"],
                },
              ],
              propertySchema: {},
              createdAt: 0,
              lastOkAt: null,
              lastAttemptAt: null,
            },
          ],
        }),
      })),
    );
    configurePluginActions({ enabled: true, projectId: 1 });
    render(
      <PluginActionMenuButton
        label="サービスのメニュー"
        onEdit={() => undefined}
        target={{ type: "service", serviceId: 1 }}
        triggerVariant="hamburger"
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "サービスのメニュー" }),
    );
    expect(await screen.findByText("プラグイン")).toBeTruthy();
    const menu = screen.getByRole("menu");
    const labels = [...menu.children].map((node) =>
      node.textContent?.trim(),
    );
    expect(labels[0]).toBe("サービスを編集");
    expect(
      screen.getByRole("menuitem", { name: "サービスを編集" }).querySelector("svg"),
    ).toBeTruthy();
    expect(labels[1]).toBe("プラグイン");
    expect(labels[2]).toContain("pochi.local");
    expect(labels[2]).toContain("アクション名");
    vi.unstubAllGlobals();
  });

  it("map menu: 関係を追加 is a plain item, trigger shows the on state", () => {
    const onAddRelation = vi.fn();
    const { rerender } = render(
      <MapMenuButton
        onAddRelation={onAddRelation}
        relationBuildActive={false}
      />,
    );
    const trigger = screen.getByRole("button", { name: "地図のメニュー" });
    expect(trigger.className).not.toContain("is-active");
    fireEvent.click(trigger);
    const item = screen.getByRole("menuitem", { name: "関係を追加" });
    expect(item.getAttribute("aria-pressed")).toBeNull();
    // Opens a window on the same screen: no jump mark.
    expect(item.querySelector("svg")).toBeNull();
    fireEvent.click(item);
    expect(onAddRelation).toHaveBeenCalledTimes(1);
    // Picking the plain item closes the menu.
    expect(screen.queryByRole("menu")).toBeNull();
    rerender(
      <MapMenuButton onAddRelation={onAddRelation} relationBuildActive />,
    );
    expect(trigger.className).toContain("is-active");
  });
});
