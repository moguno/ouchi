import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionDialog } from "../src/portal/ActionDialog";
import {
  PortalApiError,
  type PluginActionView,
} from "../src/portal/apiClient";

const action: PluginActionView = {
  id: "set-interval",
  label: "収集間隔を変更",
  presentation: "button",
  params: [
    { name: "minutes", label: "間隔（分）", type: "number", default: 1 },
    { name: "notify", label: "通知する", type: "boolean", default: true },
  ],
};

describe("ActionDialog", () => {
  it("collects declared parameters and fires with converted values", async () => {
    const onFire = vi.fn(async () => {});
    render(
      <ActionDialog
        action={action}
        onClose={() => {}}
        onFire={onFire}
      />,
    );
    const input = screen.getByLabelText("間隔（分）") as HTMLInputElement;
    expect(input.value).toBe("1");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.click(screen.getByText("実行する"));
    await waitFor(() => expect(onFire).toHaveBeenCalled());
    expect(onFire).toHaveBeenCalledWith({ minutes: 5, notify: true });
  });

  it("renders password parameters masked, without a default, and requires a value", async () => {
    const onFire = vi.fn(async () => {});
    render(
      <ActionDialog
        action={{
          id: "set-secret",
          label: "秘密を設定",
          presentation: "menu",
          targets: ["device"],
          params: [
            { name: "username", label: "ユーザー名", type: "string" },
            { name: "password", label: "パスワード", type: "password" },
          ],
        }}
        onClose={() => {}}
        onFire={onFire}
      />,
    );
    expect(screen.getByText("秘密を設定")).toBeTruthy();
    const admin = screen.getByLabelText("ユーザー名") as HTMLInputElement;
    expect(admin.value).toBe("");
    fireEvent.change(admin, { target: { value: "admin" } });
    const password = screen.getByLabelText("パスワード") as HTMLInputElement;
    expect(password.type).toBe("password");
    expect(password.autocomplete).toBe("off");
    expect(password.value).toBe("");
    fireEvent.click(screen.getByText("実行する"));
    expect(await screen.findByText("「パスワード」を入力してください")).toBeTruthy();
    expect(onFire).not.toHaveBeenCalled();
    fireEvent.change(password, { target: { value: "s3cret" } });
    fireEvent.click(screen.getByText("実行する"));
    await waitFor(() => expect(onFire).toHaveBeenCalled());
    expect(onFire).toHaveBeenCalledWith({ "username": "admin", password: "s3cret" });
  });

  it("shows the server issue messages when firing fails", async () => {
    const onFire = vi.fn(async () => {
      throw new PortalApiError("入力内容を確認してください", 400, [
        {
          path: "params.username",
          message: "宣言されていないパラメータです",
        },
      ]);
    });
    render(
      <ActionDialog action={action} onClose={() => {}} onFire={onFire} />,
    );
    fireEvent.click(screen.getByText("実行する"));
    expect(
      await screen.findByText("宣言されていないパラメータです"),
    ).toBeTruthy();
  });

  it("blocks non-numeric values for number parameters", async () => {
    const onFire = vi.fn(async () => {});
    render(
      <ActionDialog
        action={action}
        onClose={() => {}}
        onFire={onFire}
      />,
    );
    fireEvent.change(screen.getByLabelText("間隔（分）"), {
      target: { value: "abc" },
    });
    fireEvent.click(screen.getByText("実行する"));
    expect(
      await screen.findByText("「間隔（分）」は数値で入力してください"),
    ).toBeTruthy();
    expect(onFire).not.toHaveBeenCalled();
  });
});
