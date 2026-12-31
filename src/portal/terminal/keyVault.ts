// Browser-side SSH key store (2026-12-26, experimental /
// removable with the built-in terminal).
//
// Keys are kept in OPFS (Origin Private File System), in
// ouchi-keys/keys.json under the portal origin. There is no
// passphrase unlock: protection is the browser profile and
// the origin boundary, and a future user-authentication
// layer is expected to take over the gate (2026-12-26
// decision). Nothing here talks to the ouchi server for
// storage: a private key leaves the browser only when a
// terminal session is created, into that session's
// disposable sandbox container.
//
// OPFS requires a secure context, so on a plain-HTTP LAN
// origin (http://192.168.x.x:3001) it is unavailable. There
// the same JSON falls back to localStorage so the feature
// keeps working; the storage boundary is the same origin
// either way.
//
// The previous passphrase-encrypted bundle
// (localStorage ouchi.keys.v1) cannot be read without its
// passphrase, so it is migrated once, explicitly, from the
// keys tab and then deleted.

export interface StoredKey {
  id: string;
  name: string;
  /** Derived from the private key on load/add; never entered
   * by the user and not persisted (2026-12-26 decision). */
  publicKey: string;
  fingerprint: string;
  isDefault?: boolean;
  privateKey: string;
}

interface KeysFile {
  format: "ouchi-keys/2";
  keys: Array<
    Omit<StoredKey, "publicKey" | "fingerprint"> &
      Partial<Pick<StoredKey, "publicKey" | "fingerprint">>
  >;
}

const OPFS_DIR = "ouchi-keys";
const OPFS_FILE = "keys.json";
const FALLBACK_KEY = "ouchi.keys.v2";
const LEGACY_KEY = "ouchi.keys.v1";

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function parseKeysFile(text: string): Promise<StoredKey[]> {
  const parsed = JSON.parse(text) as KeysFile;
  if (parsed.format !== "ouchi-keys/2" || !Array.isArray(parsed.keys)) {
    throw new Error("鍵ファイルの形式が違います");
  }
  const keys: StoredKey[] = [];
  for (const key of parsed.keys) {
    if (
      !key ||
      typeof key.id !== "string" ||
      typeof key.name !== "string" ||
      typeof key.privateKey !== "string"
    ) {
      continue;
    }
    // The public half is re-derived from the private key; a
    // stored copy from before this change is only a fallback
    // for a private key we cannot parse.
    let publicKey = typeof key.publicKey === "string" ? key.publicKey : "";
    try {
      publicKey = await derivePublicKey(key.privateKey, key.name);
    } catch {
      // Keep the legacy stored public key for display.
    }
    keys.push({
      id: key.id,
      name: key.name,
      publicKey,
      fingerprint: await fingerprintOf(publicKey),
      isDefault: key.isDefault,
      privateKey: key.privateKey,
    });
  }
  return keys;
}

async function opfsDirectory(
  create: boolean,
): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR, { create });
  } catch {
    return null;
  }
}

export async function loadKeys(): Promise<StoredKey[]> {
  const directory = await opfsDirectory(false);
  if (directory) {
    try {
      const handle = await directory.getFileHandle(OPFS_FILE);
      return await parseKeysFile(await (await handle.getFile()).text());
    } catch {
      return [];
    }
  }
  try {
    const text = window.localStorage.getItem(FALLBACK_KEY);
    if (text) return await parseKeysFile(text);
  } catch {
    // Corrupt or unavailable storage: start empty rather than
    // blocking the keys tab.
  }
  return [];
}

export async function saveKeys(keys: StoredKey[]): Promise<void> {
  // Persist only the private half; the public half and its
  // fingerprint are derived again on load.
  const stored = keys.map(({ publicKey: _public, fingerprint: _fp, ...rest }) => rest);
  const text = JSON.stringify({ format: "ouchi-keys/2", keys: stored } satisfies KeysFile);
  const directory = await opfsDirectory(true);
  if (directory) {
    const handle = await directory.getFileHandle(OPFS_FILE, {
      create: true,
    });
    const writable = await handle.createWritable();
    await writable.write(text);
    await writable.close();
    return;
  }
  window.localStorage.setItem(FALLBACK_KEY, text);
}

/** The default key's private half for a new terminal session,
 * or undefined when no key is stored. */
export function defaultPrivateKey(
  keys: StoredKey[],
): string | undefined {
  const key = keys.find((entry) => entry.isDefault) ?? keys[0];
  return key?.privateKey;
}

