import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ActionDialog } from "../src/portal/ActionDialog";
import type { PluginActionView } from "../src/portal/apiClient";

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
        pluginName="pochi"
      />,
    );
    const input = screen.getByLabelText("間隔（分）") as HTMLInputElement;
    expect(input.value).toBe("1");
    fireEvent.change(input, { target: { value: "5" } });
    fireEvent.click(screen.getByText("実行する"));
    await waitFor(() => expect(onFire).toHaveBeenCalled());
    expect(onFire).toHaveBeenCalledWith({ minutes: 5, notify: true });
  });

  it("blocks non-numeric values for number parameters", async () => {
    const onFire = vi.fn(async () => {});
    render(
      <ActionDialog
        action={action}
        onClose={() => {}}
        onFire={onFire}
        pluginName="pochi"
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
