import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeGitHistoryQuery } from "@octant/contracts/git-history";
import { describe, expect, it } from "vitest";
import type { ServerConnection } from "./serverConnection";
import { createServerGitHistory, createServerGitService } from "./serverGit";
import { serverReadArguments } from "./serverGitReads";

describe("server Git observations", () => {
  it.each(["diff", "diff-tree", "show", "log"])("uses built-in output for %s", (command) => {
    const args = serverReadArguments([
      "-C",
      "/repo",
      "-c",
      "core.quotePath=false",
      command,
      "--",
      "log",
    ]);
    expect(args).toContain("core.fsmonitor=false");
    expect(args).toContain("log.showSignature=false");
    expect(args.slice(args.indexOf(command))).toEqual([
      command,
      "--no-ext-diff",
      "--no-textconv",
      ...(command === "diff" ? ["--ignore-submodules=dirty"] : []),
      "--",
      "log",
    ]);
  });

  it.skipIf(process.platform === "win32")(
    "uses the server's own global filters and stops on repository filters or unreadable config",
    async ({ onTestFinished }) => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "octant server git ")));
      onTestFinished(() => rmSync(root, { recursive: true, force: true }));
      const env = {
        ...process.env,
        GIT_CONFIG_GLOBAL: join(root, "user-config"),
        GIT_CONFIG_NOSYSTEM: "1",
      };
      const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { env });
      git("init", "-q", "-b", "main");
      git("config", "--global", "filter.normal.clean", "tr a-z A-Z");
      writeFileSync(join(root, ".gitattributes"), "note.txt filter=normal\n");
      writeFileSync(join(root, "note.txt"), "one\n");
      git("add", ".gitattributes", "note.txt");
      git(
        "-c",
        "user.name=Example",
        "-c",
        "user.email=example@example.com",
        "commit",
        "-qm",
        "Start",
      );
      writeFileSync(join(root, "note.txt"), "two lines\n");
      git("config", "log.showSignature", "true");
      git("config", "diff.external", "unused");
      git("config", "diff.normal.textconv", "unused");
      writeFileSync(join(root, ".gitattributes"), "note.txt filter=normal diff=normal\n");

      // Execute the real POSIX scripts in a disposable checkout without SSH.
      const connection: Pick<ServerConnection, "run"> = {
        run: async (_, input) => {
          const call = spawnSync("/bin/sh", ["-c", input.script, "sh", ...(input.args ?? [])], {
            env,
            input: input.stdin,
          });
          return {
            status: "ran",
            exitCode: call.status ?? 1,
            output: call.stdout,
            errorOutput: call.stderr.toString(),
            truncated: false,
          };
        },
      };
      const options = { connection, server: () => ({ alias: "fixture", user: "tester" }) };
      const observe = () => createServerGitService(options).observe(root);
      const history = () =>
        createServerGitHistory(options).read(
          root,
          decodeGitHistoryQuery({
            kind: "history",
            threadId: "c0000000-0000-4000-8000-000000000001",
            checkoutId: "c0000000-0000-4000-8000-000000000002",
          }),
        );
      expect(await observe()).toMatchObject({
        status: "ready",
        diff: { text: expect.stringContaining("+TWO LINES") },
      });
      expect(await history()).toMatchObject({ status: "history" });
      for (const kind of ["clean", "smudge", "process"]) {
        git("config", "filter.custom." + kind, "unused");
        expect((await observe()).status).not.toBe("ready");
        expect((await history()).status).not.toBe("history");
        git("config", "--unset", "filter.custom." + kind);
      }
      git("config", "extensions.worktreeConfig", "true");
      git("config", "--worktree", "filter.custom.clean", "unused");
      expect((await observe()).status).not.toBe("ready");
      git("config", "--worktree", "--unset", "filter.custom.clean");
      expect((await observe()).status).toBe("ready");
      writeFileSync(join(root, ".git", "config"), "[invalid");
      expect((await observe()).status).not.toBe("ready");
    },
  );
});