export async function addKey(
  keys: StoredKey[],
  name: string,
  privateKey: string,
): Promise<StoredKey[]> {
  const publicKey = await derivePublicKey(privateKey, name);
  const key: StoredKey = {
    id: crypto.randomUUID(),
    name,
    publicKey,
    fingerprint: await fingerprintOf(publicKey),
    isDefault: keys.length === 0,
    privateKey,
  };
  return [...keys, key];
}

export function removeKey(keys: StoredKey[], id: string): StoredKey[] {
  const next = keys.filter((key) => key.id !== id);
  if (next.length > 0 && !next.some((key) => key.isDefault)) {
    next[0] = { ...next[0], isDefault: true };
  }
  return next;
}

export function setDefaultKey(keys: StoredKey[], id: string): StoredKey[] {
  return keys.map((key) => ({ ...key, isDefault: key.id === id }));
}

/** SHA256 fingerprint of an OpenSSH public key line, in the
 * ssh-keygen -lf shape (without padding). */
export async function fingerprintOf(publicKey: string): Promise<string> {
  const blob = publicKey.trim().split(/\s+/)[1];
  if (!blob) return "";
  try {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      fromBase64(blob) as BufferSource,
    );
    return `SHA256:${toBase64(new Uint8Array(digest)).replace(/=+$/, "")}`;
  } catch {
    return "";
  }
}


// --- Deriving the public half --------------------------------
// The public key is never entered or stored: it is derived
// from the private key (2026-12-26 decision). OpenSSH private
// keys carry the public blob in the clear (even when the
// private section is encrypted), so that path is a parse, not
// cryptography. PEM keys go through WebCrypto / a minimal DER
// read for the SEC1 and PKCS#1 shapes ssh-keygen -m PEM makes.

function pemDecode(privateKey: string): { label: string; der: Uint8Array } {
  const match = privateKey.match(
    /-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/,
  );
  if (!match) throw new Error("秘密鍵の形式が分かりません");
  const body = match[2]
    .split("\n")
    .filter((line) => line.trim() && !line.includes(":"))
    .join("")
    .replace(/\s/g, "");
  try {
    return { label: match[1], der: fromBase64(body) };
  } catch {
    throw new Error("秘密鍵の形式が分かりません");
  }
}

class Reader {
  offset = 0;
  constructor(private bytes: Uint8Array) {}
  take(count: number): Uint8Array {
    if (this.offset + count > this.bytes.length) {
      throw new Error("秘密鍵の形式が分かりません");
    }
    const out = this.bytes.slice(this.offset, this.offset + count);
    this.offset += count;
    return out;
  }
  uint32(): number {
    return new DataView(this.take(4).buffer).getUint32(0);
  }
  string(): Uint8Array {
    return this.take(this.uint32());
  }
}

function publicLine(blob: Uint8Array, comment?: string): string {
  const algorithm = new TextDecoder().decode(new Reader(blob).string());
  if (!/^[a-z0-9@._-]+$/i.test(algorithm)) {
    throw new Error("秘密鍵の形式が分かりません");
  }
  return `${algorithm} ${toBase64(blob)}${comment ? ` ${comment}` : ""}`;
}

function deriveFromOpenSsh(der: Uint8Array, comment?: string): string {
  const magic = "openssh-key-v1\0";
  const reader = new Reader(der);
  if (new TextDecoder().decode(reader.take(magic.length)) !== magic) {
    throw new Error("秘密鍵の形式が分かりません");
  }
  reader.string(); // cipher
  reader.string(); // kdf
  reader.string(); // kdf options
  if (reader.uint32() < 1) throw new Error("秘密鍵の形式が分かりません");
  return publicLine(reader.string(), comment);
}

// Minimal DER walk for SEC1 (EC) and PKCS#1 (RSA) PEM keys.
interface DerNode {
  tag: number;
  content: Uint8Array;
  children: DerNode[];
}

