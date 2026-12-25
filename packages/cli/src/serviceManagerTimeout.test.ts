import { describe, expect, it, vi } from "vitest";
import { nodeServiceCommandRunner } from "./serviceManager";

const execute = vi.hoisted(() =>
  vi.fn(
    (
      _command: string,
      _args: readonly string[],
      options: { timeout: number },
      done: (error: Error | null, stdout?: string) => void,
    ) => {
      // A graceful stop can take longer than a status probe.
      done(options.timeout < 9_000 ? new Error("timed out") : null, "");
    },
  ),
);

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile: execute,
}));

describe("service manager command timeouts", () => {
  it.each([["stop"], ["disable", "--now"]])(
    "waits for systemd to finish a slow %s before continuing",
    async (...action) => {
      const args = ["--user", "--no-ask-password", ...action, "octant.service"];
      await nodeServiceCommandRunner.run("/usr/bin/systemctl", args);
      expect(execute).toHaveBeenLastCalledWith(
        "/usr/bin/systemctl",
        args,
        expect.objectContaining({ timeout: 95_000, shell: false }),
        expect.any(Function),
      );
    },
  );

  it.each([
    ["/usr/bin/systemctl", ["--user", "--no-ask-password", "is-active", "octant.service"]],
    ["/usr/bin/systemctl", ["--user", "--no-ask-password", "disable", "octant.service"]],
    ["/bin/launchctl", ["stop", "app.octant.server"]],
  ] as const)("keeps the short deadline for other %s commands", async (command, args) => {
    await expect(nodeServiceCommandRunner.run(command, args)).rejects.toThrow("timed out");
    expect(execute).toHaveBeenLastCalledWith(
      command,
      args,
      expect.objectContaining({ timeout: 5_000 }),
      expect.any(Function),
    );
  });
});
