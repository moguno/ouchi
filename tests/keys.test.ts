// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import { KeyStore } from "../server/keys";

describe("server-held keys", () => {
  it("generates, lists without private keys, defaults per purpose, agent loads monitor", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ouchi-keys-"));
    const store = new KeyStore(join(dir, "keys"), join(dir, "agent"));
    try {
      const monitor = await store.add({ name: "監視用", purpose: "monitor" });
      const terminal = await store.add({ name: "対話用", purpose: "terminal" });
      expect(monitor.publicKey).toMatch(/^ssh-ed25519 /);
      expect(monitor.isDefault).toBe(true);
      expect(store.defaultFor("terminal")?.id).toBe(terminal.id);
      expect(statSync(join(dir, "keys", `${monitor.id}.key`)).mode & 0o777).toBe(0o600);
      // Idempotent re-import of the same key.
      const again = await store.add({
        name: "監視用",
        purpose: "monitor",
        privateKey: store.privateKey(monitor.id),
      });
      expect(again.id).toBe(monitor.id);
      await store.startAgent();
      const listed = execFileSync("ssh-add", ["-l"], {
        encoding: "utf8",
        env: { ...process.env, SSH_AUTH_SOCK: store.agentSocket },
      });
      expect(listed).toContain(monitor.fingerprint);
      expect(listed).not.toContain(terminal.fingerprint);

      const database = new PortalDatabase({ filename: ":memory:" });
      const app = createApp(database, { keyStore: store });
      const response = await app.request("/api/keys");
      const body = await response.json();
      expect(JSON.stringify(body)).not.toContain("PRIVATE KEY");
      expect(body.keys).toHaveLength(2);
      database.close();
    } finally {
      store.stopAgent();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