function derRead(bytes: Uint8Array, offset: number): [DerNode, number] {
  if (offset + 2 > bytes.length) throw new Error("秘密鍵の形式が分かりません");
  const tag = bytes[offset];
  let length = bytes[offset + 1];
  let cursor = offset + 2;
  if (length & 0x80) {
    const count = length & 0x7f;
    if (count === 0 || count > 4 || cursor + count > bytes.length) {
      throw new Error("秘密鍵の形式が分かりません");
    }
    length = 0;
    for (let index = 0; index < count; index += 1) {
      length = length * 256 + bytes[cursor + index];
    }
    cursor += count;
  }
  if (cursor + length > bytes.length) {
    throw new Error("秘密鍵の形式が分かりません");
  }
  const content = bytes.slice(cursor, cursor + length);
  const children: DerNode[] = [];
  if (tag === 0x30 || (tag >= 0xa0 && tag <= 0xa3)) {
    let inner = 0;
    while (inner < content.length) {
      const [child, next] = derRead(content, inner);
      children.push(child);
      inner = next;
    }
  }
  return [{ tag, content, children }, cursor + length];
}

const EC_CURVES: Record<string, { algorithm: string; curve: string }> = {
  // OID content bytes (1.2.840.10045.3.1.7 / 1.3.132.0.34 / .35)
  "2a8648ce3d030107": { algorithm: "ecdsa-sha2-nistp256", curve: "nistp256" },
  "2b81040022": { algorithm: "ecdsa-sha2-nistp384", curve: "nistp384" },
  "2b81040023": { algorithm: "ecdsa-sha2-nistp521", curve: "nistp521" },
};

function hex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function ecdsaLine(
  algorithm: string,
  curve: string,
  point: Uint8Array,
  comment?: string,
): string {
  const encode = (value: string) => new TextEncoder().encode(value);
  return publicLine(
    concat([
      sshString(encode(algorithm)),
      sshString(encode(curve)),
      sshString(point),
    ]),
    comment,
  );
}

function deriveFromPem(label: string, der: Uint8Array, comment?: string): string {
  const [root] = derRead(der, 0);
  if (label === "EC PRIVATE KEY") {
    const curveNode = root.children.find((child) => child.tag === 0xa0)
      ?.children[0];
    const publicNode = root.children.find((child) => child.tag === 0xa1)
      ?.children[0];
    const curve = curveNode && EC_CURVES[hex(curveNode.content)];
    // BIT STRING content starts with the unused-bits byte.
    if (!curve || !publicNode || publicNode.content[0] !== 0) {
      throw new Error("秘密鍵から公開鍵を導出できませんでした");
    }
    return ecdsaLine(
      curve.algorithm,
      curve.curve,
      publicNode.content.slice(1),
      comment,
    );
  }
  if (label === "RSA PRIVATE KEY") {
    // SEQUENCE of version, n, e, ...
    const [, modulus, exponent] = root.children;
    if (!modulus || !exponent) {
      throw new Error("秘密鍵から公開鍵を導出できませんでした");
    }
    return publicLine(
      concat([
        sshString(new TextEncoder().encode("ssh-rsa")),
        sshMpint(exponent.content),
        sshMpint(modulus.content),
      ]),
      comment,
    );
  }
  throw new Error("秘密鍵から公開鍵を導出できませんでした");
}

function fromBase64Url(value: string): Uint8Array {
  return fromBase64(
    value.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (value.length % 4)) % 4),
  );
}

async function deriveFromPkcs8(der: Uint8Array, comment?: string): Promise<string> {
  const attempts: Array<{
    algorithm: AlgorithmIdentifier | EcKeyImportParams | RsaHashedImportParams;
    usages: KeyUsage[];
    line: (jwk: JsonWebKey) => string;
  }> = [
    {
      algorithm: { name: "ECDSA", namedCurve: "P-256" },
      usages: ["sign"],
      line: (jwk) => jwkEcdsaLine(jwk, comment),
    },
    {
      algorithm: { name: "ECDSA", namedCurve: "P-384" },
      usages: ["sign"],
      line: (jwk) => jwkEcdsaLine(jwk, comment),
    },
    {
      algorithm: { name: "ECDSA", namedCurve: "P-521" },
      usages: ["sign"],
      line: (jwk) => jwkEcdsaLine(jwk, comment),
    },
    {
      algorithm: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      usages: ["sign"],
      line: (jwk) =>
        publicLine(
          concat([
            sshString(new TextEncoder().encode("ssh-rsa")),
            sshMpint(fromBase64Url(jwk.e!)),
            sshMpint(fromBase64Url(jwk.n!)),
          ]),
          comment,
        ),
    },
    {
      algorithm: { name: "Ed25519" },
      usages: ["sign"],
      line: (jwk) =>
        publicLine(
          concat([
            sshString(new TextEncoder().encode("ssh-ed25519")),
            sshString(fromBase64Url(jwk.x!)),
          ]),
          comment,
        ),
    },
  ];
  for (const attempt of attempts) {
    try {
      const key = await crypto.subtle.importKey(
        "pkcs8",
        der as BufferSource,
        attempt.algorithm,
        true,
        attempt.usages,
      );
      return attempt.line(await crypto.subtle.exportKey("jwk", key));
    } catch {
      // Not this key type; try the next.
    }
  }
  throw new Error("秘密鍵から公開鍵を導出できませんでした");
}

