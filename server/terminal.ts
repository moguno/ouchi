// Built-in terminal (2026-12-26; adopted in rc15).
//
// One disposable sandbox container per session, OpenSSH client
// only: a thin shell wrapper prompts, in route order, for each
// username the ledger did not give (jump hops, then the
// destination), then execs ssh (with -J for jump chains). The
// private key — either the browser vault's default key, sent
// once at session creation, or a throwaway pair generated
// inside the container — lives only in the container's ~/.ssh
// and dies with it. Nothing is stored in the ledger DB or YAML;
// sessions are memory only.
//
// The container is spawned through the Docker API on a Unix
// socket. That socket is root-equivalent on the host and ouchi
// has no login authentication, so this is a trusted-LAN-only
// feature; the bundled compose file enables it by default
// (socket mount + OUCHI_TERMINAL_DOCKER_SOCKET + group_add).
// When the variable is unset or the socket unreachable,
// session creation answers 503 and the rest of ouchi is
// unaffected.
import { request as httpRequest } from "node:http";
import { randomUUID } from "node:crypto";
import type { Socket } from "node:net";

export interface TerminalJumpHop {
  host: string;
  username?: string;
  port?: number;
}

export interface TerminalSessionRequest {
  host: string;
  username?: string;
  /** Prompt default when username is omitted: the shell asks
   * `ユーザー名 [default]:` and an empty answer uses it. */
  defaultUsername?: string;
  port?: number;
  jump?: TerminalJumpHop[];
  /** OpenSSH/PEM private key from the browser vault. Injected
   * into the container's ~/.ssh; never stored server-side. */
  privateKey?: string;
  /** Initial tty size in character cells (xterm.js fit). */
  cols?: number;
  rows?: number;
}

const HOST_PATTERN =
  /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const USERNAME_PATTERN = /^[A-Za-z0-9._@\\-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validHost(value: unknown): value is string {
  return typeof value === "string" && HOST_PATTERN.test(value);
}

function validUsername(value: unknown): value is string {
  return (
    typeof value === "string" &&
    USERNAME_PATTERN.test(value) &&
    !value.startsWith("-")
  );
}

function validPort(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 65535
  );
}

/** Validation issues for a session request; empty means valid.
 * Unknown fields are rejected like the reporting payloads. */
export function terminalRequestIssues(input: unknown): string[] {
  if (!isRecord(input)) {
    return ["リクエストが不正です"];
  }
  const issues: string[] = [];
  for (const key of Object.keys(input)) {
    if (!["host", "username", "defaultUsername", "port", "jump", "privateKey", "cols", "rows"].includes(key)) {
      issues.push(`未知のフィールドです: ${key}`);
    }
  }
  if (!validHost(input.host)) {
    issues.push("host が不正です");
  }
  if (input.username !== undefined && !validUsername(input.username)) {
    issues.push("username が不正です");
  }
  if (
    input.defaultUsername !== undefined &&
    !validUsername(input.defaultUsername)
  ) {
    issues.push("defaultUsername が不正です");
  }
  if (input.port !== undefined && !validPort(input.port)) {
    issues.push("port が不正です");
  }
  if (input.jump !== undefined) {
    if (!Array.isArray(input.jump) || input.jump.length > 8) {
      issues.push("jump が不正です");
    } else {
      for (const hop of input.jump) {
        if (
          !isRecord(hop) ||
          !validHost(hop.host) ||
          (hop.username !== undefined && !validUsername(hop.username)) ||
          (hop.port !== undefined && !validPort(hop.port)) ||
          Object.keys(hop).some(
            (key) => !["host", "username", "port"].includes(key),
          )
        ) {
          issues.push("jump の各段が不正です");
          break;
        }
      }
    }
  }
  for (const [key, max] of [["cols", 500], ["rows", 200]] as const) {
    const value = input[key];
    if (
      value !== undefined &&
      (typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 2 ||
        value > max)
    ) {
      issues.push(`${key} が不正です`);
    }
  }
  if (input.privateKey !== undefined) {
    if (
      typeof input.privateKey !== "string" ||
      input.privateKey.length > 16384 ||
      !input.privateKey.startsWith("-----BEGIN ") ||
      !input.privateKey.includes("PRIVATE KEY-----")
    ) {
      issues.push("privateKey が不正です");
    }
  }
  return issues;
}

