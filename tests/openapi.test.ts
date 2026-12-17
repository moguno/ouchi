// @vitest-environment node

import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";

// Drift detection for the two OpenAPI books (2026-12-08): the REST
// book must cover exactly the routes the server implements, and the
// plugin book must match the wire fields the mail-slot transport
// actually sends. Changing only one side fails here.

const read = (relative: string) =>
  readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

type OpenApiDoc = {
  openapi: string;
  info: { version: string };
  paths: Record<
    string,
    Partial<Record<"get" | "post" | "put" | "patch" | "delete", unknown>>
  >;
};

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

function operationsOf(doc: OpenApiDoc): Set<string> {
  const operations = new Set<string>();
  for (const [path, item] of Object.entries(doc.paths)) {
    for (const method of METHODS) {
      if (item[method]) {
        operations.add(`${method.toUpperCase()} ${path}`);
      }
    }
  }
  return operations;
}

function routesOfServer(): Set<string> {
  // Routes live in server/app.ts plus the modules under
  // server/routes/ (split out of app.ts, 2026-12-09).
  const sources = [read("../server/app.ts")];
  const routesDir = fileURLToPath(new URL("../server/routes", import.meta.url));
  for (const name of readdirSync(routesDir)) {
    if (name.endsWith(".ts")) {
      sources.push(read(`../server/routes/${name}`));
    }
  }
  const routes = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(
      /app\.(get|post|put|patch|delete)\("([^"]+)"/g,
    )) {
      const path = match[2]
        .replace(/:([A-Za-z]+)/g, "{$1}")
        .replace(/\/\*$/, "/{path}");
      routes.add(`${match[1].toUpperCase()} ${path}`);
    }
  }
  return routes;
}

describe("docs/openapi.yaml", () => {
  const doc = parseYaml(read("../docs/openapi.yaml")) as OpenApiDoc;

  it("is an OpenAPI 3.1 document with a version", () => {
    expect(doc.openapi).toMatch(/^3\.1/);
    expect(doc.info.version).toBeTruthy();
  });

  it("covers exactly the routes implemented in server/app.ts", () => {
    expect(operationsOf(doc)).toEqual(routesOfServer());
  });

  it("gives every operation tags and a summary", () => {
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const method of METHODS) {
        const operation = item[method] as
          | { tags?: string[]; summary?: string }
          | undefined;
        if (!operation) continue;
        expect(operation.tags?.length, `${method} ${path}`).toBeTruthy();
        expect(operation.summary, `${method} ${path}`).toBeTruthy();
      }
    }
  });
});

describe("docs/openapi-plugin.yaml", () => {
  const doc = parseYaml(read("../docs/openapi-plugin.yaml")) as OpenApiDoc & {
    components: { schemas: Record<string, unknown> };
  };

  it("describes the mail slot and the plugin-events mouth", () => {
    // /events is the slot ouchi posts to; /api/plugin-events is
    // the one ouchi API whose contract this book owns (reports /
    // notify, 2026-12-17). Other ouchi APIs are not duplicated.
    expect(Object.keys(doc.paths)).toEqual([
      "/events",
      "/api/plugin-events",
    ]);
    expect(doc.paths["/events"].post).toBeTruthy();
    expect(doc.paths["/api/plugin-events"].post).toBeTruthy();
  });

  it("matches the wire fields the transport sends", () => {
    const transport = read("../server/plugins.ts");
    for (const field of ["apiBaseUrl", "bootId", "pluginId", "ouchi", "accepts"]) {
      expect(transport).toContain(field);
      expect(JSON.stringify(doc.components.schemas)).toContain(field);
    }
    expect(transport).toContain('type: "connect"');
    expect(transport).toContain('type: "tick"');
    const schemas = JSON.stringify(doc.components.schemas);
    for (const field of ['"tick"', '"at"', '"events"']) {
      expect(schemas).toContain(field);
    }
  });

  it("pins the join event constraints", () => {
    const join = doc.components.schemas.JoinEvent as {
      properties: Record<
        string,
        { maxLength?: number; properties?: Record<string, unknown> }
      >;
    };
    expect(join.properties.name.maxLength).toBe(100);
    expect(join.properties.description.maxLength).toBe(300);
    const settings = join.properties.settings.properties as Record<
      string,
      { minimum?: number; maximum?: number; pattern?: string }
    >;
    expect(settings.port.minimum).toBe(1);
    expect(settings.port.maximum).toBe(65535);
    expect(settings.path.pattern).toBe("^/");
  });
});