function jwkEcdsaLine(jwk: JsonWebKey, comment?: string): string {
  const sizes: Record<string, number> = { "P-256": 32, "P-384": 48, "P-521": 66 };
  const size = sizes[jwk.crv ?? ""];
  if (!size || !jwk.x || !jwk.y) {
    throw new Error("秘密鍵から公開鍵を導出できませんでした");
  }
  const pad = (value: string) => {
    const bytes = fromBase64Url(value);
    if (bytes.length >= size) return bytes;
    const padded = new Uint8Array(size);
    padded.set(bytes, size - bytes.length);
    return padded;
  };
  const curve = `nistp${jwk.crv!.slice(2)}`;
  return ecdsaLine(
    `ecdsa-sha2-${curve}`,
    curve,
    concat([new Uint8Array([4]), pad(jwk.x), pad(jwk.y)]),
    comment,
  );
}

/** The OpenSSH public key line for a private key, derived
 * from the private half alone. Throws when the key cannot be
 * parsed (including passphrase-encrypted PEM). */
export async function derivePublicKey(
  privateKey: string,
  comment?: string,
): Promise<string> {
  const { label, der } = pemDecode(privateKey);
  if (label === "OPENSSH PRIVATE KEY") {
    return deriveFromOpenSsh(der, comment);
  }
  if (label === "PRIVATE KEY") {
    return deriveFromPkcs8(der, comment);
  }
  if (label === "ENCRYPTED PRIVATE KEY") {
    throw new Error("暗号化された秘密鍵からは公開鍵を導出できません");
  }
  return deriveFromPem(label, der, comment);
}

// --- Legacy passphrase bundle (migration only) ---------------

interface LegacyVaultFile {
  format: "ouchi-keys/1";
  kdf: { iterations: number; salt: string };
  cipher: { iv: string };
  keys: Array<{
    id: string;
    name: string;
    publicKey: string;
    fingerprint: string;
    isDefault?: boolean;
  }>;
  payload: string;
}

function loadLegacyVault(): LegacyVaultFile | null {
  try {
    const text = window.localStorage.getItem(LEGACY_KEY);
    if (!text) return null;
    const parsed = JSON.parse(text) as LegacyVaultFile;
    if (parsed.format !== "ouchi-keys/1" || !Array.isArray(parsed.keys)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** Keys still sitting in the old encrypted bundle. An empty
 * bundle is dropped on sight. */
export function legacyKeyCount(): number {
  const legacy = loadLegacyVault();
  if (!legacy) return 0;
  if (legacy.keys.length === 0) {
    window.localStorage.removeItem(LEGACY_KEY);
    return 0;
  }
  return legacy.keys.length;
}

/** One-time migration: decrypt the old bundle with its
 * passphrase, merge into the current keys, delete the old
 * bundle. Throws when the passphrase is wrong. */
export async function migrateLegacyKeys(
  keys: StoredKey[],
  passphrase: string,
): Promise<StoredKey[]> {
  const legacy = loadLegacyVault();
  if (!legacy) return keys;
  const material = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: fromBase64(legacy.kdf.salt) as BufferSource,
      iterations: legacy.kdf.iterations,
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  let plaintext: ArrayBuffer;
  try {
    plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: fromBase64(legacy.cipher.iv) as BufferSource },
      key,
      fromBase64(legacy.payload) as BufferSource,
    );
  } catch {
    throw new Error("パスフレーズが違います");
  }
  const parsed = JSON.parse(new TextDecoder().decode(plaintext)) as {
    keys: Array<{ id: string; privateKey: string }>;
  };
  const privateKeys = new Map(
    parsed.keys.map((entry) => [entry.id, entry.privateKey]),
  );
  const known = new Set(keys.map((entry) => entry.id));
  const migrated: StoredKey[] = [];
  for (const meta of legacy.keys) {
    if (known.has(meta.id) || !privateKeys.has(meta.id)) continue;
    const privateKey = privateKeys.get(meta.id)!;
    let publicKey = meta.publicKey;
    try {
      publicKey = await derivePublicKey(privateKey, meta.name);
    } catch {
      // Keep the legacy stored public key for display.
    }
    migrated.push({
      id: meta.id,
      name: meta.name,
      publicKey,
      fingerprint: await fingerprintOf(publicKey),
      isDefault: keys.length === 0 ? meta.isDefault : false,
      privateKey,
    });
  }
  const next = [...keys, ...migrated];
  if (next.length > 0 && !next.some((entry) => entry.isDefault)) {
    next[0] = { ...next[0], isDefault: true };
  }
  await saveKeys(next);
  window.localStorage.removeItem(LEGACY_KEY);
  return next;
}

// --- OpenSSH key generation (ECDSA P-256) --------------------
// WebCrypto generates the pair; the OpenSSH wire encoding
// (openssh-key-v1, unencrypted) is assembled here so the
// private half can be injected into the sandbox as-is and the
// public half registered on targets. Imported keys (e.g.
// ed25519 from ssh-keygen) are pasted in as text instead.

function sshString(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + bytes.length);
  new DataView(out.buffer).setUint32(0, bytes.length);
  out.set(bytes, 4);
  return out;
}

