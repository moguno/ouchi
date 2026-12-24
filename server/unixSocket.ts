// Unix domain socket transport helpers (2026-12-22): the same
// HTTP API the portal serves over TCP is also served on a Unix
// socket in a directory shared with the bundled containers
// (MCP, pochi), so co-located processes do not need published
// TCP ports to reach ouchi, and ouchi does not need a published
// port to deliver plugin events to pochi. TCP stays for the
// browser and for plugins that only publish a host port
// (openwrt.local, hosts.local, ...).

import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { dirname } from "node:path";

/** Default directory the bundled containers share for sockets. */
export const DEFAULT_SOCKET_DIR = "/run/ouchi";

/** Socket file name ouchi itself listens on inside the shared dir. */
export const OUCHI_SOCKET_NAME = "ouchi.sock";

/** A plugin socket name is a plain file name inside the shared
 * directory — never a path, so a registration cannot point the
 * delivery at an arbitrary socket on the host. */
const PLUGIN_SOCKET_NAME_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}\.sock$/;

export function isPluginSocketName(value: unknown): value is string {
  return typeof value === "string" && PLUGIN_SOCKET_NAME_PATTERN.test(value);
}

/**
 * Make a socket path ready to listen on: create the parent
 * directory and remove a stale socket file left by a previous
 * process. A non-socket file in the way is an error, never
 * silently deleted.
 */
export function prepareSocketPath(socketPath: string): void {
  mkdirSync(dirname(socketPath), { recursive: true });
  if (existsSync(socketPath)) {
    if (!statSync(socketPath).isSocket()) {
      throw new Error(`ソケットパスに通常ファイルがあります: ${socketPath}`);
    }
    unlinkSync(socketPath);
  }
}

/** Restrict a freshly created socket to owner+group (the bundled
 * containers all run as the same uid, `node`). Best effort. */
export function restrictSocketPermissions(socketPath: string): void {
  try {
    chmodSync(socketPath, 0o660);
  } catch {
    // Filesystem without chmod support: the directory mode and
    // the shared-volume boundary still apply.
  }
}

export interface UnixHttpResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** One HTTP request over a Unix socket. */
export function unixHttpRequest(
  socketPath: string,
  path: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {},
): Promise<UnixHttpResponse> {
  return new Promise((resolve, reject) => {
    const body = options.body;
    const headers = { ...(options.headers ?? {}) };
    if (body !== undefined && headers["content-length"] === undefined) {
      headers["content-length"] = String(Buffer.byteLength(body));
    }
    const req = httpRequest(
      {
        socketPath,
        path,
        method: options.method ?? "GET",
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const responseHeaders: Record<string, string> = {};
          for (const [name, value] of Object.entries(res.headers)) {
            if (typeof value === "string") responseHeaders[name] = value;
            else if (Array.isArray(value)) {
              responseHeaders[name] = value.join(", ");
            }
          }
          resolve({
            status: res.statusCode ?? 502,
            headers: responseHeaders,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    if (options.timeoutMs !== undefined) {
      req.setTimeout(options.timeoutMs, () => {
        req.destroy(new Error(`Unixソケット要求がタイムアウトしました: ${socketPath}`));
      });
    }
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

/**
 * A fetch-compatible function that talks HTTP over a Unix
 * socket. The URL's host part is ignored (callers keep using a
 * placeholder base URL); path and query are sent as-is. Only
 * the string-URL + init form our clients use is supported.
 */
export function createUnixFetch(
  socketPath: string,
): (input: string | URL | Request, init?: RequestInit) => Promise<Response> {
  return async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL
        ? input.toString()
        : input.url,
    );
    const headers: Record<string, string> = {};
    const rawHeaders = init?.headers;
    if (rawHeaders) {
      new Headers(rawHeaders).forEach((value, name) => {
        headers[name] = value;
      });
    }
    let body: string | undefined;
    if (typeof init?.body === "string") {
      body = init.body;
    } else if (init?.body !== undefined && init?.body !== null) {
      body = String(init.body);
    }
    const signal = init?.signal;
    const response = await new Promise<UnixHttpResponse>((resolve, reject) => {
      const pending = unixHttpRequest(
        socketPath,
        `${url.pathname}${url.search}`,
        { method: init?.method ?? "GET", headers, body },
      );
      if (signal) {
        if (signal.aborted) {
          reject(signal.reason ?? new Error("aborted"));
          return;
        }
        const onAbort = () =>
          reject(signal.reason ?? new Error("aborted"));
        signal.addEventListener("abort", onAbort, { once: true });
        pending.then(
          (value) => {
            signal.removeEventListener("abort", onAbort);
            resolve(value);
          },
          (error) => {
            signal.removeEventListener("abort", onAbort);
            reject(error);
          },
        );
      } else {
        pending.then(resolve, reject);
      }
    });
    return new Response(
      response.body.length > 0 ? new Uint8Array(response.body) : null,
      { status: response.status, headers: response.headers },
    );
  };
}
