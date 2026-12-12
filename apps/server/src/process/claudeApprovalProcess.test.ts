import { claudeSandboxToolchainReads } from "../providers/claudeSandboxToolchain";
import { claudeLinuxLifetimeArguments } from "./claudeLinuxLifetime";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

function nativeClaude(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    const metadata = require.resolve(
      `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`,
    );
    const executable = join(dirname(metadata), "claude");
    return existsSync(executable) ? executable : undefined;
  } catch {
    return undefined;
  }
}
const nativeSandboxReady =
  process.platform !== "linux" ||
  process.env["OCTANT_REQUIRE_LINUX_ISOLATION"] === "1" ||
  (spawnSync("/usr/bin/bwrap", ["--unshare-user", "--ro-bind", "/", "/", "--", "/bin/true"], {
    timeout: 2000,
    stdio: "ignore",
  }).status === 0 &&
    spawnSync("socat", ["-V"], { timeout: 2000, stdio: "ignore" }).status === 0);
const executable = nativeClaude();
const fixture = fileURLToPath(
  new URL("../providers/fixtures/nativeClaudeApproval.mjs", import.meta.url),
);

describe.skipIf(process.platform === "win32" || executable === undefined)(
  "native Claude approval dispatch with an offline model fixture",
  () => {
    it.each(["bypassPermissions", "auto"])(
      "keeps a hook-mandated ask at %s per command, refusing one and allowing exactly the answered command",
      (mode) => {
        const result = spawnSync(process.execPath, [fixture, executable ?? "", mode], {
          encoding: "utf8",
          timeout: 30000,
        });
        expect(result.status, result.stderr).toBe(0);
        expect(JSON.parse(result.stdout.trim())).toMatchObject({
          hookCalls: 2,
          permissionCalls: 2,
          commandWrites: "x",
          result: { subtype: "success", is_error: false },
        });
      },
      35000,
    );

    it("proves Full access would run both commands without the hook before consulting the callback", () => {
      const result = spawnSync(
        process.execPath,
        [fixture, executable ?? "", "bypassPermissions", "no-hook"],
        { encoding: "utf8", timeout: 30000 },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toMatchObject({
        hookCalls: 0,
        permissionCalls: 0,
        commandWrites: "xx",
      });
    }, 35000);

    it("delivers Code Mode settings.env and REPL PreToolUse matchers with block-on-failure to the real Claude Code runtime and falls back cleanly on gateway refusal", () => {
      const result = spawnSync(
        process.execPath,
        [fixture, executable ?? "", "default", "code-mode"],
        { encoding: "utf8", timeout: 30000 },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toMatchObject({
        hookOnFailureSupported: true,
        hooksApplied: true,
        hookCalls: 2,
        permissionCalls: 2,
        commandWrites: "x",
        // Against the offline local ANTHROPIC_BASE_URL, Claude Code reads
        // settings.env, negotiates hook_on_failure_supported, reports the
        // gateway refusal via code-mode-opt-in, and falls back to ordinary tools.
        notifications: expect.arrayContaining([
          expect.objectContaining({ key: "code-mode-opt-in" }),
        ]),
        result: { subtype: "success", is_error: false },
      });
    }, 35000);

    it("keeps a tool call blocked when a Code Mode PreToolUse hook fails with onFailure: block", () => {
      const result = spawnSync(
        process.execPath,
        [fixture, executable ?? "", "bypassPermissions", "code-mode-hook-failure"],
        { encoding: "utf8", timeout: 30000 },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toMatchObject({
        hookOnFailureSupported: true,
        hooksApplied: true,
        hookCalls: 2,
        permissionCalls: 0,
        commandWrites: "",
        result: { subtype: "success", is_error: false },
      });
    }, 35000);

    it("suppresses Code Mode on the real Claude Code runtime when process env sets CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0 even if user settings.json and settings.env set 1", () => {
      const result = spawnSync(
        process.execPath,
        [fixture, executable ?? "", "default", "code-mode-suppressed"],
        { encoding: "utf8", timeout: 30000 },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout.trim())).toMatchObject({
        notifications: expect.arrayContaining([
          expect.objectContaining({
            key: "code-mode-opt-in",
            text: expect.stringMatching(/off value in the environment/i),
          }),
        ]),
        result: { subtype: "success", is_error: false },
      });
    }, 35000);
    it.skipIf(!nativeSandboxReady)(
      "permits a native sandbox write inside the Project and denies the same write outside it, with an unrestricted control",
      () => {
        const boundaryOptions = JSON.stringify({
          readRoots: claudeSandboxToolchainReads(),
          ...(process.platform === "linux"
            ? { lifetimeArguments: claudeLinuxLifetimeArguments("__PROJECT_ROOT__") }
            : {}),
        });
        const run = (variant: string) =>
          spawnSync(
            process.execPath,
            [fixture, executable ?? "", "bypassPermissions", variant, boundaryOptions],
            { encoding: "utf8", timeout: 30000 },
          );
        const control = run("no-hook-boundary");
        expect(control.status, control.stderr).toBe(0);
        expect(JSON.parse(control.stdout.trim())).toMatchObject({
          commandWrites: "x",
          outsideWrites: "x",
        });
        const protectedRun = run("native-boundary");
        expect(protectedRun.status, protectedRun.stderr).toBe(0);
        expect(JSON.parse(protectedRun.stdout.trim()), protectedRun.stdout).toMatchObject({
          commandWrites: "x",
          outsideWrites: "",
          result: { subtype: "success", is_error: false },
        });
      },
      65000,
    );

    it.skipIf(process.platform !== "linux")(
      "refuses missing native sandbox prerequisites before model or tool execution, with a matching unrestricted control",
      () => {
        const control = spawnSync(
          process.execPath,
          [fixture, executable ?? "", "bypassPermissions", "no-hook-empty-path"],
          { encoding: "utf8", timeout: 30000 },
        );
        expect(control.status, control.stderr).toBe(0);
        expect(JSON.parse(control.stdout.trim())).toMatchObject({ commandWrites: "xx" });
        const protectedRun = spawnSync(
          process.execPath,
          [fixture, executable ?? "", "bypassPermissions", "missing-sandbox"],
          { encoding: "utf8", timeout: 30000 },
        );
        expect(protectedRun.status, protectedRun.stderr).toBe(0);
        expect(JSON.parse(protectedRun.stdout.trim())).toMatchObject({
          calls: 0,
          hookCalls: 0,
          permissionCalls: 0,
          commandWrites: "",
          result: { subtype: "error_during_execution" },
        });
      },
      65000,
    );
  },
);
