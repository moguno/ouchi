// @vitest-environment node

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { Socket } from "node:net";
import { describe, expect, it } from "vitest";
import { createApp } from "../server/app";
import { PortalDatabase } from "../server/db";
import {
  jumpSpec,
  tarArchive,
  terminalRequestIssues,
  TerminalSessions,
  TERMINAL_WRAPPER,
  type TerminalTransport,
} from "../server/terminal";
import {
  addKey,
  defaultPrivateKey,
  derivePublicKey,
  generateKeyPair,
  removeKey,
  setDefaultKey,
} from "../src/portal/terminal/keyVault";
import {
  INITIAL_TERMINAL_COLS,
  INITIAL_TERMINAL_ROWS,
  pasteNeedsConfirmation,
  terminalHeadingLabel,
  terminalRightClickAction,
  terminalTargetFrom,
  terminalWindowInnerSize,
} from "../src/portal/terminal/TerminalScreen";
import {
  buildTerminalHash,
  parseTerminalHash,
} from "../src/portal/terminal/TerminalWindow";

// Built-in terminal (2026-12-26): validation, the session API
// over a fake transport, the browser key vault round-trip and
// generated-key validity against the real ssh-keygen.

describe("terminal request validation", () => {
  it("accepts host, username, jump and a key id", () => {
    expect(
      terminalRequestIssues({
        host: "192.168.0.5",
        username: "pi",
        port: 22,
        jump: [{ host: "192.168.0.1", username: "root", port: 2222 }],
        keyId: "abc",
      }),
    ).toEqual([]);
    expect(terminalRequestIssues({ host: "nas.local" })).toEqual([]);
    expect(terminalRequestIssues({ global: true })).toEqual([]);
    expect(terminalRequestIssues({ global: true, host: "x" })).not.toEqual([]);
  });

  it("rejects bad hosts, option-like usernames and unknown fields", () => {
    expect(terminalRequestIssues({ host: "-oProxyCommand=x" })).not.toEqual(
      [],
    );
    expect(terminalRequestIssues({ host: "a b" })).not.toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", username: "-lroot" }),
    ).not.toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", command: "id" }),
    ).not.toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", privateKey: "nope" }),
    ).not.toEqual([]);
    expect(terminalRequestIssues(null)).not.toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", cols: 120, rows: 40 }),
    ).toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", cols: 9999 }),
    ).not.toEqual([]);
    expect(
      terminalRequestIssues({ host: "192.168.0.5", defaultUsername: "pi" }),
    ).toEqual([]);
    expect(
      terminalRequestIssues({
        host: "192.168.0.5",
        defaultUsername: "-lroot",
      }),
    ).not.toEqual([]);
  });

  it("hands jump hops to the shell in connection order", () => {
    expect(
      jumpSpec([
        { host: "192.168.0.1", username: "root" },
        { host: "10.0.0.2", port: 2222 },
      ]),
    ).toBe("192.168.0.1|root| 10.0.0.2||2222");
  });

  it("packs the injected key as a one-file tar", () => {
    const tar = tarArchive(".ssh/id_ouchi", "KEY", 0o600);
    expect(tar.subarray(0, 13).toString()).toBe(".ssh/id_ouchi");
    expect(tar.subarray(512, 516).toString()).toBe("KEY\n");
    expect(tar.length % 512).toBe(0);
  });
});