/** The jump hops handed to the sandbox shell, in connection
 * order, as space-separated `host|username|port` specs (empty
 * username / port when unset). The shell prompts for each
 * missing username before building the -J argument: a bare
 * host in -J would make ssh fall back to the sandbox's own
 * user (node), which is never the ledger's intent
 * (2026-12-26 bug: nanopi-r2s hop without a username went
 * straight to node@192.168.0.19's password prompt). Host and
 * username validation excludes space and "|", so the encoding
 * needs no quoting. */
export function jumpSpec(jump: TerminalJumpHop[]): string {
  return jump
    .map((hop) => `${hop.host}|${hop.username ?? ""}|${hop.port ?? ""}`)
    .join(" ");
}

// The one shell layer inside the sandbox. Values arrive via
// environment (validated server-side), never interpolated into
// the script, so nothing here needs quoting. When no key was
// injected, a throwaway pair is generated and its public half
// printed once so it can be registered on the target by hand.
export const TERMINAL_WRAPPER = [
  "mkdir -p ~/.ssh && chmod 700 ~/.ssh",
  "if [ ! -f ~/.ssh/id_ouchi ]; then",
  "  ssh-keygen -q -t ed25519 -N '' -C ouchi-terminal -f ~/.ssh/id_ouchi",
  "  echo \"使い捨て公開鍵: $(cat ~/.ssh/id_ouchi.pub)\"",
  "fi",
  "chmod 600 ~/.ssh/id_ouchi",
  // A typed username becomes part of an ssh destination
  // argument, so hold it to the same shape the server
  // validates ledger usernames against (no leading "-",
  // which ssh would read as an option).
  "valid_user() { case \"$1\" in ''|-*|*[!A-Za-z0-9._@\\\\-]*) return 1;; *) return 0;; esac; }",
  // Jump hops first, in connection order: prompt for each
  // hop whose ledger username is missing, then build -J
  // from user@host specs only — never a bare host.
  "jump=''",
  "for hop in $OUCHI_TERM_JUMP; do",
  "  hop_host=\"${hop%%|*}\"",
  "  hop_rest=\"${hop#*|}\"",
  "  hop_user=\"${hop_rest%%|*}\"",
  "  hop_port=\"${hop_rest#*|}\"",
  "  if [ -z \"$hop_user\" ]; then printf 'ユーザー名 (%s): ' \"$hop_host\"; IFS= read -r hop_user; fi",
  "  if ! valid_user \"$hop_user\"; then echo 'ユーザー名がありません'; exit 1; fi",
  "  hop_dest=\"$hop_user@$hop_host\"",
  "  if [ -n \"$hop_port\" ]; then hop_dest=\"$hop_dest:$hop_port\"; fi",
  "  if [ -n \"$jump\" ]; then jump=\"$jump,$hop_dest\"; else jump=\"$hop_dest\"; fi",
  "done",
  "user=\"$OUCHI_TERM_USER\"",
  "if [ -z \"$user\" ] && [ -n \"$OUCHI_TERM_DEFAULT_USER\" ]; then printf 'ユーザー名 [%s]: ' \"$OUCHI_TERM_DEFAULT_USER\"; IFS= read -r user; user=\"${user:-$OUCHI_TERM_DEFAULT_USER}\"; fi",
  "if [ -z \"$user\" ]; then printf 'ユーザー名: '; IFS= read -r user; fi",
  "if ! valid_user \"$user\"; then echo 'ユーザー名がありません'; exit 1; fi",
  "set -- -i ~/.ssh/id_ouchi -o StrictHostKeyChecking=accept-new -p \"$OUCHI_TERM_PORT\"",
  "if [ -n \"$jump\" ]; then set -- \"$@\" -J \"$jump\"; fi",
  "exec ssh \"$@\" \"$user@$OUCHI_TERM_HOST\"",
].join("\n");