function sshMpint(bytes: Uint8Array): Uint8Array {
  let value = bytes;
  while (value.length > 1 && value[0] === 0 && (value[1] & 0x80) === 0) {
    value = value.slice(1);
  }
  if (value[0] & 0x80) {
    const padded = new Uint8Array(value.length + 1);
    padded.set(value, 1);
    value = padded;
  }
  return sshString(value);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const text = (value: string) => new TextEncoder().encode(value);

export async function generateKeyPair(comment: string): Promise<{
  privateKey: string;
  publicKey: string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const decodeCoordinate = (value: string) => {
    const bytes = fromBase64(
      value.replace(/-/g, "+").replace(/_/g, "/") +
        "=".repeat((4 - (value.length % 4)) % 4),
    );
    // P-256 coordinates are fixed 32-byte values in the
    // OpenSSH encoding; JWK may omit leading zero bytes.
    if (bytes.length >= 32) return bytes;
    const padded = new Uint8Array(32);
    padded.set(bytes, 32 - bytes.length);
    return padded;
  };
  const x = decodeCoordinate(jwk.x!);
  const y = decodeCoordinate(jwk.y!);
  const d = decodeCoordinate(jwk.d!);
  const point = concat([new Uint8Array([4]), x, y]);
  const algorithm = "ecdsa-sha2-nistp256";
  const publicBlob = concat([
    sshString(text(algorithm)),
    sshString(text("nistp256")),
    sshString(point),
  ]);
  const publicKey = `${algorithm} ${toBase64(publicBlob)} ${comment}`;
  const check = crypto.getRandomValues(new Uint8Array(4));
  let privateSection = concat([
    check,
    check,
    sshString(text(algorithm)),
    sshString(text("nistp256")),
    sshString(point),
    sshMpint(d),
    sshString(text(comment)),
  ]);
  const paddingLength = (8 - (privateSection.length % 8)) % 8;
  const padding = new Uint8Array(paddingLength);
  for (let index = 0; index < paddingLength; index += 1) {
    padding[index] = index + 1;
  }
  privateSection = concat([privateSection, padding]);
  const blob = concat([
    text("openssh-key-v1\0"),
    sshString(text("none")),
    sshString(text("none")),
    sshString(new Uint8Array(0)),
    new Uint8Array([0, 0, 0, 1]),
    sshString(publicBlob),
    sshString(privateSection),
  ]);
  const body = toBase64(blob).replace(/(.{70})/g, "$1\n");
  const privateKey =
    `-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\n` +
    "-----END OPENSSH PRIVATE KEY-----\n";
  return { privateKey, publicKey };
}


/** Delete browser-held keys after they have been imported
 * into ouchi (2026-12-28 key move). */
export async function clearBrowserKeys(): Promise<void> {
  const directory = await opfsDirectory(false);
  if (directory) {
    try { await directory.removeEntry(OPFS_FILE); } catch {}
  }
  try {
    window.localStorage.removeItem(FALLBACK_KEY);
    window.localStorage.removeItem(LEGACY_KEY);
  } catch {}
}
