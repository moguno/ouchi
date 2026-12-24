// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { TipsStore } from "../server/tips";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

describe("volatile tips", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let nowMs: number;
  let pluginId: number;
  let deviceId: number;

  const put = (body: unknown, projectId = 1) =>
    app.request(`/api/projects/${projectId}/tips`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const get = (projectId = 1) => app.request(`/api/projects/${projectId}/tips`);

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-tips-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    pluginId = database.listPlugins()[0].id;
    database.updatePluginInfo(pluginId, {
      name: "pochi",
      actions: [
        { id: "send-public-key", label: "SSH鍵を取得", presentation: "button" },
      ],
    } as never);
    deviceId = database.listDevices().find((d) => d.projectId === 1)!.id;
    nowMs = Date.parse("2026-12-24T00:00:00.000Z");
    app = createApp(database, { tipsStore: new TipsStore(() => nowMs) });
  });
  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("GET before report is empty, PUT then GET returns fresh tips", async () => {
    expect(((await (await get()).json()) as { tips: unknown[] }).tips).toEqual([]);
    const response = await put({
      pluginId,
      ttlSeconds: 180,
      tips: [
        {
          deviceId,
          id: "ssh-key",
          summary: "SSH鍵を登録すると詳細情報を取得できます。",
          detail: [{ type: "text", text: "```\nssh-ed25519 AAAA\n```" }],
          actions: [{ actionId: "send-public-key" }],
        },
      ],
    });
    expect(response.status).toBe(200);
    const view = (await (await get()).json()) as {
      tips: { summary: string; pluginId: number }[];
      stale: boolean;
    };
    expect(view.stale).toBe(false);
    expect(view.tips).toHaveLength(1);
    expect(view.tips[0].pluginId).toBe(pluginId);
  });

  it("stale tips are absent but source stays listed", async () => {
    await put({
      pluginId,
      ttlSeconds: 60,
      tips: [{ deviceId, summary: "ヒント" }],
    });
    nowMs += 61_000;
    const view = (await (await get()).json()) as {
      tips: unknown[];
      sources: { stale: boolean }[];
    };
    expect(view.tips).toEqual([]);
    expect(view.sources[0].stale).toBe(true);
  });

  it("empty report clears the slot", async () => {
    await put({ pluginId, tips: [{ deviceId, summary: "ヒント" }] });
    await put({ pluginId, tips: [] });
    const view = (await (await get()).json()) as { tips: unknown[] };
    expect(view.tips).toEqual([]);
  });

  it("rejects undeclared action, unknown fields, other-project device", async () => {
    expect(
      (
        await put({
          pluginId,
          tips: [
            {
              deviceId,
              summary: "x",
              actions: [{ actionId: "rm-rf" }],
            },
          ],
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await put({
          pluginId,
          tips: [{ deviceId, summary: "x", url: "https://example.com" }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await put({ pluginId, tips: [{ deviceId: 99999, summary: "x" }] }))
        .status,
    ).toBe(400);
    expect((await put({ tips: [] })).status).toBe(400);
  });

  it("accepts an in-ouchi device link button, rejects URL / other-project / both", async () => {
    const ok = await put({
      pluginId,
      tips: [
        {
          deviceId,
          id: "monitoring-off",
          summary: "監視を有効にすると詳細情報を取得できます。",
          actions: [
            {
              link: { kind: "device", deviceId },
              label: "デバイス設定を開く",
            },
            { actionId: "send-public-key", label: "SSH鍵を取得" },
          ],
        },
      ],
    });
    expect(ok.status).toBe(200);
    const view = (await (await get()).json()) as {
      tips: { actions?: unknown[] }[];
    };
    expect(view.tips[0].actions).toEqual([
      { link: { kind: "device", deviceId }, label: "デバイス設定を開く" },
      { actionId: "send-public-key", label: "SSH鍵を取得" },
    ]);
    const badActions: unknown[][] = [
      [{ link: { kind: "device", deviceId: 99999 } }],
      [{ link: { kind: "url", deviceId } }],
      [{ link: { kind: "device", deviceId, url: "https://example.com" } }],
      [{ link: "https://example.com" }],
      [
        {
          actionId: "send-public-key",
          link: { kind: "device", deviceId },
        },
      ],
      [{ label: "ボタン" }],
    ];
    for (const actions of badActions) {
      expect(
        (
          await put({
            pluginId,
            tips: [{ deviceId, summary: "x", actions }],
          })
        ).status,
      ).toBe(400);
    }
  });
});