describe("terminal wrapper username prompts", () => {
  // Run the sandbox shell layer against a stub ssh that just
  // prints its arguments, so prompt order and the built -J
  // argument are observable without a container.
  function runWrapper(env: Record<string, string>, input: string) {
    const home = mkdtempSync(join(tmpdir(), "ouchi-terminal-home-"));
    try {
      mkdirSync(join(home, ".ssh"));
      writeFileSync(join(home, ".ssh", "id_ouchi"), "KEY\n");
      const bin = join(home, "bin");
      mkdirSync(bin);
      writeFileSync(
        join(bin, "ssh"),
        "#!/bin/sh\necho \"SSH-ARGS: $*\"\n",
        { mode: 0o755 },
      );
      const result = spawnSync("sh", ["-c", TERMINAL_WRAPPER], {
        encoding: "utf8",
        input,
        env: {
          ...process.env,
          HOME: home,
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          OUCHI_TERM_HOST: "192.168.0.1",
          OUCHI_TERM_USER: "",
          OUCHI_TERM_DEFAULT_USER: "",
          OUCHI_TERM_PORT: "22",
          OUCHI_TERM_JUMP: "",
          ...env,
        },
      });
      return { status: result.status, stdout: result.stdout };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }

  it("prompts for a jump hop without a ledger username", () => {
    // Regression (2026-12-26): nanopi-r2s -> fortigate with no
    // username on the hop went straight to node@192.168.0.19.
    const { status, stdout } = runWrapper(
      {
        OUCHI_TERM_USER: "admin",
        OUCHI_TERM_JUMP: jumpSpec([{ host: "192.168.0.19" }]),
      },
      "alice\n",
    );
    expect(status).toBe(0);
    expect(stdout).toContain("ユーザー名 (192.168.0.19): ");
    expect(stdout).toContain("-J alice@192.168.0.19");
    expect(stdout).toContain("admin@192.168.0.1");
    expect(stdout).not.toContain("node@");
  });

  it("prompts hop first, then destination, in route order", () => {
    const { status, stdout } = runWrapper(
      {
        OUCHI_TERM_JUMP: jumpSpec([
          { host: "192.168.0.19" },
          { host: "10.0.0.2", username: "root", port: 2222 },
        ]),
      },
      "alice\nbob\n",
    );
    expect(status).toBe(0);
    expect(stdout.indexOf("ユーザー名 (192.168.0.19): ")).toBeGreaterThanOrEqual(0);
    expect(stdout.indexOf("ユーザー名 (192.168.0.19): ")).toBeLessThan(
      stdout.indexOf("ユーザー名: "),
    );
    expect(stdout).toContain("-J alice@192.168.0.19,root@10.0.0.2:2222");
    expect(stdout).toContain("bob@192.168.0.1");
  });

  it("never falls back to the sandbox user on empty input", () => {
    const hop = runWrapper(
      {
        OUCHI_TERM_USER: "admin",
        OUCHI_TERM_JUMP: jumpSpec([{ host: "192.168.0.19" }]),
      },
      "\n",
    );
    expect(hop.status).toBe(1);
    expect(hop.stdout).toContain("ユーザー名がありません");
    expect(hop.stdout).not.toContain("SSH-ARGS");
    const direct = runWrapper({}, "\n");
    expect(direct.status).toBe(1);
    expect(direct.stdout).not.toContain("SSH-ARGS");
  });

  it("does not prompt when the ledger has every username", () => {
    const { status, stdout } = runWrapper(
      {
        OUCHI_TERM_USER: "admin",
        OUCHI_TERM_JUMP: jumpSpec([
          { host: "192.168.0.19", username: "ouchi" },
        ]),
      },
      "",
    );
    expect(status).toBe(0);
    expect(stdout).not.toContain("ユーザー名");
    expect(stdout).toContain("-J ouchi@192.168.0.19");
  });
});

function fakeTransport() {
  const started: unknown[] = [];
  const resizes: Array<[number, number]> = [];
  let disposed = 0;
  const transport: TerminalTransport = {
    async start(session) {
      started.push(session);
      const socket = new PassThrough() as unknown as Socket;
      // Echo input back like a tty would, after a banner.
      setTimeout(() => socket.write("banner\r\n"), 10);
      let echoed = false;
      socket.on("data", (chunk: Buffer) => {
        // Echo only the client's input, once: writing back
        // into the same PassThrough would loop forever.
        if (!echoed && chunk.toString().includes("hello")) {
          echoed = true;
          socket.write(chunk);
        }
      });
      return {
        socket,
        dispose: async () => {
          disposed += 1;
        },
        resize: async (cols: number, rows: number) => {
          resizes.push([cols, rows]);
        },
      };
    },
  };
  return { transport, started, resizes, disposedCount: () => disposed };
}

describe("terminal session API", () => {
  it("creates, streams, accepts input and destroys", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ouchi-terminal-test-"));
    try {
      const database = new PortalDatabase({
        filename: join(directory, "ledger.sqlite"),
      });
      const fake = fakeTransport();
      const app = createApp(database, {
        terminalSessions: new TerminalSessions(fake.transport),
      });
      const created = await app.request("/api/terminal/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host: "192.168.0.5", username: "pi" }),
      });
      expect(created.status).toBe(201);
      const { id } = (await created.json()) as { id: string };
      expect(fake.started).toHaveLength(1);

      await new Promise((resolve) => setTimeout(resolve, 30));
      const input = await app.request(
        `/api/terminal/sessions/${id}/input`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            data: Buffer.from("hello\r").toString("base64"),
          }),
        },
      );
      expect(input.status).toBe(200);

      const resized = await app.request(
        `/api/terminal/sessions/${id}/resize`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cols: 120, rows: 40 }),
        },
      );
      expect(resized.status).toBe(200);
      expect(fake.resizes).toEqual([[120, 40]]);
      const badResize = await app.request(
        `/api/terminal/sessions/${id}/resize`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ cols: 1, rows: 40 }),
        },
      );
      expect(badResize.status).toBe(400);

      const events = await app.request(
        `/api/terminal/sessions/${id}/events`,
      );
      expect(events.status).toBe(200);
      const reader = events.body!.getReader();
      let text = "";
      const deadline = Date.now() + 5000;
      while (!text.includes("aGVsbG8")) {
        if (Date.now() > deadline) break;
        const { value, done } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      await reader.cancel();
      expect(text).toContain(Buffer.from("banner").toString("base64"));
      expect(text).toContain("aGVsbG8");

      const removed = await app.request(`/api/terminal/sessions/${id}`, {
        method: "DELETE",
      });
      expect(removed.status).toBe(204);
      expect(fake.disposedCount()).toBe(1);
      const again = await app.request(`/api/terminal/sessions/${id}`, {
        method: "DELETE",
      });
      expect(again.status).toBe(404);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("answers 503 when the terminal is not enabled", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ouchi-terminal-test-"));
    try {
      const database = new PortalDatabase({
        filename: join(directory, "ledger.sqlite"),
      });
      const app = createApp(database, {
        terminalSessions: new TerminalSessions(null),
      });
      const response = await app.request("/api/terminal/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ host: "192.168.0.5" }),
      });
      expect(response.status).toBe(503);
      database.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("key store", () => {
  it("generates an OpenSSH key ssh-keygen accepts", async () => {
    const pair = await generateKeyPair("test");
    const directory = mkdtempSync(join(tmpdir(), "ouchi-key-test-"));
    try {
      const path = join(directory, "id_test");
      writeFileSync(path, pair.privateKey, { mode: 0o600 });
      const derived = execFileSync("ssh-keygen", ["-y", "-f", path], {
        encoding: "utf8",
      }).trim();
      expect(pair.publicKey.split(" ").slice(0, 2).join(" ")).toBe(
        derived.split(" ").slice(0, 2).join(" "),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("keeps keys without a passphrase unlock", async () => {
    const pair = await generateKeyPair("自宅サーバー用");
    let keys = await addKey([], "自宅サーバー用", pair.privateKey);
    expect(keys).toHaveLength(1);
    expect(keys[0].isDefault).toBe(true);
    expect(keys[0].publicKey).toBe(pair.publicKey);
    expect(keys[0].fingerprint).toMatch(/^SHA256:/);
    expect(defaultPrivateKey(keys)).toBe(pair.privateKey);

    const second = await generateKeyPair("踏み台用");
    keys = await addKey(keys, "踏み台用", second.privateKey);
    expect(defaultPrivateKey(keys)).toBe(pair.privateKey);
    keys = setDefaultKey(keys, keys[1].id);
    expect(defaultPrivateKey(keys)).toBe(second.privateKey);
    // Removing the default promotes the remaining key.
    keys = removeKey(keys, keys[1].id);
    expect(keys).toHaveLength(1);
    expect(keys[0].isDefault).toBe(true);
    expect(defaultPrivateKey(keys)).toBe(pair.privateKey);
    expect(defaultPrivateKey([])).toBeUndefined();
  });

  it("derives the public key from pasted private keys", async () => {
    const directory = mkdtempSync(join(tmpdir(), "ouchi-key-derive-"));
    try {
      // OpenSSH format for each common type, plus PEM shapes.
      const cases: Array<[string, string[]]> = [
        ["ed25519", ["-t", "ed25519"]],
        ["rsa", ["-t", "rsa", "-b", "2048"]],
        ["ecdsa", ["-t", "ecdsa"]],
        ["ecdsa-pem", ["-t", "ecdsa", "-m", "PEM"]],
        ["rsa-pem", ["-t", "rsa", "-b", "2048", "-m", "PEM"]],
      ];
      for (const [name, args] of cases) {
        const path = join(directory, name);
        execFileSync("ssh-keygen", [...args, "-N", "", "-C", name, "-f", path]);
        const privateKey = readFileSync(path, "utf8");
        const expected = execFileSync("ssh-keygen", ["-y", "-f", path], {
          encoding: "utf8",
        }).trim();
        const derived = await derivePublicKey(privateKey, name);
        expect(derived.split(" ").slice(0, 2).join(" "), name).toBe(
          expected.split(" ").slice(0, 2).join(" "),
        );
      }
      // A pasted key is registered by its private half alone,
      // and garbage is rejected instead of stored.
      const keys = await addKey(
        [],
        "貼り付け",
        readFileSync(join(directory, "ed25519"), "utf8"),
      );
      expect(keys[0].publicKey).toMatch(/^ssh-ed25519 /);
      await expect(
        addKey([], "壊れた鍵", "-----BEGIN OPENSSH PRIVATE KEY-----\nAAAA\n-----END OPENSSH PRIVATE KEY-----"),
      ).rejects.toThrow();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe("terminal target parsing", () => {
  it("parses ssh URLs and -J commands", () => {
    expect(terminalTargetFrom("ssh://pi@192.168.0.5:2222")).toEqual({
      host: "192.168.0.5",
      username: "pi",
      port: 2222,
    });
    expect(
      terminalTargetFrom(null, "ssh -J root@192.168.0.1 -p 2222 pi@10.0.0.5"),
    ).toEqual({
      host: "10.0.0.5",
      username: "pi",
      port: 2222,
      jump: [{ host: "192.168.0.1", username: "root", port: undefined }],
    });
    expect(terminalTargetFrom("https://example.com")).toBeNull();
  });

});

describe("terminal window hash", () => {
  it("round-trips the target and destination label", () => {
    const hash = buildTerminalHash(
      {
        host: "10.0.0.5",
        username: "pi",
        port: 2222,
        jump: [{ host: "192.168.0.1", username: "root", port: 22 }],
      },
      "踏み台 (192.168.0.1) → NAS (10.0.0.5)",
    );
    expect(parseTerminalHash(hash)).toEqual({
      target: {
        host: "10.0.0.5",
        username: "pi",
        port: 2222,
        jump: [{ host: "192.168.0.1", username: "root", port: 22 }],
      },
      destinationLabel: "踏み台 (192.168.0.1) → NAS (10.0.0.5)",
    });
    expect(parseTerminalHash(buildTerminalHash({ global: true }))).toEqual({
      target: { global: true },
      destinationLabel: undefined,
    });
    expect(parseTerminalHash("#/status")).toBeNull();
  });

  it("heads the window with the destination, or ouchi.localターミナル when global", () => {
    expect(
      terminalHeadingLabel({ host: "192.168.0.32" }, "Sandbox"),
    ).toBe("Sandbox");
    expect(terminalHeadingLabel({ host: "192.168.0.137" })).toBe(
      "192.168.0.137",
    );
    expect(terminalHeadingLabel({ global: true })).toBe(
      "ouchi.localターミナル",
    );
  });

  it("starts at 80x24 and sizes the window to fit it", () => {
    expect(INITIAL_TERMINAL_COLS).toBe(80);
    expect(INITIAL_TERMINAL_ROWS).toBe(24);
    // Measured on the real page (DejaVu Sans Mono 14px):
    // 8.425x16px cells, host 1148x770 inside a 1180x820
    // window with a destination line. The fitted window
    // leaves the host 690x384: 80 cells + the 14px scrollbar
    // FitAddon reserves + a spare pixel, 24 rows exactly.
    expect(
      terminalWindowInnerSize({
        innerWidth: 1180,
        innerHeight: 820,
        hostWidth: 1148,
        hostHeight: 770,
        cellWidth: 674.03 / 80,
        cellHeight: 16,
      }),
    ).toEqual({ width: 722, height: 434 });
    // A narrower font (Consolas, ~7.7px cells) gets a
    // narrower window for the same 80 columns.
    expect(
      terminalWindowInnerSize({
        innerWidth: 721,
        innerHeight: 412,
        hostWidth: 689,
        hostHeight: 384,
        cellWidth: 7.7,
        cellHeight: 16,
      }),
    ).toEqual({ width: 663, height: 412 });
  });

  it("refuses a ninth terminal with the adopted wording", async () => {
    const fake = fakeTransport();
    const sessions = new TerminalSessions(fake.transport);
    for (let index = 0; index < 8; index += 1) {
      await sessions.create({ host: "192.168.0.5" });
    }
    await expect(
      sessions.create({ host: "192.168.0.5" }),
    ).rejects.toThrow("開いているターミナルが多すぎます（上限8）");
  });
});

describe("multi-line paste confirmation", () => {
  it("holds anything containing a line break", () => {
    expect(pasteNeedsConfirmation("cd /tmp\nmake\n")).toBe(true);
    expect(pasteNeedsConfirmation("cd /tmp\r\nmake")).toBe(true);
    expect(pasteNeedsConfirmation("cd /tmp\rmake")).toBe(true);
    // A single line with a trailing newline runs immediately
    // on paste, so it is confirmed too.
    expect(pasteNeedsConfirmation("rm -rf build\n")).toBe(true);
  });

  it("lets a plain single line straight through", () => {
    expect(pasteNeedsConfirmation("cd /tmp")).toBe(false);
    expect(pasteNeedsConfirmation("")).toBe(false);
  });
});

describe("terminal right-click copy/paste", () => {
  it("copies when there is a selection, secure origin or not", () => {
    expect(terminalRightClickAction(true, true)).toBe("copy");
    // Insecure origins copy via the execCommand fallback.
    expect(terminalRightClickAction(true, false)).toBe("copy");
  });

  it("pastes without a selection where the clipboard is readable", () => {
    expect(terminalRightClickAction(false, true)).toBe("paste");
  });

  it("leaves the native menu without a selection on insecure origins", () => {
    expect(terminalRightClickAction(false, false)).toBe("native");
  });
});