export interface TerminalTransport {
  /** Start a session; resolves with a handle whose socket is
   * the container's tty (read = output, write = input). */
  start(
    session: TerminalSessionRequest,
  ): Promise<{
    socket: Socket;
    dispose: () => Promise<void>;
    /** Resize the tty (SIGWINCH); vi & friends need this. */
    resize?: (cols: number, rows: number) => Promise<void>;
  }>;
}

interface DockerResponse {
  status: number;
  body: Buffer;
}

/** Minimal Docker API client over the Unix socket. Only the
 * calls the terminal needs: create, put archive (key
 * injection), attach (hijacked tty), start, resize, remove. */
export class DockerTerminalTransport implements TerminalTransport {
  constructor(
    private readonly socketPath: string,
    private readonly image: string,
  ) {}

  private call(
    method: string,
    path: string,
    body?: Buffer,
    contentType = "application/json",
  ): Promise<DockerResponse> {
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          socketPath: this.socketPath,
          method,
          path,
          headers: body
            ? {
                "content-type": contentType,
                "content-length": body.length,
              }
            : undefined,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (chunk: Buffer) => chunks.push(chunk));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks),
            }),
          );
        },
      );
      req.on("error", reject);
      req.setTimeout(15000, () =>
        req.destroy(new Error("Docker API が応答しません")),
      );
      if (body) req.write(body);
      req.end();
    });
  }

  private async expect(
    method: string,
    path: string,
    body?: Buffer,
    contentType?: string,
  ): Promise<Buffer> {
    const response = await this.call(method, path, body, contentType);
    if (response.status >= 300) {
      let message = response.body.toString("utf8");
      try {
        message =
          (JSON.parse(message) as { message?: string }).message ?? message;
      } catch {
        // Keep the raw body as the message.
      }
      throw new Error(`Docker API ${method} ${path}: ${message}`);
    }
    return response.body;
  }

  private attach(containerId: string): Promise<Socket> {
    return new Promise((resolve, reject) => {
      const req = httpRequest({
        socketPath: this.socketPath,
        method: "POST",
        path:
          `/containers/${containerId}/attach` +
          "?stream=1&stdin=1&stdout=1&stderr=1",
        headers: { Connection: "Upgrade", Upgrade: "tcp" },
      });
      req.on("upgrade", (_res, socket) => resolve(socket));
      req.on("response", (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () =>
          reject(
            new Error(
              `Docker attach に失敗しました: ${Buffer.concat(chunks).toString("utf8")}`,
            ),
          ),
        );
      });
      req.on("error", reject);
      req.end();
    });
  }

  async start(session: TerminalSessionRequest) {
    const name = `ouchi-terminal-${randomUUID().slice(0, 8)}`;
    const createBody = Buffer.from(
      JSON.stringify({
        Image: this.image,
        Cmd: ["sh", "-c", TERMINAL_WRAPPER],
        Env: [
          `OUCHI_TERM_HOST=${session.host}`,
          `OUCHI_TERM_USER=${session.username ?? ""}`,
          `OUCHI_TERM_DEFAULT_USER=${session.defaultUsername ?? ""}`,
          `OUCHI_TERM_PORT=${session.port ?? 22}`,
          `OUCHI_TERM_JUMP=${session.jump ? jumpSpec(session.jump) : ""}`,
          "TERM=xterm-256color",
        ],
        Tty: true,
        ConsoleSize: [session.rows ?? 24, session.cols ?? 80],
        OpenStdin: true,
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: true,
        Labels: { "ouchi.terminal": "1" },
        HostConfig: {
          AutoRemove: true,
          // The sandbox only needs to reach SSH targets; no
          // volumes, no extra capabilities, bounded resources.
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges"],
          Memory: 256 * 1024 * 1024,
          PidsLimit: 128,
        },
      }),
    );
    const created = JSON.parse(
      (
        await this.expect(
          "POST",
          `/containers/create?name=${encodeURIComponent(name)}`,
          createBody,
        )
      ).toString("utf8"),
    ) as { Id: string };
    const containerId = created.Id;
    const dispose = async () => {
      await this.call(
        "DELETE",
        `/containers/${containerId}?force=1&v=1`,
      ).catch(() => undefined);
    };
    try {
      if (session.privateKey) {
        // Inject as ~/.ssh/id_ouchi via a tar archive; the key
        // never appears in the container config or environment.
        await this.expect(
          "PUT",
          `/containers/${containerId}/archive?path=${encodeURIComponent("/home/node")}`,
          tarArchive(".ssh/id_ouchi", session.privateKey, 0o600),
          "application/x-tar",
        );
      }
      const socket = await this.attach(containerId);
      await this.expect("POST", `/containers/${containerId}/start`);
      const resize = async (cols: number, rows: number) => {
        await this.call(
          "POST",
          `/containers/${containerId}/resize?h=${rows}&w=${cols}`,
        ).catch(() => undefined);
      };
      if (session.cols && session.rows) {
        await resize(session.cols, session.rows);
      }
      return { socket, dispose, resize };
    } catch (error) {
      await dispose();
      throw error;
    }
  }

}

