// Self-signed HTTPS for the portal (2026-12-26, user decision:
// a browser warning is acceptable).
//
// Why: OPFS (the browser-side SSH key vault) and the async
// Clipboard API only exist in secure contexts. Plain HTTP on a
// LAN address is not one, so the key vault fell back to
// localStorage and terminal paste fell back to the browser's
// native handling. Serving the same app over HTTPS as well —
// HTTP stays for plugins, MCP/pochi fallbacks and old
// bookmarks — makes the LAN origin a secure context once the
// user clicks through the self-signed warning.
//
// The certificate is generated here instead of shelling out to
// openssl (not in the runtime image) or adding a dependency:
// a minimal X.509 v3 encoder for one ECDSA P-256 self-signed
// server certificate. It is persisted next to the ledger
// database (the ouchi-data volume in compose) so the
// fingerprint — and the browser's click-through exception —
// survives restarts. Users who have a real certificate can
// point OUCHI_TLS_CERT / OUCHI_TLS_KEY at it instead.

import {
  createHash,
  createPublicKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  X509Certificate,
} from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

/** Default HTTPS port (HTTP stays on PORT, default 3000). */
export const DEFAULT_HTTPS_PORT = 3443;

/** Regenerate when the stored certificate expires within this. */
const RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;
/** Certificate lifetime. Long enough to not churn the browser
 * exception, short enough to stay inside common validity caps. */
const VALIDITY_DAYS = 825;

export interface TlsMaterial {
  cert: string;
  key: string;
  /** True when a fresh self-signed pair was generated. */
  generated: boolean;
  /** SHA-256 fingerprint of the certificate, for log output. */
  fingerprint: string;
}

/**
 * HTTPS port from the environment: unset means the default,
 * "0" / "off" disables HTTPS, anything else must be a port.
 */
export function resolveHttpsPort(
  value: string | undefined,
): number | null {
  if (value === undefined || value === "") return DEFAULT_HTTPS_PORT;
  if (value === "0" || value.toLowerCase() === "off") return null;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`OUCHI_HTTPS_PORT が不正です: ${value}`);
  }
  return port;
}

/** Directory the self-signed pair lives in: next to the DB. */
export function defaultTlsDir(databasePath: string): string {
  return join(dirname(resolve(databasePath)), "tls");
}

/**
 * Load the TLS material to serve with. Explicit cert/key paths
 * win; otherwise the persisted self-signed pair in `tlsDir` is
 * reused, and (re)generated when missing, unreadable, mismatched
 * or close to expiry.
 */
export function loadTlsMaterial(options: {
  tlsDir: string;
  certPath?: string;
  keyPath?: string;
  now?: Date;
}): TlsMaterial {
  const { certPath, keyPath } = options;
  if (certPath || keyPath) {
    if (!certPath || !keyPath) {
      throw new Error(
        "OUCHI_TLS_CERT と OUCHI_TLS_KEY は両方指定してください",
      );
    }
    const cert = readFileSync(certPath, "utf8");
    const key = readFileSync(keyPath, "utf8");
    return {
      cert,
      key,
      generated: false,
      fingerprint: new X509Certificate(cert).fingerprint256,
    };
  }

  const now = options.now ?? new Date();
  const storedCertPath = join(options.tlsDir, "cert.pem");
  const storedKeyPath = join(options.tlsDir, "key.pem");
  if (existsSync(storedCertPath) && existsSync(storedKeyPath)) {
    try {
      const cert = readFileSync(storedCertPath, "utf8");
      const key = readFileSync(storedKeyPath, "utf8");
      const parsed = new X509Certificate(cert);
      const expiresAt = new Date(parsed.validTo).getTime();
      const keyMatches =
        createPublicKey(key)
          .export({ type: "spki", format: "der" })
          .equals(
            parsed.publicKey.export({ type: "spki", format: "der" }),
          );
      if (keyMatches && expiresAt - now.getTime() > RENEW_BEFORE_MS) {
        return {
          cert,
          key,
          generated: false,
          fingerprint: parsed.fingerprint256,
        };
      }
    } catch {
      // Unreadable or mismatched pair: fall through and
      // regenerate. The identity is self-signed and disposable;
      // the browser will ask once more.
    }
  }

  const material = generateSelfSigned(now);
  mkdirSync(options.tlsDir, { recursive: true, mode: 0o700 });
  writeAtomically(storedKeyPath, material.key, 0o600);
  writeAtomically(storedCertPath, material.cert, 0o644);
  return { ...material, generated: true };
}

function writeAtomically(path: string, content: string, mode: number) {
  const temporary = `${path}.tmp-${process.pid}`;
  writeFileSync(temporary, content, { mode });
  chmodSync(temporary, mode);
  renameSync(temporary, path);
}

// --- Minimal X.509 v3 encoder (ECDSA P-256, SHA-256) ---

function lengthBytes(length: number): Buffer {
  if (length < 0x80) return Buffer.from([length]);
  const bytes: number[] = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest & 0xff);
    rest >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function tlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), lengthBytes(content.length), content]);
}

