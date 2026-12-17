// @vitest-environment node

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { IconifyStore } from "../server/iconify";

describe("bundled Iconify data", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-iconify-test-"));
    const dataDir = join(directory, "icons");
    mkdirSync(dataDir);
    writeFileSync(
      join(dataDir, "mdi.json"),
      JSON.stringify({
        prefix: "mdi",
        width: 24,
        height: 24,
        icons: {
          lan: { body: '<path fill="currentColor" d="M0 0h24v24H0z"/>' },
          "lan-connect": {
            body: '<path fill="currentColor" d="M1 1h22v22H1z"/>',
          },
          flipped: {
            body: '<path fill="currentColor" d="M2 2h4v4H2z"/>',
            hFlip: true,
          },
        },
        aliases: {
          network: { parent: "lan" },
        },
      }),
    );
    writeFileSync(
      join(dataDir, "simple-icons.json"),
      JSON.stringify({
        prefix: "simple-icons",
        width: 24,
        height: 24,
        icons: {
          github: { body: '<path fill="currentColor" d="M3 3h18v18H3z"/>' },
        },
      }),
    );
    database = new PortalDatabase({
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database, {
      iconifyStore: new IconifyStore({ dataDir }),
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("serves an icon as SVG from the bundled data", async () => {
    const response = await app.request("/iconify/mdi/lan.svg");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("image/svg+xml");
    expect(response.headers.get("cache-control")).toContain("max-age=604800");
    const body = await response.text();
    expect(body).toContain("<svg");
    expect(body).toContain('viewBox="0 0 24 24"');
    expect(body).toContain('d="M0 0h24v24H0z"');
  });

  it("honours the height query parameter", async () => {
    const response = await app.request("/iconify/mdi/lan.svg?height=48");

    expect(response.status).toBe(200);
    const body = await response.text();
    expect(body).toContain('width="48"');
    expect(body).toContain('height="48"');
  });

  it("resolves aliases and flips", async () => {
    const alias = await app.request("/iconify/mdi/network.svg");
    expect(alias.status).toBe(200);
    expect(await alias.text()).toContain('d="M0 0h24v24H0z"');

    const flipped = await app.request("/iconify/mdi/flipped.svg");
    expect(flipped.status).toBe(200);
    expect(await flipped.text()).toContain("scale(-1 1)");
  });

  it("answers 404 for unknown prefixes and names", async () => {
    expect((await app.request("/iconify/nope/lan.svg")).status).toBe(404);
    expect((await app.request("/iconify/mdi/nope.svg")).status).toBe(404);
    expect((await app.request("/iconify/mdi/lan.png")).status).toBe(404);
  });

  it("searches across sets in the picker shape", async () => {
    const response = await app.request(
      "/iconify/search?query=lan&limit=48",
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      icons: string[];
      total: number;
    };
    expect(body.icons).toContain("mdi:lan");
    expect(body.icons).toContain("mdi:lan-connect");
    expect(body.total).toBe(body.icons.length);
    // Exact name match ranks first.
    expect(body.icons[0]).toBe("mdi:lan");
  });

  it("search respects the limit and finds other sets", async () => {
    const limited = await app.request("/iconify/search?query=l&limit=1");
    const limitedBody = (await limited.json()) as { icons: string[] };
    expect(limitedBody.icons).toHaveLength(1);

    const github = await app.request("/iconify/search?query=github");
    const githubBody = (await github.json()) as { icons: string[] };
    expect(githubBody.icons).toEqual(["simple-icons:github"]);
  });
});
