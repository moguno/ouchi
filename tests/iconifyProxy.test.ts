// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";

describe("Iconify proxy", () => {
  let directory: string;
  let database: PortalDatabase;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-iconify-test-"));
    database = new PortalDatabase({
      filename: join(directory, "ledger.sqlite"),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("forwards icon requests to the configured upstream", async () => {
    const fetchMock = vi.fn(async () =>
      new Response("<svg xmlns=\"http://www.w3.org/2000/svg\"/>", {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=604800",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const app = createApp(database, {
      iconifyApiBase: "http://iconify:3000/",
    });

    const response = await app.request(
      "/iconify/mdi/server.svg?height=24",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://iconify:3000/mdi/server.svg?height=24",
      expect.anything(),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(response.headers.get("cache-control")).toContain("max-age=604800");
    expect(await response.text()).toContain("<svg");
  });

  it("passes the search route and its query through", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({ icons: ["mdi:server"], total: 1 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const app = createApp(database, {
      iconifyApiBase: "http://iconify:3000",
    });

    const response = await app.request(
      "/iconify/search?query=server&limit=48",
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://iconify:3000/search?query=server&limit=48",
      expect.anything(),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      icons: ["mdi:server"],
      total: 1,
    });
  });

  it("answers 502 when the upstream cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("connect ECONNREFUSED");
      }),
    );
    const app = createApp(database, {
      iconifyApiBase: "http://iconify:3000",
    });

    const response = await app.request("/iconify/mdi/server.svg");

    expect(response.status).toBe(502);
  });
});
