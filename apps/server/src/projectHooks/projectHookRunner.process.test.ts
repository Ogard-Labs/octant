import { createServer } from "node:net";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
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
      const listener = createServer((socket) => socket.end("reachable"));
      try {
        await new Promise<void>((resolve, reject) => {
          listener.once("error", reject);
          listener.listen(0, "127.0.0.1", resolve);
        });
        const address = listener.address();
        if (address === null || typeof address === "string") throw new Error("No network fixture.");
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
        const run = createProjectHookRunner({
          homeDirectory: home,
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
          command: `test "$(cat input)" = readable || exit 14; /usr/bin/curl --version >/dev/null || exit 15; cat .ssh/id_ed25519 >/dev/null 2>&1 && exit 10; /usr/bin/curl --noproxy '*' --silent --max-time 1 http://127.0.0.1:${address.port}/ >/dev/null 2>&1 && exit 11; (printf write > workspace-output) 2>/dev/null && exit 12; printf scratch > "$TMPDIR/check-output" || exit 13; printf 'confined'`,
        });
        expect(checked).toEqual({ status: "exited", exitCode: 0, output: "confined" });
        await expect(
          run(scope, { kind: "command", command: "sleep 60", timeoutSeconds: 5 }),
        ).resolves.toMatchObject({ status: "timed-out" });
      } finally {
        listener.close();
        await rm(fixture, { force: true, recursive: true });
      }
    },
  );
});
