// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { ReportStore } from "../server/reports";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// Plugin report inbox (2026-12-17): CloudEvents in, history in
// the database, arrival notice for the snackbar.
describe("plugin reports", () => {
  let directory: string;
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;
  let pluginId: number;
  let projectId: number;

  const postEvent = (body: unknown) =>
    app.request("/api/plugin-events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  const reportEvent = (overrides: Record<string, unknown> = {}) => ({
    specversion: "1.0",
    id: "evt-1",
    source: "pochi.local",
    type: "report",
    data: {
      pluginId,
      projectId,
      level: "warning",
      title: "パッケージ更新 151件",
      blocks: [
        { type: "text", text: "更新があります" },
        { type: "key-value", items: [{ key: "件数", value: 151 }] },
        {
          type: "table",
          columns: ["名前", "版"],
          rows: [["openssl", "3.0"], ["curl", null]],
        },
        { type: "future-block", payload: 1 },
      ],
    },
    ...overrides,
  });

  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-reports-test-"));
    database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
    projectId = database.listProjects()[0].id;
    const registered = await app.request("/api/plugins", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ port: 18092 }),
    });
    pluginId = ((await registered.json()) as { plugin: { id: number } })
      .plugin.id;
    database.updatePluginInfo(pluginId, {
      name: "pochi",
      displayName: "pochi.local",
    });
  });

  afterEach(() => {
    database.close();
    rmSync(directory, { recursive: true, force: true });
  });

  it("accepts a report, lists metadata, reads body, marks read, deletes", async () => {
    const created = await postEvent(reportEvent());
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };

    const list = await app.request(`/api/reports?project=${projectId}`);
    expect(list.status).toBe(200);
    const listed = (await list.json()) as {
      reports: Record<string, unknown>[];
      unreadCount: number;
    };
    expect(listed.unreadCount).toBe(1);
    expect(listed.reports[0]).toMatchObject({
      id,
      title: "パッケージ更新 151件",
      senderName: "pochi.local",
      level: "warning",
      read: false,
    });
    expect(listed.reports[0].blocks).toBeUndefined();

    const detail = await app.request(`/api/reports/${id}`);
    const body = (await detail.json()) as {
      blocks: unknown[];
      read: boolean;
    };
    expect(body.blocks).toHaveLength(4);
    expect(body.read).toBe(false);

    const patched = await app.request(`/api/reports/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ read: true }),
    });
    expect(patched.status).toBe(200);
    const after = (await (
      await app.request(`/api/reports?project=${projectId}`)
    ).json()) as { unreadCount: number };
    expect(after.unreadCount).toBe(0);

    const deleted = await app.request(`/api/reports/${id}`, {
      method: "DELETE",
    });
    expect(deleted.status).toBe(204);
    expect((await app.request(`/api/reports/${id}`)).status).toBe(404);
  });

  it("deduplicates resends and raises one arrival notice", async () => {
    const first = await postEvent(reportEvent());
    const second = await postEvent(reportEvent());
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    const firstBody = (await first.json()) as { id: number };
    const secondBody = (await second.json()) as {
      id: number;
      duplicate: boolean;
    };
    expect(secondBody).toEqual({ id: firstBody.id, duplicate: true });

    const notices = (await (
      await app.request("/api/notices")
    ).json()) as { notices: Record<string, unknown>[] };
    expect(notices.notices).toHaveLength(1);
    expect(notices.notices[0]).toMatchObject({
      kind: "report",
      level: "warning",
      reportId: firstBody.id,
      projectId,
      pluginName: "pochi.local",
    });

    // After deletion a resend is a new report.
    await app.request(`/api/reports/${firstBody.id}`, { method: "DELETE" });
    const third = await postEvent(reportEvent());
    expect(third.status).toBe(201);
  });

  it("discards unknown types with 202 and rejects bad envelopes", async () => {
    const unknown = await postEvent({
      specversion: "1.0",
      id: "x",
      source: "pochi.local",
      type: "something-new",
      data: {},
    });
    expect(unknown.status).toBe(202);

    for (const body of [
      { id: "x", source: "s", type: "report", data: {} },
      { specversion: "0.3", id: "x", source: "s", type: "report", data: {} },
      { specversion: "1.0", source: "s", type: "report", data: {} },
      { specversion: "1.0", id: "x", type: "report", data: {} },
    ]) {
      expect((await postEvent(body)).status).toBe(400);
    }
  });

  it("validates report data with issues", async () => {
    const bad = async (data: Record<string, unknown>) => {
      const response = await postEvent({
        specversion: "1.0",
        id: `bad-${Math.random()}`,
        source: "pochi.local",
        type: "report",
        data,
      });
      expect(response.status).toBe(400);
      const body = (await response.json()) as { issues: unknown[] };
      expect(body.issues.length).toBeGreaterThan(0);
    };
    await bad({ projectId, title: "x", blocks: [] }); // no pluginId
    await bad({ pluginId: 9999, projectId, title: "x", blocks: [] });
    await bad({ pluginId, title: "x", blocks: [] }); // no project/device
    await bad({ pluginId, projectId, blocks: [] }); // no title
    await bad({ pluginId, projectId, title: "x", level: "fatal", blocks: [] });
    await bad({
      pluginId,
      projectId,
      title: "x",
      blocks: [{ type: "table", columns: "no", rows: [] }],
    });
    await bad({
      pluginId,
      projectId,
      title: "x",
      blocks: [{ type: "key-value", items: [{ key: "a", value: {} }] }],
    });
    await bad({
      pluginId,
      projectId,
      title: "x",
      blocks: Array.from({ length: 51 }, () => ({ type: "text", text: "a" })),
    });
  });

  it("derives the project from the device and rejects mismatches", async () => {
    const device = database.listDevices()[0];
    const ok = await postEvent(
      reportEvent({
        id: "evt-device",
        data: {
          pluginId,
          deviceId: device.id,
          title: "VM一覧",
          blocks: [],
        },
      }),
    );
    expect(ok.status).toBe(201);
    const mismatch = await postEvent(
      reportEvent({
        id: "evt-mismatch",
        data: {
          pluginId,
          deviceId: device.id,
          projectId: projectId + 100,
          title: "VM一覧",
          blocks: [],
        },
      }),
    );
    expect(mismatch.status).toBe(400);
  });

  it("accepts notify events with level derivation and dedupe", async () => {
    const notify = (id: string, data: Record<string, unknown>) =>
      postEvent({
        specversion: "1.0",
        id,
        source: "pochi.local",
        type: "notify",
        data: { pluginId, ...data },
      });
    expect(
      (await notify("n1", { kind: "commit-failed", message: "失敗" })).status,
    ).toBe(202);
    expect(
      (await notify("n1", { kind: "commit-failed", message: "失敗" })).status,
    ).toBe(202);
    expect(
      (await notify("n2", { message: "注意", level: "warning" })).status,
    ).toBe(202);
    expect((await notify("n3", { level: "warning" })).status).toBe(400);

    const notices = (await (
      await app.request("/api/notices")
    ).json()) as { notices: Record<string, unknown>[] };
    expect(notices.notices).toHaveLength(2);
    expect(notices.notices[0]).toMatchObject({ level: "error" });
    expect(notices.notices[1]).toMatchObject({ level: "warning" });
  });

  it("requires project on list and validates limit", async () => {
    expect((await app.request("/api/reports")).status).toBe(400);
    expect(
      (await app.request(`/api/reports?project=${projectId}&limit=501`))
        .status,
    ).toBe(400);
    expect(
      (await app.request("/api/reports?project=99999")).status,
    ).toBe(404);
  });

  it("trims beyond 1000 reports per project and dies with the project", () => {
    const store = new ReportStore(database);
    for (let index = 0; index < 1005; index += 1) {
      store.add({
        report: {
          pluginId,
          projectId,
          deviceId: null,
          requestId: null,
          level: "info",
          title: `report ${index}`,
          subject: null,
          blocks: [],
        },
        senderName: "pochi.local",
        source: "pochi.local",
        eventId: `bulk-${index}`,
        eventTime: null,
      });
    }
    const listed = store.list(projectId, 500);
    expect(listed.unreadCount).toBe(1000);
    expect(listed.reports[0].title).toBe("report 1004");

    expect(database.deleteProject(projectId)).toBe(true);
    expect(store.list(projectId, 10).reports).toHaveLength(0);
  });
});
