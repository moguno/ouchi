// ouchi-held SSH keys (2026-12-28): private keys live in a
// dedicated directory (OUCHI_KEYS_DIR, a compose volume),
// never in the ledger DB/YAML. Metadata (name, purpose,
// public key, fingerprint, default) is keys.json beside the
// private files (0600). Plugins never read the files: pochi
// gets an ssh-agent Unix socket (OUCHI_SSH_AGENT_DIR, a
// volume shared only with pochi) holding the default monitor
// key, so it can ask for signatures but cannot copy the key.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type KeyPurpose = "monitor" | "terminal" | "plugin";
export const KEY_PURPOSES: KeyPurpose[] = ["monitor", "terminal", "plugin"];

export interface KeyRecord {
  id: string;
  name: string;
  purpose: KeyPurpose;
  publicKey: string;
  fingerprint: string;
  isDefault: boolean;
  createdAt: string;
}

interface KeysFile {
  format: "ouchi-server-keys/1";
  keys: KeyRecord[];
}

export function fingerprintOf(publicKey: string): string {
  const blob = publicKey.trim().split(/\s+/)[1];
  if (!blob) return "";
  const digest = createHash("sha256")
    .update(Buffer.from(blob, "base64"))
    .digest("base64")
    .replace(/=+$/, "");
  return `SHA256:${digest}`;
}

export class KeyStore {
  readonly dir: string;
  private records: KeyRecord[] = [];
  private agent: ChildProcess | null = null;
  readonly agentDir: string;
  readonly agentSocket: string;

