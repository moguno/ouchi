import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AnnouncementDialog } from "../src/portal/AnnouncementDialog";

describe("AnnouncementDialog (multi-line)", () => {
  it("edits in a textarea, counts lines, saves the raw text", async () => {
    const onSave = vi.fn(async () => {});
    render(
      <AnnouncementDialog
        initialValue={"明日22時に止めます\n再開は明朝"}
        onClose={() => {}}
        onSave={onSave}
      />,
    );
    const input = screen.getByRole("textbox", { name: "アナウンス" });
    expect(input.tagName).toBe("TEXTAREA");
    expect(screen.getByText("2 / 5行")).toBeTruthy();
    fireEvent.change(input, {
      target: { value: "明日22時に止めます\n再開は明朝\n担当は私" },
    });
    expect(screen.getByText("3 / 5行")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(onSave).toHaveBeenCalledWith(
      "明日22時に止めます\n再開は明朝\n担当は私",
    );
  });

  it("disables save over five lines or a line over 100 characters", () => {
    render(
      <AnnouncementDialog
        initialValue=""
        onClose={() => {}}
        onSave={async () => {}}
      />,
    );
    const input = screen.getByRole("textbox", { name: "アナウンス" });
    const save = screen.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    fireEvent.change(input, { target: { value: "1\n2\n3\n4\n5\n6" } });
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "あ".repeat(101) } });
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "あ".repeat(100) } });
    expect(save.disabled).toBe(false);
  });
});
