// @vitest-environment node

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";

const fixtureSeedPath = fileURLToPath(
  new URL("./fixtures/home-lab-seed.sql", import.meta.url),
);

// API governance fixes (2026-12-08, from the API inventory):
// export requires an explicit project, error bodies are unified to
// {error, issues?}, single GETs exist for networks/interfaces, the
// monitoring targets templates are a fixed contract, and reporting
// payloads reject unknown fields.
describe("api governance", () => {
  let directory: string;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "ouchi-governance-test-"));
    const database = new PortalDatabase({
      seedPath: fixtureSeedPath,
      filename: join(directory, "ledger.sqlite"),
    });
    app = createApp(database);
  });

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true });
  });

  const json = async (response: Response) =>
    (await response.json()) as Record<string, unknown>;

  it("rejects export without a project and accepts an explicit one", async () => {
    const missing = await app.request("/api/export");
    expect(missing.status).toBe(400);
    const missingBody = await json(missing);
    expect(typeof missingBody.error).toBe("string");
    expect(missingBody.issues).toBeInstanceOf(Array);

    const unknown = await app.request("/api/export?project=99999");
    expect(unknown.status).toBe(404);
    const unknownBody = await json(unknown);
    expect(typeof unknownBody.error).toBe("string");
    expect(unknownBody.issues).toBeInstanceOf(Array);

    const portal = await json(await app.request("/api/portal"));
    const projects = portal.projects as { id: number }[];
    const ok = await app.request(`/api/export?project=${projects[0].id}`);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toContain("ouchi-ledger/");
  });

  it("returns validation errors as {error, issues}", async () => {
    const response = await app.request("/api/devices", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(typeof body.error).toBe("string");
    expect(body.issues).toBeInstanceOf(Array);
  });

  it("returns import failures as {error, issues}", async () => {
    const response = await app.request("/api/import", {
      method: "POST",
      body: "not: [valid, ledger",
    });
    expect(response.status).toBe(400);
    const body = await json(response);
    expect(typeof body.error).toBe("string");
  });

  it("serves single networks and interfaces like other resources", async () => {
    const portal = await json(await app.request("/api/portal"));
    const networks = portal.networks as { id: number }[];
    const devices = portal.devices as {
      interfaces: { id: number }[];
    }[];
    const networkId = networks[0].id;
    const interfaceId = devices[0].interfaces[0].id;

    expect((await app.request(`/api/networks/${networkId}`)).status).toBe(
      200,
    );
    expect((await app.request("/api/networks/99999")).status).toBe(404);
    expect((await app.request("/api/networks/abc")).status).toBe(400);

    expect(
      (await app.request(`/api/interfaces/${interfaceId}`)).status,
    ).toBe(200);
    expect((await app.request("/api/interfaces/99999")).status).toBe(404);
    expect((await app.request("/api/interfaces/abc")).status).toBe(400);
  });

  it("pins the monitoring targets report templates as a contract", async () => {
    const body = await json(await app.request("/api/monitoring/targets"));
    expect(body.version).toBe(4);
    expect(body.report).toEqual({
      deviceActive: "PUT /api/devices/{id}/active",
      deviceStatus: "PUT /api/devices/{id}/status",
      deviceSpec: "PUT /api/devices/{id}/spec",
      serviceStatus: "PUT /api/services/{id}/status",
    });
  });

  it("rejects unknown fields in reporting payloads", async () => {
    const portal = await json(await app.request("/api/portal"));
    const devices = portal.devices as { id: number }[];
    const deviceId = devices[0].id;
    const headers = { "content-type": "application/json" };

    const status = await app.request(`/api/devices/${deviceId}/status`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        description: "ok",
        bogus: 1,
      }),
    });
    expect(status.status).toBe(400);

    const spec = await app.request(`/api/devices/${deviceId}/spec`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        properties: {},
        bogus: 1,
      }),
    });
    expect(spec.status).toBe(400);

    const active = await app.request(`/api/devices/${deviceId}/active`, {
      method: "PUT",
      headers,
      body: JSON.stringify({
        active: true,
        bogus: 1,
      }),
    });
    expect(active.status).toBe(400);
  });
});