/** One-file ustar archive, enough for the Docker archive API. */
export function tarArchive(
  name: string,
  content: string,
  mode: number,
): Buffer {
  const data = Buffer.from(content.endsWith("\n") ? content : `${content}\n`);
  const header = Buffer.alloc(512);
  header.write(name, 0, 100, "utf8");
  header.write(mode.toString(8).padStart(7, "0") + "\0", 100, 8, "ascii");
  header.write(data.length.toString(8).padStart(11, "0") + "\0", 124, 12, "ascii");
  header.write("00000000000\0", 136, 12, "ascii");
  header.write("        ", 148, 8, "ascii");
  header.write("0", 156, 1, "ascii");
  header.write("ustar\0", 257, 6, "ascii");
  header.write("00", 263, 2, "ascii");
  // uid/gid 1000 (the node user in the sandbox image).
  header.write((1000).toString(8).padStart(7, "0") + "\0", 108, 8, "ascii");
  header.write((1000).toString(8).padStart(7, "0") + "\0", 116, 8, "ascii");
  let checksum = 0;
  for (const byte of header) checksum += byte;
  header.write(checksum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "ascii");
  const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512);
  data.copy(padded);
  return Buffer.concat([header, padded, Buffer.alloc(1024)]);
}

interface LiveSession {
  id: string;
  host: string;
  socket: Socket;
  dispose: () => Promise<void>;
  resize?: (cols: number, rows: number) => Promise<void>;
  buffer: Buffer[];
  bufferBytes: number;
  listeners: Set<(chunk: Buffer | null) => void>;
  ended: boolean;
  lastActivity: number;
}

const MAX_SESSIONS = 8;
const MAX_BUFFER_BYTES = 256 * 1024;
const IDLE_TIMEOUT_MS = 30 * 60 * 1000;

