import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(resolve(process.cwd(), file), "utf8");

describe("docker entrypoint (socket GID without settings)", () => {
  it("reads the socket group id and drops to node", () => {
    const entrypoint = read("docker-entrypoint.sh");
    expect(entrypoint).toContain("OUCHI_TERMINAL_DOCKER_SOCKET");
    expect(entrypoint).toContain('stat -c %g "$socket"');
    expect(entrypoint).toContain("addgroup node");
    expect(entrypoint).toContain("exec su node");
  });

  it("is wired into the image instead of a fixed USER", () => {
    const dockerfile = read("Dockerfile");
    expect(dockerfile).toContain(
      "COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh",
    );
    expect(dockerfile).toContain(
      'ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]',
    );
    expect(dockerfile).not.toMatch(/^USER /m);
  });

  it("needs no group_add / DOCKER_GID in compose or README", () => {
    const compose = read("compose.yaml");
    expect(compose).not.toContain("group_add");
    expect(compose).not.toContain("DOCKER_GID");
    const readme = read("README.md");
    expect(readme).not.toContain("group_add");
    expect(readme).not.toContain("DOCKER_GID");
  });
});
