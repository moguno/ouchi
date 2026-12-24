import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TipsPopup } from "../src/portal/TipsPopup";
import type { TipViewData } from "../src/portal/apiClient";

const tip: TipViewData = {
  deviceId: 7,
  id: "ssh-key",
  summary: "SSH鍵を登録すると詳細情報を取得できます。",
  detail: [{ type: "text", text: "公開鍵:\n\n```\nssh-ed25519 AAAA\n```" }],
  pluginId: 2,
  pluginName: "pochi.local",
};

const tip2: TipViewData = {
  deviceId: 7,
  id: "other",
  summary: "別のプラグインのヒントです。",
  pluginId: 3,
  pluginName: "other.local",
};
const tip3: TipViewData = {
  deviceId: 7,
  id: "third",
  summary: "三つ目のヒントです。",
  pluginId: 4,
  pluginName: "third.local",
};

describe("TipsPopup", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("複数Tipsは3秒循環し位置バッジが出る。詳細展開中は固定", () => {
    vi.useFakeTimers();
    render(
      <TipsPopup
        deviceId={7}
        deviceName="omv"
        localTip={null}
        plugins={[]}
        projectId={1}
        tips={[tip, tip2, tip3]}
      />,
    );
    expect(screen.getByText("1/3")).toBeTruthy();
    expect(screen.getByText(/SSH鍵を登録すると/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("2/3")).toBeTruthy();
    expect(screen.getByText(/別のプラグイン/)).toBeTruthy();
    act(() => vi.advanceTimersByTime(6000));
    expect(screen.getByText("1/3")).toBeTruthy();
    fireEvent.click(screen.getByText("詳細"));
    act(() => vi.advanceTimersByTime(9000));
    expect(screen.getByText(/SSH鍵を登録すると/)).toBeTruthy();
    fireEvent.click(screen.getByText("たたむ"));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText(/別のプラグイン/)).toBeTruthy();
  });

  it("✕は表示中のTipsだけ閉じ、全部閉じたら再選択で再表示", () => {
    const props = {
      deviceName: "omv",
      localTip: null,
      plugins: [],
      projectId: 1,
      tips: [tip, tip2],
    };
    const { rerender } = render(<TipsPopup deviceId={7} {...props} />);
    fireEvent.click(screen.getByLabelText("ヒントを閉じる"));
    expect(screen.queryByText(/SSH鍵を登録すると/)).toBeNull();
    expect(screen.getByText(/別のプラグイン/)).toBeTruthy();
    expect(screen.queryByText(/\/2/)).toBeNull();
    fireEvent.click(screen.getByLabelText("ヒントを閉じる"));
    expect(screen.queryByText(/別のプラグイン/)).toBeNull();
    rerender(<TipsPopup deviceId={8} {...props} />);
    rerender(<TipsPopup deviceId={7} {...props} />);
    expect(screen.getByText(/SSH鍵を登録すると/)).toBeTruthy();
  });

  it("概要を表示し、詳細でPREを展開、✕で閉じる", () => {
    render(
      <TipsPopup
        deviceId={7}
        deviceName="omv"
        localTip={null}
        plugins={[]}
        projectId={1}
        tips={[tip]}
      />,
    );
    expect(screen.getByText(/SSH鍵を登録すると/)).toBeTruthy();
    expect(screen.queryByText(/ssh-ed25519/)).toBeNull();
    fireEvent.click(screen.getByText("詳細"));
    expect(screen.getByText(/ssh-ed25519 AAAA/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("ヒントを閉じる"));
    expect(screen.queryByText(/SSH鍵を登録すると/)).toBeNull();
  });

  it("Tipがなければ何も出さない。監視OFF文面は台帳導出で出る", () => {
    const { rerender, container } = render(
      <TipsPopup
        deviceId={7}
        deviceName="omv"
        localTip={null}
        plugins={[]}
        projectId={1}
        tips={[]}
      />,
    );
    expect(container.firstChild).toBeNull();
    rerender(
      <TipsPopup
        deviceId={7}
        deviceName="omv"
        localTip={{ summary: "監視を有効にすると詳細情報を取得できます。" }}
        plugins={[]}
        projectId={1}
        tips={[]}
      />,
    );
    expect(screen.getByText(/監視を有効にすると/)).toBeTruthy();
  });

  it("監視OFFの台帳導出Tipも詳細を展開できる", () => {
    render(
      <TipsPopup
        deviceId={7}
        deviceName="OpenWrt"
        localTip={{
          summary:
            "監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
          detail: [
            {
              type: "text",
              text: "1. 監視を有効にする\n\n```sh\nsudo useradd -m ouchi\n```",
            },
          ],
        }}
        plugins={[]}
        projectId={1}
        tips={[]}
      />,
    );
    // 公開鍵は詳細のPREにあるので取得ボタンは出ない
    expect(screen.queryByText("SSH鍵を取得")).toBeNull();
    expect(screen.queryByText(/sudo useradd/)).toBeNull();
    fireEvent.click(screen.getByText("詳細"));
    expect(screen.getByText(/sudo useradd/)).toBeTruthy();
    fireEvent.click(screen.getByText("たたむ"));
    expect(screen.queryByText(/sudo useradd/)).toBeNull();
  });

  it("デバイス設定ジャンプボタンは概要になく、詳細の説明文の中に出て管理画面へ跳ぶ", () => {
    const onOpenDevice = vi.fn();
    const linkTip: TipViewData = {
      ...tip,
      id: "monitoring-off",
      summary:
        "監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
      detail: [
        {
          type: "text",
          text: "1. 監視を有効にする\n\n管理画面のデバイスタブでこのデバイスを開き、「監視を有効にする」をオンにしてください。",
        },
        { type: "text", text: "2. SSH鍵を登録する" },
      ],
      actions: [
        { link: { kind: "device", deviceId: 7 }, label: "デバイス設定を開く" },
      ],
    };
    const { rerender } = render(
      <TipsPopup
        deviceId={7}
        deviceName="OpenWrt"
        localTip={null}
        onOpenDevice={onOpenDevice}
        plugins={[]}
        projectId={1}
        tips={[linkTip]}
      />,
    );
    // 概要には出ない。取得ボタンもない（公開鍵は詳細のPRE）
    expect(screen.queryByText("デバイス設定を開く")).toBeNull();
    expect(screen.queryByText("SSH鍵を取得")).toBeNull();
    // 詳細を開くと説明文（手順1）の直下、手順2の前に出る
    fireEvent.click(screen.getByText("詳細"));
    const jump = screen.getByText("デバイス設定を開く");
    const step2 = screen.getByText(/2\. SSH鍵を登録する/);
    expect(
      jump.compareDocumentPosition(step2) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(jump);
    expect(onOpenDevice).toHaveBeenCalledWith(7);
    // ジャンプ先ハンドラが無ければ、展開中でもボタン自体を出さない
    rerender(
      <TipsPopup
        deviceId={7}
        deviceName="OpenWrt"
        localTip={null}
        plugins={[]}
        projectId={1}
        tips={[linkTip]}
      />,
    );
    expect(screen.getByText(/2\. SSH鍵を登録する/)).toBeTruthy();
    expect(screen.queryByText("デバイス設定を開く")).toBeNull();
    expect(screen.queryByText("SSH鍵を取得")).toBeNull();
  });

  it("システム操作（詳細/たたむ）とプラグイン操作は同列に置かない", () => {
    render(
      <TipsPopup
        deviceId={7}
        deviceName="OpenWrt"
        localTip={null}
        onOpenDevice={() => {}}
        plugins={[]}
        projectId={1}
        tips={[
          {
            ...tip,
            actions: [
              { link: { kind: "device", deviceId: 7 }, label: "デバイス設定を開く" },
              { actionId: "sync-settings", label: "設定を同期する" },
            ],
          },
        ]}
      />,
    );
    // どちらも紫の塗りボタンだが、エリアが分かれている
    const action = screen.getByText("設定を同期する");
    expect(action.className).toContain("ouchi-tips-button");
    expect(action.closest(".ouchi-tips-plugin-area")).toBeTruthy();
    expect(action.closest(".ouchi-tips-system-area")).toBeNull();
    const disclosure = screen.getByText("詳細");
    expect(disclosure.className).toContain("ouchi-tips-disclosure-button");
    expect(disclosure.className).toContain("ouchi-tips-button");
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    expect(disclosure.closest(".ouchi-tips-system-area")).toBeTruthy();
    expect(disclosure.closest(".ouchi-tips-plugin-area")).toBeNull();
    expect(disclosure.closest(".ouchi-tips-actions")).toBeNull();
    // プラグイン操作は概要直下で、システムエリアより前（位置が安定する）
    expect(
      action.compareDocumentPosition(disclosure) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(disclosure);
    const fold = screen.getByText("たたむ");
    expect(fold.className).toContain("ouchi-tips-disclosure-button");
    expect(fold.className).toContain("ouchi-tips-button");
    expect(fold.closest(".ouchi-tips-system-area")).toBeTruthy();
    expect(fold.closest(".ouchi-tips-plugin-area")).toBeNull();
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    // 展開中もプラグイン操作は同じ場所、ジャンプも塗りボタン
    expect(screen.getByText("設定を同期する").className).toContain(
      "ouchi-tips-button",
    );
    expect(screen.getByText("デバイス設定を開く").className).toContain(
      "ouchi-tips-button",
    );
    expect(fold.closest(".ouchi-tips-actions")).toBeNull();
  });

  it("pochiのmonitoring-off報告があれば台帳導出Tipと重複しない", () => {
    render(
      <TipsPopup
        deviceId={7}
        deviceName="OpenWrt"
        localTip={{
          summary:
            "監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
        }}
        plugins={[]}
        projectId={1}
        tips={[
          {
            deviceId: 7,
            id: "monitoring-off",
            summary:
              "監視を有効にすると詳細情報を取得できます。SSH鍵を登録すると、CPUやディスクなどの詳細が表示されます。",
            detail: [
              { type: "text", text: "公開鍵:\n\n```\nssh-ed25519 AAAA\n```" },
            ],
            pluginId: 2,
            pluginName: "pochi.local",
          },
        ]}
      />,
    );
    expect(screen.queryByText("1/2")).toBeNull();
    fireEvent.click(screen.getByText("詳細"));
    expect(screen.getByText(/ssh-ed25519 AAAA/)).toBeTruthy();
  });
});
