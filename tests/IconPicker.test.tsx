import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IconPicker } from "../src/portal/IconPicker";

describe("IconPicker", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders a single text field with a search button", () => {
    render(<IconPicker onChange={() => {}} value={null} />);
    expect(screen.getByRole("textbox", { name: "アイコン" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "検索" })).toBeTruthy();
  });

  it("interprets an http(s) text as a custom URL icon", () => {
    const onChange = vi.fn();
    render(<IconPicker onChange={onChange} value={null} />);
    fireEvent.change(screen.getByRole("textbox", { name: "アイコン" }), {
      target: { value: "https://example.com/icon.svg" },
    });
    expect(onChange).toHaveBeenCalledWith("url:https://example.com/icon.svg");
  });

  it("interprets other text as an Iconify symbol", () => {
    const onChange = vi.fn();
    render(<IconPicker onChange={onChange} value={null} />);
    fireEvent.change(screen.getByRole("textbox", { name: "アイコン" }), {
      target: { value: "mdi:server" },
    });
    expect(onChange).toHaveBeenCalledWith("iconify:mdi:server");
  });

  it("treats an empty field as the default icon", () => {
    const onChange = vi.fn();
    render(<IconPicker onChange={onChange} value="iconify:mdi:server" />);
    const input = screen.getByRole("textbox", { name: "アイコン" });
    expect(input).toHaveProperty("value", "mdi:server");
    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it("shows a note and emits unset for uninterpretable text", async () => {
    const onChange = vi.fn();
    render(<IconPicker onChange={onChange} value={null} />);
    fireEvent.change(screen.getByRole("textbox", { name: "アイコン" }), {
      target: { value: "not a symbol!" },
    });
    expect(onChange).toHaveBeenCalledWith(null);
    await waitFor(() => {
      expect(screen.getByText(/として解釈できません/)).toBeTruthy();
    });
  });

  it("fills the field from the search sub-dialog", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        icons: ["simple-icons:github", "mdi:github"],
        total: 2,
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const onChange = vi.fn();
    render(<IconPicker onChange={onChange} value={null} />);

    fireEvent.change(screen.getByRole("textbox", { name: "アイコン" }), {
      target: { value: "github" },
    });
    fireEvent.click(screen.getByRole("button", { name: "検索" }));
    expect(screen.getByRole("dialog", { name: "アイコンを選ぶ" })).toBeTruthy();

    const result = await screen.findByTitle("simple-icons:github");
    fireEvent.click(result);
    fireEvent.click(screen.getByRole("button", { name: "決定" }));
    expect(onChange).toHaveBeenCalledWith("iconify:simple-icons:github");
    expect(screen.getByRole("textbox", { name: "アイコン" })).toHaveProperty(
      "value",
      "simple-icons:github",
    );
    expect(screen.queryByRole("dialog", { name: "アイコンを選ぶ" })).toBeNull();
  });

  it("shows an existing URL value as the field text", () => {
    render(
      <IconPicker onChange={() => {}} value="url:https://example.com/a.svg" />,
    );
    expect(screen.getByRole("textbox", { name: "アイコン" })).toHaveProperty(
      "value",
      "https://example.com/a.svg",
    );
  });
});
