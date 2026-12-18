// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";

// Migration 053: network names, hostnames and relation names are
// unique within a project, not globally, so another project may
// reuse the same names. Project names stay globally unique.
describe("project-scoped name uniqueness", () => {
  let database: PortalDatabase;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    database = new PortalDatabase({ filename: ":memory:" });
    app = createApp(database);
  });

  afterEach(() => {
    database.close();
  });

  const post = (path: string, body: unknown) =>
    app.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

  it("allows the same network, hostname and relation name in another project", async () => {
    const project = await (
      await post("/api/projects", { name: "別プロジェクト" })
    ).json() as { id: number };

    // The sample project (2) already has サンプルネットワーク /
    // sample-device-1 / サンプル. Reusing them in a new project works.
    const network = await post("/api/networks", {
      projectId: project.id,
      name: "サンプルネットワーク",
      accent: "#6259d8",
    });
    expect(network.status).toBe(201);

    const device = await post("/api/devices", {
      projectId: project.id,
      hostname: "sample-device-1",
      category: "physical",
      meterEnabled: false,
    });
    expect(device.status).toBe(201);

    const relationName = await post("/api/relation-names", {
      projectId: project.id,
      name: "サンプル",
      color: "#6259d8",
      lineStart: "circle",
      lineEnd: "circle",
    });
    expect(relationName.status).toBe(201);
  });

  it("still rejects duplicates within the same project with 409", async () => {
    const project = await (
      await post("/api/projects", { name: "重複確認" })
    ).json() as { id: number };

    const first = await post("/api/networks", {
      projectId: project.id,
      name: "LAN",
      accent: "#6259d8",
    });
    expect(first.status).toBe(201);
    const duplicate = await post("/api/networks", {
      projectId: project.id,
      name: "LAN",
      accent: "#6259d8",
    });
    expect(duplicate.status).toBe(409);
    const body = await duplicate.json() as { error: string };
    expect(body.error).toContain("同じプロジェクト内");
  });

  it("imports a ledger whose names collide with another project", async () => {
    // Export the sample project and import it under a new project
    // name: its network/device/relation names already exist in the
    // sample project, which must not block the import.
    const exported = await app.request("/api/export?project=2");
    expect(exported.status).toBe(200);
    const yaml = (await exported.text()).replace(
      /^(\s*name:\s*)サンプル\s*$/m,
      "$1サンプル複製",
    );
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "content-type": "text/yaml" },
      body: yaml,
    });
    expect(imported.status).toBe(200);
  });

  it("rejects duplicate names inside one imported document", async () => {
    const exported = await app.request("/api/export?project=2");
    const yaml = await exported.text();
    // Duplicate the sample network entry inside the document.
    const duplicated = yaml.replace(
      "サンプルネットワーク",
      "サンプルネットワーク",
    );
    const withDuplicate = duplicated.replace(
      /networks:\n/,
      "networks:\n  - id: 9001\n    name: サンプルネットワーク\n",
    );
    expect(withDuplicate).not.toBe(yaml);
    const imported = await app.request("/api/import", {
      method: "POST",
      headers: { "content-type": "text/yaml" },
      body: withDuplicate,
    });
    expect(imported.status).toBe(400);
  });
});
