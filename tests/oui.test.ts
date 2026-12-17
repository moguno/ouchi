// @vitest-environment node

import { describe, expect, it } from "vitest";
import { macVendorName } from "../src/portal/oui";

// The bundled table is the IEEE MA-L (OUI) public listing
// (scripts/generate-oui.mjs). These OUIs are long-standing
// assignments, stable across table refreshes.
describe("macVendorName", () => {
  it("resolves known OUIs", () => {
    expect(macVendorName("b8:27:eb:12:34:56")).toBe(
      "Raspberry Pi Foundation",
    );
    expect(macVendorName("00:1c:7f:00:00:01")).toBe(
      "Check Point Software Technologies",
    );
  });

  it("accepts hyphen separators and any case", () => {
    expect(macVendorName("B8-27-EB-12-34-56")).toBe(
      "Raspberry Pi Foundation",
    );
  });

  it("returns undefined for unlisted and malformed MACs", () => {
    // Locally administered block: never in the IEEE table.
    expect(macVendorName("02:00:00:00:00:01")).toBeUndefined();
    expect(macVendorName("not-a-mac")).toBeUndefined();
    expect(macVendorName("b8:27:eb:12:34")).toBeUndefined();
  });
});
