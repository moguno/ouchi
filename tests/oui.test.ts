// @vitest-environment node

import { describe, expect, it } from "vitest";
import { macVendorLabel, macVendorName } from "../src/portal/oui";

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

describe("macVendorLabel", () => {
  it("prefers the vendor name when the OUI resolves", () => {
    expect(macVendorLabel("b8:27:eb:12:34:56")).toBe(
      "Raspberry Pi Foundation",
    );
  });

  it("labels locally administered MACs as ランダムMAC", () => {
    // First octet bit 1 (0x02) set: 02, 06, 0a, 0e, ...
    expect(macVendorLabel("02:11:22:33:44:55")).toBe("ランダムMAC");
    expect(macVendorLabel("06:11:22:33:44:55")).toBe("ランダムMAC");
    expect(macVendorLabel("0a:11:22:33:44:55")).toBe("ランダムMAC");
  });

  it("labels unlisted global MACs as ベンダー不明", () => {
    expect(macVendorLabel("04:11:22:33:44:55")).toBe("ベンダー不明");
  });

  it("returns undefined for malformed MACs", () => {
    expect(macVendorLabel("not-a-mac")).toBeUndefined();
    expect(macVendorLabel("b8:27:eb:12:34")).toBeUndefined();
  });
});
