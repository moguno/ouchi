import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SnackbarStack,
  useLocalSnackbars,
} from "../src/portal/Snackbars";

afterEach(() => {
  vi.useRealTimers();
});

describe("SnackbarStack", () => {
  it("renders an action button and dismisses after it runs", () => {
    const onClick = vi.fn();
    const onDismiss = vi.fn();
    render(
      <SnackbarStack
        items={[
          {
            id: "local-1",
            level: "error",
            message: "関係名が登録されていません。",
            action: { label: "関係名を登録", onClick },
            dismissible: false,
          },
        ]}
        onDismiss={onDismiss}
      />,
    );
    expect(screen.queryByLabelText("お知らせを閉じる")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "関係名を登録" }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith("local-1");
  });
});

function LocalHarness() {
  const { items, notify, dismiss } = useLocalSnackbars();
  return (
    <>
      <button
        onClick={() =>
          notify({
            level: "error",
            message: "同じエラー",
            action: { label: "直す", onClick: () => {} },
          })
        }
        type="button"
      >
        出す
      </button>
      <SnackbarStack items={items} onDismiss={dismiss} />
    </>
  );
}

describe("useLocalSnackbars", () => {
  it("replaces a repeated notice and keeps action notices longer", () => {
    vi.useFakeTimers();
    render(<LocalHarness />);
    fireEvent.click(screen.getByRole("button", { name: "出す" }));
    fireEvent.click(screen.getByRole("button", { name: "出す" }));
    expect(screen.getAllByText("同じエラー")).toHaveLength(1);
    // Still there after the plain-notice lifetime…
    act(() => {
      vi.advanceTimersByTime(4500);
    });
    expect(screen.getByText("同じエラー")).toBeTruthy();
    // …and gone after the action-notice lifetime.
    act(() => {
      vi.advanceTimersByTime(7500);
    });
    expect(screen.queryByText("同じエラー")).toBeNull();
  });
});
