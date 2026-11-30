import { describe, expect, it } from "vitest";
import {
  iconifyIconUrl,
  iconReferenceId,
  iconReferenceKind,
  iconReferenceLabel,
  isIconReference,
  isLegacyGenericIconReference,
  normalizeServiceIconReference,
  parseIconReference,
  tryNormalizeIconReference,
} from "../src/portal/iconCatalog";

const DASHBOARD_CDN =
  "https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg";

describe("icon catalog", () => {
  it("accepts exactly URL references and retires favicon to unset", () => {
    expect(tryNormalizeIconReference("favicon")).toBeUndefined();
    expect(tryNormalizeIconReference("https://example.com/icon.svg")).toBe(
      "url:https://example.com/icon.svg",
    );
    expect(
      tryNormalizeIconReference("url:https://example.com/icon.svg"),
    ).toBe("url:https://example.com/icon.svg");
    expect(isIconReference("favicon")).toBe(false);
    expect(normalizeServiceIconReference("favicon")).toBeNull();
    expect(iconReferenceKind("favicon")).toBe("unset");
    expect(isIconReference("url:https://example.com/a:b.svg")).toBe(true);
    expect(isIconReference("url:not-a-url")).toBe(false);
    expect(isIconReference(null)).toBe(false);
    expect(isIconReference("not-valid")).toBe(false);
  });

  it("accepts Iconify references and builds their CDN URLs", () => {
    expect(tryNormalizeIconReference("iconify:simple-icons:github")).toBe(
      "iconify:simple-icons:github",
    );
    expect(tryNormalizeIconReference("iconify:MDI:Server")).toBe(
      "iconify:mdi:server",
    );
    expect(isIconReference("iconify:mdi:server")).toBe(true);
    expect(tryNormalizeIconReference("iconify:bad_prefix:server")).toBeUndefined();
    expect(tryNormalizeIconReference("iconify:mdi:")).toBeUndefined();
    expect(tryNormalizeIconReference("iconify::server")).toBeUndefined();
    expect(tryNormalizeIconReference("iconify:mdi:server:extra")).toBeUndefined();
    expect(iconReferenceKind("iconify:mdi:server")).toBe("iconify");
    expect(iconReferenceId("iconify:mdi:server")).toBe("mdi:server");
    expect(iconReferenceLabel("iconify:mdi:server")).toBe("Iconifyアイコン");
    expect(normalizeServiceIconReference("iconify:mdi:server")).toBe(
      "iconify:mdi:server",
    );
    expect(iconifyIconUrl("mdi:server")).toBe(
      "https://api.iconify.design/mdi/server.svg",
    );
    expect(iconifyIconUrl("simple-icons:github")).toBe(
      "https://api.iconify.design/simple-icons/github.svg",
    );
    expect(iconifyIconUrl("not-an-icon")).toBeNull();
  });

  it("converts legacy dashboard references to their CDN image URL", () => {
    expect(tryNormalizeIconReference("dashboard:Plex")).toBe(
      `url:${DASHBOARD_CDN}/plex.svg`,
    );
    expect(normalizeServiceIconReference("dashboard:grafana")).toBe(
      `url:${DASHBOARD_CDN}/grafana.svg`,
    );
    expect(iconReferenceKind("dashboard:plex")).toBe("url");
  });

  it("retires generic and preset references to unset", () => {
    for (const legacy of [
      "generic:mail",
      "generic:gitea",
      "preset:gitea",
      "gitea",
      "globe",
    ]) {
      expect(isLegacyGenericIconReference(legacy)).toBe(true);
      expect(tryNormalizeIconReference(legacy)).toBeUndefined();
      expect(isIconReference(legacy)).toBe(false);
      expect(normalizeServiceIconReference(legacy)).toBeNull();
      expect(iconReferenceKind(legacy)).toBe("unset");
    }
    expect(isLegacyGenericIconReference("favicon")).toBe(false);
    expect(isLegacyGenericIconReference("url:https://example.com/x.svg")).toBe(
      false,
    );
    expect(isLegacyGenericIconReference(null)).toBe(false);
  });

  it("parses kinds, ids, and labels for the two choices", () => {
    expect(parseIconReference(null)).toEqual({
      kind: "unset",
      id: "",
      reference: null,
    });
    expect(parseIconReference("favicon")).toEqual({
      kind: "unset",
      id: "",
      reference: null,
    });
    expect(parseIconReference("url:https://example.com/icon.svg")).toEqual({
      kind: "url",
      id: "https://example.com/icon.svg",
      reference: "url:https://example.com/icon.svg",
    });
    expect(iconReferenceId("url:https://example.com/icon.svg")).toBe(
      "https://example.com/icon.svg",
    );
    expect(iconReferenceId("favicon")).toBe("");
    expect(iconReferenceId(null)).toBe("");
    expect(iconReferenceLabel("favicon")).toBe("未設定");
    expect(iconReferenceLabel("url:https://example.com/icon.svg")).toBe(
      "URLアイコン",
    );
    expect(iconReferenceLabel(null)).toBe("未設定");
    expect(iconReferenceLabel("generic:mail")).toBe("未設定");
  });

  it("uses a legacy faviconUrl only when no icon reference exists", () => {
    expect(
      normalizeServiceIconReference(
        undefined,
        "https://service.example/icon.png",
      ),
    ).toBe("url:https://service.example/icon.png");
    // An explicit unset wins over the legacy URL.
    expect(
      normalizeServiceIconReference(null, "https://service.example/icon.png"),
    ).toBeNull();
    // A retired generic reference becomes unset, not the legacy URL.
    expect(
      normalizeServiceIconReference(
        "generic:mail",
        "https://service.example/icon.png",
      ),
    ).toBeNull();
    // A valid reference wins over the legacy URL.
    expect(
      normalizeServiceIconReference(
        "url:https://example.com/a.svg",
        "https://service.example/icon.png",
      ),
    ).toBe("url:https://example.com/a.svg");
  });

  it("falls back only for absent or unknown values", () => {
    expect(normalizeServiceIconReference(undefined)).toBeNull();
    expect(normalizeServiceIconReference("not-valid")).toBeNull();
    expect(
      normalizeServiceIconReference(
        undefined,
        undefined,
        "url:https://example.com/fallback.svg",
      ),
    ).toBe("url:https://example.com/fallback.svg");
    expect(
      normalizeServiceIconReference(
        null,
        undefined,
        "url:https://example.com/fallback.svg",
      ),
    ).toBeNull();
  });
});