export class TerminalSessions {
  private readonly sessions = new Map<string, LiveSession>();
  private sweeper: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly transport: TerminalTransport | null) {}

  get available(): boolean {
    return this.transport !== null;
  }

  async create(session: TerminalSessionRequest): Promise<{ id: string }> {
    if (!this.transport) {
      throw new TerminalUnavailableError();
    }
    if (this.sessions.size >= MAX_SESSIONS) {
      throw new Error("ターミナルセッションが多すぎます");
    }
    const { socket, dispose, resize } =
      await this.transport.start(session);
    const live: LiveSession = {
      id: randomUUID(),
      host: session.host,
      socket,
      dispose,
      resize,
      buffer: [],
      bufferBytes: 0,
      listeners: new Set(),
      ended: false,
      lastActivity: Date.now(),
    };
    socket.on("data", (chunk: Buffer) => {
      live.lastActivity = Date.now();
      live.buffer.push(chunk);
      live.bufferBytes += chunk.length;
      while (live.bufferBytes > MAX_BUFFER_BYTES && live.buffer.length > 1) {
        live.bufferBytes -= live.buffer.shift()!.length;
      }
      for (const listener of live.listeners) listener(chunk);
    });
    const finish = () => {
      if (live.ended) return;
      live.ended = true;
      for (const listener of live.listeners) listener(null);
      void dispose();
      // Keep the ended session briefly so the client can read
      // the final output, then forget it.
      setTimeout(() => this.sessions.delete(live.id), 60_000).unref?.();
    };
    socket.on("end", finish);
    socket.on("close", finish);
    socket.on("error", finish);
    this.sessions.set(live.id, live);
    this.ensureSweeper();
    return { id: live.id };
  }

  private ensureSweeper() {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      const cutoff = Date.now() - IDLE_TIMEOUT_MS;
      for (const session of this.sessions.values()) {
        if (!session.ended && session.lastActivity < cutoff) {
          void this.destroy(session.id);
        }
      }
      if (this.sessions.size === 0 && this.sweeper) {
        clearInterval(this.sweeper);
        this.sweeper = null;
      }
    }, 60_000);
    this.sweeper.unref?.();
  }

  /** Subscribe to output; the buffered output replays first.
   * The listener receives null when the session ends. Returns
   * an unsubscribe function, or null for an unknown session. */
  subscribe(
    id: string,
    listener: (chunk: Buffer | null) => void,
  ): (() => void) | null {
    const session = this.sessions.get(id);
    if (!session) return null;
    for (const chunk of session.buffer) listener(chunk);
    if (session.ended) {
      listener(null);
      return () => undefined;
    }
    session.listeners.add(listener);
    return () => session.listeners.delete(listener);
  }

  write(id: string, data: Buffer): boolean {
    const session = this.sessions.get(id);
    if (!session || session.ended) return false;
    session.lastActivity = Date.now();
    session.socket.write(data);
    return true;
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id);
    if (!session || session.ended) return false;
    session.lastActivity = Date.now();
    void session.resize?.(cols, rows);
    return true;
  }

  async destroy(id: string): Promise<boolean> {
    const session = this.sessions.get(id);
    if (!session) return false;
    this.sessions.delete(id);
    session.socket.destroy();
    await session.dispose();
    return true;
  }
}

export class TerminalUnavailableError extends Error {
  constructor() {
    super(
      "ターミナルは無効です（OUCHI_TERMINAL_DOCKER_SOCKET が未設定）",
    );
  }
}

/** Sessions from the environment: enabled when
 * OUCHI_TERMINAL_DOCKER_SOCKET names the Docker socket (the
 * bundled compose file sets it); the sandbox image defaults to
 * the bundled pochi image (it already carries openssh-client)
 * and can be overridden with OUCHI_TERMINAL_IMAGE. */
export function terminalSessionsFromEnv(): TerminalSessions {
  const socketPath = process.env.OUCHI_TERMINAL_DOCKER_SOCKET;
  if (!socketPath) {
    return new TerminalSessions(null);
  }
  return new TerminalSessions(
    new DockerTerminalTransport(
      socketPath,
      process.env.OUCHI_TERMINAL_IMAGE ??
        "ghcr.io/moguno/ouchi-pochi:latest",
    ),
  );
}
