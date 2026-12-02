import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createProjectHookRunner } from "./projectHookRunner";

describe("confined Project checks", () => {
  it.runIf(
    (process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec")) ||
      (process.platform === "linux" &&
        (existsSync("/usr/bin/bwrap") || process.env.OCTANT_REQUIRE_LINUX_ISOLATION === "1")),
  )(
    "denies a protected file, a reachable socket and workspace writes, and ends a timed-out check",
    async () => {
      const fixture = await realpath(await mkdtemp(join(tmpdir(), "octant-project-hook-test-")));
      const listener = createServer((_request, response) => {
        response.setHeader("Connection", "close");
        response.end("reachable");
      });
      try {
        await new Promise<void>((resolve, reject) => {
          listener.once("error", reject);
          listener.listen(0, "127.0.0.1", resolve);
        });
        const address = listener.address();
        if (address === null || typeof address === "string") throw new Error("No network fixture.");
        const endpoint = `http://127.0.0.1:${address.port}/`;
        const control = await fetch(endpoint, { signal: AbortSignal.timeout(5_000) });
        expect(await control.text()).toBe("reachable");
        const home = join(fixture, "home");
        const scriptDirectory = join(fixture, "harness", "scripts");
        const receiptDirectory = join(fixture, "harness", "receipts");
        await Promise.all([
          mkdir(join(home, ".ssh"), { recursive: true }),
          mkdir(scriptDirectory, { recursive: true }),
          mkdir(receiptDirectory, { recursive: true }),
        ]);
        await writeFile(join(home, ".ssh", "id_ed25519"), "dummy-protected-marker");
        await writeFile(join(home, "input"), "readable");
        // The guard resolves built-in protected paths against the host's home.
        // The check itself still receives a separate private HOME.
        vi.stubEnv("HOME", home);
        const run = createProjectHookRunner({
          receiptDirectory,
          scriptDirectory,
          root: join(fixture, "checks"),
        });
        const scope = {
          mode: "work",
          threadId: "thread",
          operationId: "turn",
          root: home,
          current: () => true,
        } as const;
        const checked = await run(scope, {
          kind: "command",
          timeoutSeconds: 5,
          // Seatbelt refuses the read. Bubblewrap covers the file with an empty bind.
          command: `test "$(cat input)" = readable || exit 14
/usr/bin/curl --version >/dev/null || exit 15
test -z "$(cat .ssh/id_ed25519 2>/dev/null)" || exit 10
/usr/bin/curl --noproxy '*' --fail --silent --max-time 1 ${endpoint} >/dev/null 2>&1 && exit 11
(printf write > workspace-output) 2>/dev/null && exit 12
printf scratch > "$TMPDIR/check-output" || exit 13
printf 'confined'`,
        });
        expect(checked).toEqual({ status: "exited", exitCode: 0, output: "confined" });
        await expect(
          run(scope, { kind: "command", command: "sleep 60", timeoutSeconds: 5 }),
        ).resolves.toMatchObject({ status: "timed-out" });
      } finally {
        vi.unstubAllEnvs();
        listener.close();
        await rm(fixture, { force: true, recursive: true });
      }
    },
  );
});