function sequence(...parts: Buffer[]): Buffer {
  return tlv(0x30, Buffer.concat(parts));
}

function set(...parts: Buffer[]): Buffer {
  return tlv(0x31, Buffer.concat(parts));
}

function integer(bytes: Buffer): Buffer {
  const trimmed =
    bytes.length > 1 && bytes[0] === 0 && (bytes[1] & 0x80) === 0
      ? bytes.subarray(1)
      : bytes;
  const positive =
    trimmed[0] & 0x80 ? Buffer.concat([Buffer.from([0]), trimmed]) : trimmed;
  return tlv(0x02, positive);
}

function oid(arcs: number[]): Buffer {
  const body = [arcs[0] * 40 + arcs[1]];
  for (const arc of arcs.slice(2)) {
    const encoded = [arc & 0x7f];
    let rest = arc >> 7;
    while (rest > 0) {
      encoded.unshift(0x80 | (rest & 0x7f));
      rest >>= 7;
    }
    body.push(...encoded);
  }
  return tlv(0x06, Buffer.from(body));
}

function utf8String(value: string): Buffer {
  return tlv(0x0c, Buffer.from(value, "utf8"));
}

function octetString(content: Buffer): Buffer {
  return tlv(0x04, content);
}

function bitString(content: Buffer, unusedBits = 0): Buffer {
  return tlv(0x03, Buffer.concat([Buffer.from([unusedBits]), content]));
}

function booleanTrue(): Buffer {
  return tlv(0x01, Buffer.from([0xff]));
}

/** [n] EXPLICIT: constructed context tag wrapping the content. */
function explicit(tagNumber: number, content: Buffer): Buffer {
  return tlv(0xa0 + tagNumber, content);
}

/** [n] primitive context tag (GeneralName dNSName / iPAddress). */
function implicitPrimitive(tagNumber: number, content: Buffer): Buffer {
  return tlv(0x80 + tagNumber, content);
}

function generalizedTime(date: Date): Buffer {
  const pad = (value: number) => String(value).padStart(2, "0");
  const text =
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return tlv(0x18, Buffer.from(text, "ascii"));
}

function name(commonName: string): Buffer {
  return sequence(set(sequence(oid([2, 5, 4, 3]), utf8String(commonName))));
}

function extension(
  arcs: number[],
  value: Buffer,
  critical = false,
): Buffer {
  return sequence(
    oid(arcs),
    ...(critical ? [booleanTrue()] : []),
    octetString(value),
  );
}

function pem(label: string, der: Buffer): string {
  const base64 = der.toString("base64");
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

export function generateSelfSigned(now = new Date()): TlsMaterial {
  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  });
  const spki = publicKey.export({ type: "spki", format: "der" });
  // ecdsa-with-SHA256, no parameters.
  const signatureAlgorithm = sequence(oid([1, 2, 840, 10045, 4, 3, 2]));
  const subject = name("ouchi.local");
  const notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const notAfter = new Date(
    now.getTime() + VALIDITY_DAYS * 24 * 60 * 60 * 1000,
  );
  const subjectKeyId = createHash("sha1")
    .update(spki)
    .digest();
  const extensions = sequence(
    // basicConstraints: cA defaults to false (empty sequence).
    extension([2, 5, 29, 19], sequence(), true),
    // keyUsage: digitalSignature only (TLS ECDHE_ECDSA).
    extension(
      [2, 5, 29, 15],
      bitString(Buffer.from([0x80]), 7),
      true,
    ),
    // extKeyUsage: serverAuth.
    extension(
      [2, 5, 29, 37],
      sequence(oid([1, 3, 6, 1, 5, 5, 7, 3, 1])),
    ),
    // subjectAltName: the names a LAN user plausibly types.
    // A LAN IP cannot be known here; the self-signed warning
    // covers it either way.
    extension(
      [2, 5, 29, 17],
      sequence(
        implicitPrimitive(2, Buffer.from("localhost", "ascii")),
        implicitPrimitive(2, Buffer.from("ouchi.local", "ascii")),
        implicitPrimitive(7, Buffer.from([127, 0, 0, 1])),
        implicitPrimitive(
          7,
          Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
        ),
      ),
    ),
    extension([2, 5, 29, 14], octetString(subjectKeyId)),
  );
  const tbs = sequence(
    explicit(0, integer(Buffer.from([2]))), // version v3
    integer(randomBytes(16)), // serial
    signatureAlgorithm,
    subject, // issuer = subject (self-signed)
    sequence(generalizedTime(notBefore), generalizedTime(notAfter)),
    subject,
    spki,
    explicit(3, extensions),
  );
  const signature = cryptoSign("sha256", tbs, privateKey);
  const certificate = sequence(
    tbs,
    signatureAlgorithm,
    bitString(signature),
  );
  const cert = pem("CERTIFICATE", certificate);
  const key = privateKey.export({ type: "pkcs8", format: "pem" }) as string;
  return {
    cert,
    key,
    generated: true,
    fingerprint: new X509Certificate(cert).fingerprint256,
  };
}

