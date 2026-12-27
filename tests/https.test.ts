import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:https";
import { request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultTlsDir,
  generateSelfSigned,
  loadTlsMaterial,
  resolveHttpsPort,
} from "../server/tls";

describe("resolveHttpsPort", () => {
  it("defaults to 3443 and can be disabled", () => {
    expect(resolveHttpsPort(undefined)).toBe(3443);
    expect(resolveHttpsPort("")).toBe(3443);
    expect(resolveHttpsPort("0")).toBeNull();
    expect(resolveHttpsPort("off")).toBeNull();
    expect(resolveHttpsPort("8443")).toBe(8443);
  });

  it("rejects invalid ports", () => {
    expect(() => resolveHttpsPort("https")).toThrow();
    expect(() => resolveHttpsPort("70000")).toThrow();
    expect(() => resolveHttpsPort("-1")).toThrow();
  });
});

describe("generateSelfSigned", () => {
  it("produces a verifiable self-signed server certificate", () => {
    const material = generateSelfSigned(new Date("2026-12-26T00:00:00Z"));
    const cert = new X509Certificate(material.cert);
    expect(cert.subject).toContain("CN=ouchi.local");
    expect(cert.issuer).toBe(cert.subject);
    expect(cert.verify(cert.publicKey)).toBe(true);
    expect(cert.subjectAltName).toContain("DNS:localhost");
    expect(cert.subjectAltName).toContain("DNS:ouchi.local");
    expect(cert.subjectAltName).toContain("IP Address:127.0.0.1");
    expect(new Date(cert.validTo).getTime()).toBeGreaterThan(
      new Date("2028-01-01T00:00:00Z").getTime(),
    );
    expect(material.fingerprint).toBe(cert.fingerprint256);
  });

  it("serves HTTPS with the generated pair", async () => {
    const material = generateSelfSigned();
    const server = createServer(
      { cert: material.cert, key: material.key },
      (_req, res) => res.end("ok"),
    );
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("no port");
      const body = await new Promise<string>((resolve, reject) => {
        request(
          {
            host: "127.0.0.1",
            port: address.port,
            path: "/",
            rejectUnauthorized: false,
          },
          (res) => {
            let data = "";
            res.on("data", (chunk) => (data += chunk));
            res.on("end", () => resolve(data));
          },
        )
          .on("error", reject)
          .end();
      });
      expect(body).toBe("ok");
    } finally {
      server.close();
    }
  });
});

describe("loadTlsMaterial", () => {
  it("persists the pair next to the database and reuses it", () => {
    const dir = mkdtempSync(join(tmpdir(), "ouchi-tls-"));
    const tlsDir = defaultTlsDir(join(dir, "ouchi.sqlite"));
    expect(tlsDir).toBe(join(dir, "tls"));

    const first = loadTlsMaterial({ tlsDir });
    expect(first.generated).toBe(true);
    expect(statSync(join(tlsDir, "key.pem")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(tlsDir, "cert.pem"), "utf8")).toBe(first.cert);

    const second = loadTlsMaterial({ tlsDir });
    expect(second.generated).toBe(false);
    expect(second.cert).toBe(first.cert);
    expect(second.fingerprint).toBe(first.fingerprint);
  });

  it("regenerates a corrupt or mismatched pair", () => {
    const dir = mkdtempSync(join(tmpdir(), "ouchi-tls-"));
    const first = loadTlsMaterial({ tlsDir: dir });
    writeFileSync(join(dir, "key.pem"), generateSelfSigned().key);
    const second = loadTlsMaterial({ tlsDir: dir });
    expect(second.generated).toBe(true);
    expect(second.cert).not.toBe(first.cert);
  });

  it("uses an explicitly supplied pair and requires both paths", () => {
    const dir = mkdtempSync(join(tmpdir(), "ouchi-tls-"));
    const material = generateSelfSigned();
    const certPath = join(dir, "custom.crt");
    const keyPath = join(dir, "custom.key");
    writeFileSync(certPath, material.cert);
    writeFileSync(keyPath, material.key);
    const loaded = loadTlsMaterial({ tlsDir: dir, certPath, keyPath });
    expect(loaded.generated).toBe(false);
    expect(loaded.cert).toBe(material.cert);
    expect(() => loadTlsMaterial({ tlsDir: dir, certPath })).toThrow();
  });
});
