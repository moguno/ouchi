import type { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { invalid, jsonBody } from "../http";
import {
  TerminalUnavailableError,
  terminalRequestIssues,
  type TerminalSessionRequest,
  type TerminalSessions,
} from "../terminal";

// Built-in terminal (2026-12-26, experimental): disposable
// sandbox sessions. Additive API only — no ledger DB, YAML or
// MCP change. Output streams as SSE with base64 chunks so tty
// bytes survive intact; input is posted back the same way.
export function registerTerminalRoutes(
  app: Hono,
  sessions: TerminalSessions,
) {
  app.post("/api/terminal/sessions", async (context) => {
    const input = await jsonBody(context);
    const issues = terminalRequestIssues(input).map((message) => ({
      path: "terminal",
      message,
    }));
    if (issues.length > 0) {
      const failure = invalid(issues);
      return context.json(failure.body, failure.status);
    }
    try {
      const created = await sessions.create(
        input as TerminalSessionRequest,
      );
      return context.json(created, 201);
    } catch (error) {
      if (error instanceof TerminalUnavailableError) {
        return context.json({ error: error.message }, 503);
      }
      return context.json(
        {
          error:
            error instanceof Error
              ? error.message
              : "ターミナルを開始できませんでした",
        },
        502,
      );
    }
  });

  app.get("/api/terminal/sessions/:id/events", (context) => {
    const id = context.req.param("id");
    return streamSSE(context, async (stream) => {
      const queue: Array<Buffer | null> = [];
      let wake: (() => void) | null = null;
      const unsubscribe = sessions.subscribe(id, (chunk) => {
        queue.push(chunk);
        wake?.();
        wake = null;
      });
      if (!unsubscribe) {
        await stream.writeSSE({
          event: "error",
          data: JSON.stringify({ error: "セッションが見つかりません" }),
        });
        return;
      }
      let aborted = false;
      stream.onAbort(() => {
        aborted = true;
        wake?.();
      });
      try {
        while (!aborted) {
          if (queue.length === 0) {
            // Wake periodically to send a keep-alive comment so
            // proxies do not drop the idle stream.
            await Promise.race([
              new Promise<void>((resolve) => {
                wake = resolve;
              }),
              stream.sleep(15000),
            ]);
            if (queue.length === 0 && !aborted) {
              await stream.write(": keep-alive\n\n");
              continue;
            }
          }
          const chunk = queue.shift()!;
          if (chunk === null) {
            await stream.writeSSE({ event: "end", data: "{}" });
            return;
          }
          await stream.writeSSE({ data: chunk.toString("base64") });
        }
      } finally {
        unsubscribe();
      }
    });
  });

  app.post("/api/terminal/sessions/:id/input", async (context) => {
    const input = (await jsonBody(context)) as
      | { data?: unknown }
      | undefined;
    if (typeof input?.data !== "string" || input.data.length > 65536) {
      const failure = invalid([
        { path: "data", message: "data が不正です" },
      ]);
      return context.json(failure.body, failure.status);
    }
    const ok = sessions.write(
      context.req.param("id"),
      Buffer.from(input.data, "base64"),
    );
    if (!ok) {
      return context.json({ error: "セッションが見つかりません" }, 404);
    }
    return context.json({ ok: true });
  });

  app.post("/api/terminal/sessions/:id/resize", async (context) => {
    const input = (await jsonBody(context)) as
      | { cols?: unknown; rows?: unknown }
      | undefined;
    const valid = (value: unknown, max: number) =>
      typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 2 &&
      value <= max;
    if (!valid(input?.cols, 500) || !valid(input?.rows, 200)) {
      const failure = invalid([
        { path: "cols", message: "cols/rows が不正です" },
      ]);
      return context.json(failure.body, failure.status);
    }
    const ok = sessions.resize(
      context.req.param("id"),
      input!.cols as number,
      input!.rows as number,
    );
    if (!ok) {
      return context.json({ error: "セッションが見つかりません" }, 404);
    }
    return context.json({ ok: true });
  });

  app.delete("/api/terminal/sessions/:id", async (context) => {
    const ok = await sessions.destroy(context.req.param("id"));
    if (!ok) {
      return context.json({ error: "セッションが見つかりません" }, 404);
    }
    return context.body(null, 204);
  });
}