  constructor(dir?: string, agentDir?: string) {
    this.dir = resolve(
      dir ?? process.env.OUCHI_KEYS_DIR ?? join(process.cwd(), "data", "keys"),
    );
    this.agentDir = resolve(
      agentDir ??
        process.env.OUCHI_SSH_AGENT_DIR ??
        join(this.dir, "agent"),
    );
    this.agentSocket = join(this.agentDir, "pochi.sock");
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(this.dir, 0o700);
    } catch {}
    const file = join(this.dir, "keys.json");
    if (existsSync(file)) {
      try {
        const parsed = JSON.parse(readFileSync(file, "utf8")) as KeysFile;
        if (parsed.format === "ouchi-server-keys/1" && Array.isArray(parsed.keys)) {
          this.records = parsed.keys.filter(
            (k) => k && typeof k.id === "string" && existsSync(this.privatePath(k.id)),
          );
        }
      } catch {
        this.records = [];
      }
    }
  }

  private privatePath(id: string) {
    return join(this.dir, `${id}.key`);
  }

  private persist() {
    const file = join(this.dir, "keys.json");
    const tmp = `${file}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ format: "ouchi-server-keys/1", keys: this.records } satisfies KeysFile, null, 2),
      { mode: 0o600 },
    );
    renameSync(tmp, file);
  }

  list(): KeyRecord[] {
    return this.records.map((k) => ({ ...k }));
  }

  get(id: string): KeyRecord | undefined {
    return this.records.find((k) => k.id === id);
  }

  defaultFor(purpose: KeyPurpose): KeyRecord | undefined {
    return (
      this.records.find((k) => k.purpose === purpose && k.isDefault) ??
      this.records.find((k) => k.purpose === purpose)
    );
  }

  privateKey(id: string): string | undefined {
    if (!this.get(id)) return undefined;
    try {
      return readFileSync(this.privatePath(id), "utf8");
    } catch {
      return undefined;
    }
  }

  /** Validate a private key and derive its public half via
   * ssh-keygen (passphrase keys are rejected: unattended use). */
  private async publicKeyFor(privateKey: string, name: string): Promise<string> {
    const tmp = join(this.dir, `.check-${randomUUID()}.key`);
    writeFileSync(tmp, privateKey.endsWith("\n") ? privateKey : `${privateKey}\n`, { mode: 0o600 });
    try {
      const { stdout } = await execFileAsync("ssh-keygen", ["-y", "-P", "", "-f", tmp], {
        timeout: 10000,
      });
      const pub = stdout.trim();
      if (!pub.includes(" ")) throw new Error("秘密鍵の形式が分かりません");
      return `${pub} ${name}`;
    } catch (error) {
      throw new Error(
        `秘密鍵を取り込めません（パスフレーズ付きは不可）: ${error instanceof Error ? error.message.split("\n")[0] : error}`,
      );
    } finally {
      rmSync(tmp, { force: true });
    }
  }

  async add(input: {
    name: string;
    purpose: KeyPurpose;
    privateKey?: string;
  }): Promise<KeyRecord> {
    const name = input.name.trim();
    if (!name || name.length > 100) throw new Error("名前が不正です");
    if (!KEY_PURPOSES.includes(input.purpose)) throw new Error("用途が不正です");
    const id = randomUUID();
    let privateKey = input.privateKey;
    if (!privateKey) {
      // Generate ed25519 with ssh-keygen (OpenSSH format).
      const tmp = join(this.dir, `.gen-${id}`);
      try {
        await execFileAsync(
          "ssh-keygen",
          ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", tmp],
          { timeout: 10000 },
        );
        privateKey = readFileSync(tmp, "utf8");
      } finally {
        rmSync(tmp, { force: true });
        rmSync(`${tmp}.pub`, { force: true });
      }
    }
    if (privateKey.length > 16384 || !privateKey.includes("PRIVATE KEY-----")) {
      throw new Error("秘密鍵が不正です");
    }
    const publicKey = await this.publicKeyFor(privateKey, name);
    // Same public key already held: return it (idempotent
    // migration from pochi / browser).
    const existing = this.records.find(
      (k) => k.fingerprint === fingerprintOf(publicKey),
    );
    if (existing) {
      if (existing.purpose !== input.purpose) {
        // Keep the original purpose; caller learns the record.
      }
      return { ...existing };
    }
    const record: KeyRecord = {
      id,
      name,
      purpose: input.purpose,
      publicKey,
      fingerprint: fingerprintOf(publicKey),
      isDefault: !this.records.some((k) => k.purpose === input.purpose),
      createdAt: new Date().toISOString(),
    };
    writeFileSync(this.privatePath(id), privateKey.endsWith("\n") ? privateKey : `${privateKey}\n`, {
      mode: 0o600,
    });
    this.records.push(record);
    this.persist();
    void this.reloadAgent();
    return { ...record };
  }

  remove(id: string): boolean {
    const record = this.get(id);
    if (!record) return false;
    this.records = this.records.filter((k) => k.id !== id);
    if (record.isDefault) {
      const next = this.records.find((k) => k.purpose === record.purpose);
      if (next) next.isDefault = true;
    }
    rmSync(this.privatePath(id), { force: true });
    this.persist();
    void this.reloadAgent();
    return true;
  }

  update(id: string, patch: { purpose?: KeyPurpose; isDefault?: boolean; name?: string }): KeyRecord | undefined {
    const record = this.get(id);
    if (!record) return undefined;
    if (patch.name?.trim()) record.name = patch.name.trim();
    if (patch.purpose && KEY_PURPOSES.includes(patch.purpose)) {
      record.purpose = patch.purpose;
      record.isDefault = false;
    }
    if (patch.isDefault) {
      for (const k of this.records) {
        if (k.purpose === record.purpose) k.isDefault = k.id === id;
      }
    } else if (!this.records.some((k) => k.purpose === record.purpose && k.isDefault)) {
      record.isDefault = true;
    }
    this.persist();
    void this.reloadAgent();
    return { ...record };
  }

  /** Start (once) the ssh-agent serving pochi's socket and
   * load the default monitor key. Failure only disables the
   * agent; the portal keeps serving. */
  async startAgent(): Promise<void> {
    if (this.agent) return;
    try {
      mkdirSync(this.agentDir, { recursive: true, mode: 0o700 });
      rmSync(this.agentSocket, { force: true });
      const child = spawn("ssh-agent", ["-D", "-a", this.agentSocket], {
        stdio: "ignore",
      });
      child.on("error", () => {
        this.agent = null;
      });
      child.on("exit", () => {
        if (this.agent === child) this.agent = null;
      });
      this.agent = child;
      // Wait briefly for the socket.
      for (let i = 0; i < 50 && !existsSync(this.agentSocket); i++) {
        await new Promise((r) => setTimeout(r, 20));
      }
      try {
        chmodSync(this.agentSocket, 0o600);
      } catch {}
      await this.reloadAgent();
    } catch {
      this.agent = null;
    }
  }

  async reloadAgent(): Promise<void> {
    if (!this.agent || !existsSync(this.agentSocket)) return;
    const env = { ...process.env, SSH_AUTH_SOCK: this.agentSocket };
    try {
      await execFileAsync("ssh-add", ["-D"], { env, timeout: 5000 }).catch(() => undefined);
      const monitor = this.defaultFor("monitor");
      if (monitor) {
        await execFileAsync("ssh-add", [this.privatePath(monitor.id)], {
          env,
          timeout: 5000,
        });
      }
    } catch {
      // Agent unavailable; pochi falls back / reports failure.
    }
  }

  stopAgent() {
    this.agent?.kill();
    this.agent = null;
  }
}
