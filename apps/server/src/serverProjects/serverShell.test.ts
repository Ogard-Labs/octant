import { describe, expect, it } from "vitest";
import { createServerShell } from "./serverShell";

const server = { alias: "box", user: "dev", serverId: "server-1" };

describe("server Project shell", () => {
  it("says a command never started when its server is gone or the connection never started it, even when its record fails", async () => {
    const unregistered = createServerShell({
      connection: { run: async () => ({ status: "unreachable", message: "unused" }) },
      server: () => undefined,
      root: "/srv/app",
      record: () => "recorded",
    });
    expect(
      await unregistered.run({ command: "make test", cwd: "/srv/app", timeoutMs: 1_000 }),
    ).toMatchObject({ status: "unavailable", launched: false });

    const unreachable = createServerShell({
      connection: {
        run: async () => ({ status: "unreachable", message: "refused", notStarted: true }),
      },
      server: () => server,
      root: "/srv/app",
      record: () => "unavailable",
    });
    expect(
      await unreachable.run({ command: "make test", cwd: "/srv/app", timeoutMs: 1_000 }),
    ).toEqual({ status: "unavailable", output: "", truncated: false, launched: false });
  });

  it("does not say a command never started when ssh ran and the connection failed", async () => {
    const shell = createServerShell({
      connection: {
        run: async () => ({ status: "unreachable", message: "broken pipe" }),
      },
      server: () => server,
      root: "/srv/app",
      record: () => "recorded",
    });
    const run = await shell.run({ command: "make test", cwd: "/srv/app", timeoutMs: 1_000 });
    expect(run.status).toBe("unavailable");
    expect(run.launched).toBeUndefined();
  });

  it("holds back a command that ran when its record fails, without saying it never started", async () => {
    const shell = createServerShell({
      connection: {
        run: async () => ({
          status: "ran",
          exitCode: 1,
          output: Buffer.from("failed"),
          truncated: false,
          errorOutput: "",
        }),
      },
      server: () => server,
      root: "/srv/app",
      record: () => "unavailable",
    });
    expect(await shell.run({ command: "make test", cwd: "/srv/app", timeoutMs: 1_000 })).toEqual({
      status: "unavailable",
      output: "",
      truncated: false,
    });
  });
});
