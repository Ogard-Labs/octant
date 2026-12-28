import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ProviderExecutionPolicy, ProviderNativeSetup } from "@octant/contracts";
import {
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_STRICT_FOLDERLESS_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  windowsStrictRuntimeRefusal,
} from "@octant/domain/guardrail-policy";
import { Effect, Result } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { makeAcpConfinementLive, makeAcpProcessLive } from "./acpProcess";
import { acpProviderProfiles } from "./acpProfiles";
import { makeClaudeProcessLive } from "./claudeProcess";
import { makeOpenCodeProcessLive } from "./openCodeProcess";
import { makePiConfinementLive, makePiProcessLive } from "./piProcess";

/**
 * The fake Claude, OpenCode, Pi and Kilo ACP runtimes compiled to Windows
 * programs (`bun build --compile fixtures/fakeClaudeCli.ts`,
 * `fixtures/fakeOpenCodeCli.ts`, `fixtures/fakePiCli.ts`,
 * `fixtures/fakeKiloAcpAgent.ts`), which the Windows CI job builds and names
 * here. Without them the real Windows checks do not run.
 */
const fakeClaude = process.env.OCTANT_FAKE_CLAUDE_EXE;
const fakeOpenCode = process.env.OCTANT_FAKE_OPENCODE_EXE;
const fakePi = process.env.OCTANT_FAKE_PI_EXE;
const fakeAcpAgent = process.env.OCTANT_FAKE_ACP_EXE;
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe.runIf(process.platform === "win32" && fakeClaude !== undefined)(
  "Claude on a Windows host",
  () => {
    it("reads its version unconfined", async () => {
      const version = await Effect.runPromise(
        makeClaudeProcessLive({ platform: "win32" }).probeVersion(fakeClaude ?? ""),
      );
      expect(version).toMatch(/^\d+\.\d+\.\d+/);
    }, 60_000);
  },
);

describe.runIf(process.platform === "win32" && fakeOpenCode !== undefined)(
  "OpenCode on a Windows host",
  () => {
    const startAndStop = async (level: {
      readonly mode?: "chat" | "code";
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
    }) => {
      const root = mkdtempSync(join(tmpdir(), "octant-opencode-windows-"));
      directories.push(root);
      return await Effect.runPromise(
        Effect.result(
          Effect.scoped(
            makeOpenCodeProcessLive({
              platform: "win32",
              runtimeConfigResolver: async () => undefined,
              startupTimeoutMs: 20_000,
            })
              .start({ binaryPath: fakeOpenCode ?? "", cwd: root, mode: "code", ...level })
              .pipe(Effect.map((connection) => connection.pid)),
          ),
        ),
      );
    };

    it("starts at Full access, below it, and in Chat outside Strict with no sandbox, and stops its whole tree", async () => {
      for (const level of [
        { executionPolicy: "full-access" },
        { executionPolicy: "approval-gated", strict: false },
        { mode: "chat", executionPolicy: "approval-gated", strict: false },
      ] as const) {
        const started = await startAndStop(level);
        if (Result.isFailure(started)) throw new Error(started.failure.message);
        expect(running(started.success)).toBe(false);
      }
    }, 90_000);

    it("refuses Strict and a kept sandbox by name before OpenCode runs", async () => {
      for (const [level, message] of [
        [{ executionPolicy: "approval-gated" }, WINDOWS_STRICT_REFUSAL],
        [{ executionPolicy: "full-access", strict: true }, windowsStrictRuntimeRefusal("opencode")],
        [
          { mode: "chat", executionPolicy: "approval-gated", strict: true },
          WINDOWS_STRICT_FOLDERLESS_REFUSAL,
        ],
        [
          { executionPolicy: "full-access", fullAccessSandbox: true, strict: false },
          WINDOWS_KEPT_SANDBOX_REFUSAL,
        ],
      ] as const) {
        const refused = await startAndStop(level);
        expect(Result.isFailure(refused)).toBe(true);
        if (Result.isFailure(refused)) expect(refused.failure.message).toBe(message);
      }
    }, 60_000);
  },
);

