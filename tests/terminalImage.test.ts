import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { imagePullError, parseImageReference } from "../server/terminal";

const read = (file: string) =>
  readFileSync(resolve(process.cwd(), file), "utf8");

describe("dedicated terminal image (no pochi reuse)", () => {
  it("is a shell + OpenSSH client image without Node or pochi", () => {
    const dockerfile = read("terminal/Dockerfile");
    expect(dockerfile).toContain("openssh-client");
    expect(dockerfile).toContain("bash");
    expect(dockerfile).toContain("adduser -D -u 1000");
    expect(dockerfile).toContain("USER node");
    expect(dockerfile).not.toMatch(/^FROM node:|^\s*nodejs\b|COPY .*pochi/m);
  });

  it("is the default and compose image, not ouchi-pochi", () => {
    expect(read("server/terminal.ts")).toContain(
      '"ghcr.io/moguno/ouchi-terminal:latest"',
    );
    const compose = read("compose.yaml");
    expect(compose).toMatch(
      /OUCHI_TERMINAL_IMAGE: ghcr\.io\/moguno\/ouchi-terminal:/,
    );
    expect(compose).not.toMatch(/OUCHI_TERMINAL_IMAGE: .*ouchi-pochi/);
  });

  it("shows the startup message framed by double rules via profile.d", () => {
    expect(read("terminal/Dockerfile")).toContain(
      "COPY profile.d/ouchi-terminal.sh /etc/profile.d/ouchi-terminal.sh",
    );
    expect(read("terminal/profile.d/ouchi-terminal.sh")).toBe(
      "printf '\\033[33m══ \\033[1;33mouchi.local\\033[0;33m ═══════════════════════════════════════════\\033[0m\\n'\n" +
        "echo 'このターミナルを閉じると、作成したファイルは削除されます。'\n" +
        "echo '.sshディレクトリに監視で使用するキーペアが置いてあります。'\n" +
        "printf '\\033[33m══════════════════════════════════════════════════════════\\033[0m\\n'\n",
    );
  });

  it("is published by the release workflow", () => {
    const workflow = read(".github/workflows/docker-publish.yml");
    expect(workflow).toContain("context: ./terminal");
    expect(workflow).toContain("-terminal:${V}");
    expect(workflow).toContain("steps.tags.outputs.terminal_tags");
  });

  it("parses image references for the first-use pull", () => {
    expect(parseImageReference("ghcr.io/moguno/ouchi-terminal:2.0.0")).toEqual({
      repository: "ghcr.io/moguno/ouchi-terminal",
      tag: "2.0.0",
    });
    expect(parseImageReference("localhost:5000/ouchi-terminal")).toEqual({
      repository: "localhost:5000/ouchi-terminal",
      tag: "latest",
    });
    expect(parseImageReference("ouchi-terminal@sha256:abc")).toEqual({
      repository: "ouchi-terminal",
      tag: "sha256:abc",
    });
  });

  it("detects pull failures streamed in a 200 response", () => {
    expect(
      imagePullError(Buffer.from('{"status":"Pulling"}\n{"error":"denied"}\n')),
    ).toBe("denied");
    expect(imagePullError(Buffer.from('{"status":"Pull complete"}\n'))).toBeNull();
  });
});