describe.runIf(process.platform === "win32" && fakePi !== undefined)("Pi on a Windows host", () => {
  const startAndStop = async (level: {
    readonly mode: "chat" | "code";
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly strict?: boolean;
  }) => {
    // Pi's launch takes only canonical folders, so the test names them as the
    // host reads them back, whatever short form the runner's temp path has.
    const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-pi-windows-")));
    directories.push(base);
    const root = join(base, "project");
    mkdirSync(root);
    return await Effect.runPromise(
      Effect.result(
        Effect.scoped(
          makePiProcessLive({
            platform: "win32",
            confinement: makePiConfinementLive({
              platform: "win32",
              credentialPath: join(base, "auth.json"),
              modelsPath: join(base, "models.json"),
              ownSetupPath: join(base, "own"),
            }),
            versionTimeoutMs: 30_000,
          })
            .start({
              // The CI job names it with forward slashes; Pi takes only a
              // normalized absolute path.
              binaryPath: resolve(fakePi ?? ""),
              root,
              piHome: join(base, "home"),
              sessionDirectory: join(base, "home", "sessions"),
              sessionId: "session-1",
              ...level,
            })
            .pipe(Effect.map((connection) => connection.pid)),
        ),
      ),
    );
  };

  it("starts at Full access, below it and in Chat outside Strict with no sandbox, and stops its whole tree", async () => {
    for (const level of [
      { mode: "code", executionPolicy: "full-access" },
      { mode: "code", executionPolicy: "approval-gated", strict: false },
      { mode: "chat", executionPolicy: "approval-gated", strict: false },
    ] as const) {
      const started = await startAndStop(level);
      if (Result.isFailure(started)) throw new Error(started.failure.message);
      await vi.waitFor(() => expect(running(started.success)).toBe(false), { timeout: 20_000 });
    }
  }, 120_000);

  it("refuses Strict by name before Pi runs", async () => {
    const refused = await startAndStop({ mode: "code", executionPolicy: "approval-gated" });
    expect(Result.isFailure(refused)).toBe(true);
    if (Result.isFailure(refused)) expect(refused.failure.message).toBe(WINDOWS_STRICT_REFUSAL);
  }, 60_000);
});

describe.runIf(process.platform === "win32" && fakeAcpAgent !== undefined)(
  "An ACP agent on a Windows host",
  () => {
    const startAndStop = async (level: {
      readonly mode: "chat" | "code";
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly strict?: boolean;
      readonly nativeSetup?: ProviderNativeSetup;
    }) => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-windows-")));
      directories.push(base);
      return await Effect.runPromise(
        Effect.result(
          Effect.scoped(
            makeAcpProcessLive({
              platform: "win32",
              startupTimeoutMs: 30_000,
              // The runner has no Kilo sign-in; a private data folder stands in.
              confinement: makeAcpConfinementLive({
                platform: "win32",
                hostAuthenticationPath: join(base, "kilo-data"),
              }),
            })
              .start({
                profile: acpProviderProfiles.kilo,
                binaryPath: resolve(fakeAcpAgent ?? ""),
                root: base,
                managedHome: join(base, "managed-home"),
                ...level,
              })
              .pipe(Effect.map((connection) => connection.pid)),
          ),
        ),
      );
    };

    it("starts at Full access, below it, and in Chat outside Strict with no sandbox, answers initialize, and stops its whole tree", async () => {
      // Kilo holds a Project's own setup back, so below Full access Windows
      // starts it only with the person's own setup on.
      const ownSetup = {
        subagents: true,
        webTools: true,
        skills: true,
        toolServers: true,
        hooks: true,
        projectCode: true,
      } as const;
      for (const level of [
        { mode: "code", executionPolicy: "full-access" },
        { mode: "code", executionPolicy: "approval-gated", strict: false, nativeSetup: ownSetup },
        { mode: "chat", executionPolicy: "approval-gated", strict: false },
      ] as const) {
        const started = await startAndStop(level);
        if (Result.isFailure(started)) throw new Error(started.failure.message);
        await vi.waitFor(() => expect(running(started.success)).toBe(false), { timeout: 20_000 });
      }
    }, 120_000);

    it("refuses Strict by name before the agent runs", async () => {
      for (const [level, message] of [
        [{ mode: "code", executionPolicy: "approval-gated" }, WINDOWS_STRICT_REFUSAL],
        [
          { mode: "code", executionPolicy: "full-access", strict: true },
          windowsStrictRuntimeRefusal("acp-agent"),
        ],
        [
          { mode: "chat", executionPolicy: "approval-gated", strict: true },
          WINDOWS_STRICT_FOLDERLESS_REFUSAL,
        ],
        [{ mode: "chat", executionPolicy: "approval-gated" }, WINDOWS_STRICT_FOLDERLESS_REFUSAL],
      ] as const) {
        const refused = await startAndStop(level);
        expect(Result.isFailure(refused)).toBe(true);
        if (Result.isFailure(refused)) expect(refused.failure.message).toBe(message);
      }
    }, 60_000);
  },
);
