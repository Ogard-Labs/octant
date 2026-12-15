import { configureSandboxRestrictionsAuthority } from "../process/sandboxRuntimePolicy";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ProviderFailure } from "@octant/contracts";
import { decodeSandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import { compileSandboxLaunchPolicy } from "../process/sandboxLaunchPolicy";
import type { SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { Effect, Result, Fiber } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import {
  seatbeltAllowLiteralReadRule,
  seatbeltExecRule,
  type ProcessConfinementPort,
  type ProcessConfinementPrepareInput,
} from "../process/seatbeltProfile";
import {
  claudeLoginKeychainPath,
  makeClaudeProcessLive,
  type ClaudeProcessOptions,
  type ClaudeRuntimeConfinement,
} from "./claudeProcess";

const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeClaudeCli.ts", import.meta.url));
const planProbePath = fileURLToPath(new URL("./fixtures/confinedPlanProbe.sh", import.meta.url));
const planCommandsPath = fileURLToPath(
  new URL("./fixtures/confinedPlanCommands.sh", import.meta.url),
);
const directories: string[] = [];

/**
 * These suites assert probe lifecycle, not the profile. The live builder
 * refuses on a host without `sandbox-exec`, and a real profile would deny the
 * fixture the records file it writes beside itself, so the launch is prepared
 * with the confinement passed straight through. Cases that assert the runtime
 * profile pass the shimmed builder instead.
 */
const passthroughConfinement: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

function fixture(mode = "ready"): {
  readonly binaryPath: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly root: string;
} {
  const root = mkdtempSync(join(tmpdir(), "octant-claude-"));
  directories.push(root);
  const binaryPath = join(root, "claude-fixture");
  writeFileSync(
    binaryPath,
    `#!/bin/sh\nFAKE_CLAUDE_MODE='${mode}' FAKE_CLAUDE_ROOT='${root}' exec '${fakeCliPath}' "$@"\n`,
  );
  chmodSync(binaryPath, 0o755);
  // A Plan launch creates its runtime folders in the account directory, so
  // every fixture names one of its own rather than the person's `~/.claude`.
  const configDirectory = mkdtempSync(join(tmpdir(), "octant-claude-config-"));
  directories.push(configDirectory);
  return {
    binaryPath,
    root,
    environment: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      CLAUDE_CONFIG_DIR: configDirectory,
    },
  };
}

function records(root: string): readonly Record<string, unknown>[] {
  try {
    return readFileSync(join(root, "records.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  } catch {
    return [];
  }
}

function pids(root: string): number[] {
  return records(root)
    .filter((record) => record.kind === "pid")
    .map((record) => Number(record.pid));
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function expectMissing(pid: number): Promise<void> {
  await expect.poll(() => isRunning(pid), { timeout: 3_000 }).toBe(false);
}

async function waitForPids(root: string, count: number): Promise<number[]> {
  await expect.poll(() => pids(root).length, { timeout: 3_000 }).toBeGreaterThanOrEqual(count);
  return pids(root);
}

function waitForExit(process: SpawnedProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    process.once("error", reject);
    process.once("exit", () => resolve());
  });
}

async function stopFixture(
  child: SpawnedProcess,
  signal: NodeJS.Signals = "SIGTERM",
): Promise<void> {
  const exited = waitForExit(child);
  child.kill(signal);
  await exited;
}

async function failureOf<A>(effect: Effect.Effect<A, ProviderFailure, never>) {
  const either = await Effect.runPromise(Effect.result(effect));
  expect(Result.isFailure(either)).toBe(true);
  if (Result.isSuccess(either)) throw new Error("Expected a typed provider failure.");
  return either.failure;
}

function makePort(
  target: ReturnType<typeof fixture>,
  overrides: Omit<ClaudeProcessOptions, "inheritedEnvironment"> = {},
) {
  return makeClaudeProcessLive({
    inheritedEnvironment: target.environment,
    confinement: passthroughConfinement,
    probeOutputBytes: 256,
    runtimeStderrBytes: 64,
    shutdownTimeoutMs: 2_000,
    ...overrides,
  });
}

/** A posture whose launch Octant does not confine, so the spawn runs unwrapped. */
function approvalGated(target: ReturnType<typeof fixture>): ClaudeRuntimeConfinement {
  return { projectRoot: target.root, executionPolicy: "approval-gated" };
}

function spawnTarget(
  target: ReturnType<typeof fixture>,
  overrides: Omit<ClaudeProcessOptions, "inheritedEnvironment"> = {},
): { readonly process: SpawnedProcess; readonly controller: AbortController } {
  const controller = new AbortController();
  const process = makePort(target, overrides).spawn(approvalGated(target))({
    command: target.binaryPath,
    args: ["sdk-test"],
    cwd: target.root,
    env: target.environment,
    signal: controller.signal,
  });
  return { process, controller };
}

beforeAll(() => {
  chmodSync(fakeCliPath, 0o755);
  accessSync(fakeCliPath);
});

afterAll(() => {
  for (const root of directories.splice(0)) {
    for (const pid of pids(root)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
    rmSync(root, { recursive: true, force: true });
  }
});

describe("ClaudeProcessPort probes", () => {
  it("rejects relative and non-executable configured binaries", async () => {
    const target = fixture();
    const port = makePort(target);
    expect(await failureOf(port.probeVersion("claude"))).toEqual({
      category: "invalid-configuration",
      message: "Claude binary path must be absolute.",
    });
    expect(await failureOf(port.probeSubscription("claude", target.environment))).toEqual({
      category: "invalid-configuration",
      message: "Claude binary path must be absolute.",
    });
    expect(() =>
      port.spawn(approvalGated(target))({
        command: "claude",
        args: ["sdk-test"],
        env: target.environment,
        signal: new AbortController().signal,
      }),
    ).toThrow("Claude binary path must be absolute.");

    const nonExecutable = join(target.root, "claude");
    writeFileSync(nonExecutable, "not executable");
    expect((await failureOf(port.probeVersion(nonExecutable))).category).toBe(
      "invalid-configuration",
    );
  });

  it("runs only the bounded version and documented JSON authentication probes", async () => {
    const ready = fixture();
    const readyPort = makePort(ready);
    await expect(Effect.runPromise(readyPort.probeVersion(ready.binaryPath))).resolves.toBe(
      "2.1.210",
    );
    await expect(
      Effect.runPromise(readyPort.probeSubscription(ready.binaryPath, ready.environment)),
    ).resolves.toBe("authenticated");
    expect(records(ready.root).filter((record) => record.kind === "invocation")).toEqual([
      { kind: "invocation", args: ["--version"] },
      { kind: "invocation", args: ["auth", "status", "--json"] },
    ]);

    const missing = fixture("auth-unauthenticated");
    await expect(
      Effect.runPromise(
        makePort(missing).probeSubscription(missing.binaryPath, missing.environment),
      ),
    ).resolves.toBe("unauthenticated");
  });

  it("keeps Claude's required guards on the version read", async () => {
    // The version read keeps a static guard only when its family names it. The
    // updater and telemetry switches are Claude's, and a read given no home and
    // no network can stall or fail on either, which reports it unavailable.
    const target = fixture();
    const root = mkdtempSync(join(tmpdir(), "octant-claude-guards-"));
    directories.push(root);
    const recorded = join(root, "guards.txt");
    const binaryPath = join(root, "claude-guards");
    writeFileSync(
      binaryPath,
      `#!/bin/sh\nprintf '%s,%s,%s' "\${DISABLE_AUTOUPDATER-unset}" "\${DISABLE_TELEMETRY-unset}" "\${CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC-unset}" > '${recorded}'\nprintf '2.1.210\\n'\n`,
      { mode: 0o755 },
    );
    chmodSync(binaryPath, 0o755);

    await Effect.runPromise(makePort(target).probeVersion(binaryPath));

    // The non-essential traffic umbrella is the person's to set, not Octant's,
    // so no launch shape names it.
    expect(readFileSync(recorded, "utf8")).toBe("1,1,unset");
  });

  it("preserves a fast version probe when receipt persistence loses the exit race", async () => {
    const target = fixture();
    await expect(
      Effect.runPromise(
        makePort(target, {
          onProcessStarted: async () => {
            throw new Error("receipt raced process exit");
          },
        }).probeVersion(target.binaryPath),
      ),
    ).resolves.toBe("2.1.210");
  });

  it("rejects malformed authentication JSON without returning account fields", async () => {
    const target = fixture("auth-malformed");
    const failure = await failureOf(
      makePort(target).probeSubscription(target.binaryPath, target.environment),
    );
    expect(failure).toEqual({
      category: "protocol",
      message: "Claude authentication status response was invalid.",
    });
    expect(JSON.stringify(failure)).not.toMatch(/email|subscription|sentinel/);
  });

  it("allows valid authentication probes to use the production timeout budget", async () => {
    const target = fixture("auth-delayed-authenticated");

    await expect(
      Effect.runPromise(makePort(target).probeSubscription(target.binaryPath, target.environment)),
    ).resolves.toBe("authenticated");
  });

  it.each([
    ["version-stdout-overflow", "probeVersion"],
    ["version-stderr-overflow", "probeVersion"],
    ["auth-stdout-overflow", "probeSubscription"],
    ["auth-stderr-overflow", "probeSubscription"],
  ] as const)("bounds probe output without exposing it: %s", async (mode, operation) => {
    const target = fixture(mode);
    const port = makePort(target);
    const failure = await failureOf(
      operation === "probeVersion"
        ? port.probeVersion(target.binaryPath)
        : port.probeSubscription(target.binaryPath, target.environment),
    );
    expect(failure.category).toBe("protocol");
    expect(JSON.stringify(failure)).not.toMatch(/private-|sentinel/);
  });

  it.each([
    ["version-timeout", "probeVersion"],
    ["auth-timeout", "probeSubscription"],
  ] as const)("times out and removes the complete probe process group: %s", async (mode, op) => {
    const target = fixture(mode);
    const port = makePort(target, { probeTimeoutMs: 3_000, shutdownTimeoutMs: 2_000 });
    const failure = await failureOf(
      op === "probeVersion"
        ? port.probeVersion(target.binaryPath)
        : port.probeSubscription(target.binaryPath, target.environment),
    );
    expect(failure).toEqual({
      category: "unavailable",
      message: `Claude ${op === "probeVersion" ? "version" : "authentication"} probe timed out.`,
    });
    for (const pid of await waitForPids(target.root, 2)) await expectMissing(pid);
  });

  it("awaits in-flight probe cleanup when interrupted during shutdown", async () => {
    const target = fixture("version-root-exits-first");
    const port = makePort(target, { probeTimeoutMs: 3_000, shutdownTimeoutMs: 2_000 });

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(port.probeVersion(target.binaryPath));
          const processIds = yield* Effect.promise(() => waitForPids(target.root, 2));
          const rootPid = processIds[0];
          if (rootPid === undefined) throw new Error("Expected the probe root process ID.");
          yield* Effect.promise(() =>
            expect.poll(() => isRunning(rootPid), { timeout: 3_000 }).toBe(false),
          );
          yield* Effect.promise(() =>
            expect
              .poll(
                () =>
                  records(target.root).some(
                    (record) => record.kind === "signal" && record.target === "slow-descendant",
                  ),
                { timeout: 3_000 },
              )
              .toBe(true),
          );

          yield* Fiber.interrupt(fiber);

          expect(processIds.some(isRunning)).toBe(false);
        }),
      ),
    );
  });
});

/**
 * A runtime installed as a native executable: the configured file is no
 * script, and the launch is redirected to the fixture so the probes it runs
 * are recorded. The redirect sits where the sandbox profile would, so the
 * configured file's identity is what the port reads.
 */
function nativeFixture(mode = "ready") {
  const target = fixture(mode);
  const nativePath = join(target.root, "claude-native");
  writeFileSync(nativePath, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01]));
  chmodSync(nativePath, 0o755);
  const confinement: ProcessConfinementPort = {
    prepare: (input) => ({
      command: input.executable === nativePath ? target.binaryPath : input.executable,
      args: input.args,
    }),
  };
  const setMode = (next: string) =>
    writeFileSync(
      target.binaryPath,
      `#!/bin/sh\nFAKE_CLAUDE_MODE='${next}' FAKE_CLAUDE_ROOT='${target.root}' exec '${fakeCliPath}' "$@"\n`,
    );
  return { ...target, nativePath, confinement, setMode };
}

function invocations(root: string): ReadonlyArray<string> {
  return records(root)
    .filter((record) => record.kind === "invocation")
    .map((record) => (record.args as string[]).join(" "));
}

describe("ClaudeProcessPort remembered probe answers", () => {
  const account = "80000000-0000-4000-8000-000000000701";

  it("a second turn with the same runtime and account starts no version or sign-in probe", async () => {
    const target = nativeFixture();
    const port = makePort(target, { confinement: target.confinement });
    for (let turn = 0; turn < 2; turn += 1) {
      await expect(Effect.runPromise(port.probeVersion(target.nativePath))).resolves.toBe(
        "2.1.210",
      );
      await expect(
        Effect.runPromise(
          port.probeSubscription(target.nativePath, target.environment, undefined, account),
        ),
      ).resolves.toBe("authenticated");
    }
    expect(invocations(target.root)).toEqual(["--version", "auth status --json"]);

    // Another account, or the same account with another environment, checks its own sign-in.
    await Effect.runPromise(
      port.probeSubscription(target.nativePath, target.environment, undefined, "other-account"),
    );
    await Effect.runPromise(
      port.probeSubscription(
        target.nativePath,
        { ...target.environment, CLAUDE_CONFIG_DIR: join(target.root, "other") },
        undefined,
        account,
      ),
    );
    expect(invocations(target.root)).toHaveLength(4);

    // Forgetting drops the runtime's version and every sign-in of the account.
    port.forget(target.nativePath, account);
    await Effect.runPromise(port.probeVersion(target.nativePath));
    await Effect.runPromise(
      port.probeSubscription(target.nativePath, target.environment, undefined, account),
    );
    expect(invocations(target.root).slice(4)).toEqual(["--version", "auth status --json"]);
  });

  it("a replaced runtime binary is probed again before its next turn", async () => {
    const target = nativeFixture();
    const port = makePort(target, { confinement: target.confinement });
    const probeBoth = async () => {
      await Effect.runPromise(port.probeVersion(target.nativePath));
      await Effect.runPromise(
        port.probeSubscription(target.nativePath, target.environment, undefined, account),
      );
    };
    await probeBoth();
    await probeBoth();
    expect(invocations(target.root)).toEqual(["--version", "auth status --json"]);
    // An update writes a new file and moves it over the old one.
    const replacement = `${target.nativePath}.next`;
    writeFileSync(replacement, Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 0x07, 0x00, 0x00, 0x01, 0x02]));
    chmodSync(replacement, 0o755);
    renameSync(replacement, target.nativePath);
    await probeBoth();
    expect(invocations(target.root)).toEqual([
      "--version",
      "auth status --json",
      "--version",
      "auth status --json",
    ]);
  });

  it("a runtime launched through a script is probed every turn", async () => {
    const target = fixture();
    const port = makePort(target);
    for (let turn = 0; turn < 2; turn += 1) {
      await Effect.runPromise(port.probeVersion(target.binaryPath));
      await Effect.runPromise(
        port.probeSubscription(target.binaryPath, target.environment, undefined, account),
      );
    }
    expect(invocations(target.root)).toEqual([
      "--version",
      "auth status --json",
      "--version",
      "auth status --json",
    ]);
  });

  it("a Plan turn checks its sign-in inside its own sandbox every turn", async () => {
    const target = nativeFixture();
    const prepared: ProcessConfinementPrepareInput[] = [];
    const port = makePort(target, {
      confinement: {
        prepare: (input) => {
          prepared.push(input);
          return target.confinement.prepare(input);
        },
      },
    });
    const plan: ClaudeRuntimeConfinement = { projectRoot: target.root, executionPolicy: "plan" };
    // A standalone check's "signed in" is remembered for the account.
    for (let turn = 0; turn < 2; turn += 1) {
      await Effect.runPromise(
        port.probeSubscription(target.nativePath, target.environment, undefined, account),
      );
    }
    expect(invocations(target.root)).toEqual(["auth status --json"]);
    prepared.length = 0;
    for (let turn = 0; turn < 2; turn += 1) {
      await expect(
        Effect.runPromise(
          port.probeSubscription(target.nativePath, target.environment, plan, account),
        ),
      ).resolves.toBe("authenticated");
    }
    expect(invocations(target.root)).toHaveLength(3);
    expect(prepared.map((input) => input.boundRoot)).toEqual([
      realpathSync(target.root),
      realpathSync(target.root),
    ]);
  });

  it("a sign-in check still running when its account is forgotten is not remembered", async () => {
    const target = nativeFixture("auth-delayed-authenticated");
    const port = makePort(target, { confinement: target.confinement });
    const check = () =>
      Effect.runPromise(
        port.probeSubscription(target.nativePath, target.environment, undefined, account),
      );
    const running = check();
    // The check answers after about a second; a turn on another thread fails
    // as signed out while it runs.
    await new Promise((resolve) => setTimeout(resolve, 200));
    port.forget(target.nativePath, account);
    await expect(running).resolves.toBe("authenticated");
    target.setMode("ready");
    await expect(check()).resolves.toBe("authenticated");
    expect(invocations(target.root)).toEqual(["auth status --json", "auth status --json"]);
  });

  it("a signed-out answer is never remembered", async () => {
    const target = nativeFixture("auth-unauthenticated");
    const port = makePort(target, { confinement: target.confinement });
    const check = () =>
      Effect.runPromise(
        port.probeSubscription(target.nativePath, target.environment, undefined, account),
      );
    await expect(check()).resolves.toBe("unauthenticated");
    await expect(check()).resolves.toBe("unauthenticated");
    target.setMode("ready");
    await expect(check()).resolves.toBe("authenticated");
    // A remembered "signed in" is dropped by the next signed-out answer.
    target.setMode("auth-unauthenticated");
    port.forget(target.nativePath, account);
    await expect(check()).resolves.toBe("unauthenticated");
    await expect(check()).resolves.toBe("unauthenticated");
    expect(invocations(target.root)).toHaveLength(5);
  });

  it("checks sign-in for the Settings check every time, without an account to remember it under", async () => {
    const target = nativeFixture();
    const port = makePort(target, { confinement: target.confinement });
    await Effect.runPromise(port.probeSubscription(target.nativePath, target.environment));
    await Effect.runPromise(port.probeSubscription(target.nativePath, target.environment));
    expect(invocations(target.root)).toEqual(["auth status --json", "auth status --json"]);
  });
});

describe("ClaudeProcessPort spawn", () => {
  it("rejects credential material in process arguments before spawning", () => {
    const target = fixture();
    const credential = "broker-resolved-argument-sentinel";

    expect(() =>
      makePort(target).spawn(approvalGated(target))({
        command: target.binaryPath,
        args: ["sdk-test", `--credential=${credential}`],
        cwd: target.root,
        env: { ...target.environment, ANTHROPIC_API_KEY: credential },
        signal: new AbortController().signal,
      }),
    ).toThrow("Claude process arguments must not contain credentials.");
    expect(pids(target.root)).toEqual([]);
  });

  it("creates a detached owned process group and terminates it gracefully", async () => {
    const target = fixture();
    const { process: child } = spawnTarget(target, { shutdownTimeoutMs: 2_000 });
    const pid = (await waitForPids(target.root, 1))[0];
    if (pid === undefined) throw new Error("Expected the owned Claude process ID.");

    const processGroup = Number(
      execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).trim(),
    );
    expect(processGroup).toBe(pid);

    const exited = waitForExit(child);
    expect(child.kill("SIGTERM")).toBe(true);
    await exited;
    await expectMissing(pid);
    expect(records(target.root)).toContainEqual({ kind: "signal", signal: "SIGTERM" });
  });

  it("escalates termination and leaves no stubborn descendant", async () => {
    const target = fixture("spawn-stubborn");
    const { process: child } = spawnTarget(target, { shutdownTimeoutMs: 2_000 });
    const processIds = await waitForPids(target.root, 2);
    const exited = waitForExit(child);

    expect(child.kill("SIGTERM")).toBe(true);
    await exited;
    for (const pid of processIds) await expectMissing(pid);
  });

  it("withholds root exit until a stubborn detached descendant is removed", async () => {
    const target = fixture("spawn-root-exits-first");
    const { process: child } = spawnTarget(target, { shutdownTimeoutMs: 2_000 });
    const processIds = await waitForPids(target.root, 2);

    await waitForExit(child);

    expect(processIds.some(isRunning)).toBe(false);
  });

  it("owns forwarded-signal cleanup and leaves no survivor", async () => {
    const target = fixture("spawn-stubborn");
    const { process: child, controller } = spawnTarget(target, { shutdownTimeoutMs: 2_000 });
    const processIds = await waitForPids(target.root, 2);
    const exited = waitForExit(child);

    controller.abort();
    await exited;
    for (const pid of processIds) await expectMissing(pid);
  });

  it("stops cleanly when the runtime ended on its own and is not reaped yet", async () => {
    const target = fixture();
    const { process: child } = spawnTarget(target, { shutdownTimeoutMs: 100 });
    const pid = (await waitForPids(target.root, 1))[0];
    if (pid === undefined) throw new Error("Expected the owned Claude process ID.");
    const errors: unknown[] = [];
    child.on("error", (error) => errors.push(error));
    const exited = waitForExit(child);

    // The runtime ends just before the stop, and this process has not reaped
    // it yet: on macOS its process group then answers EPERM, not ESRCH, until
    // it is reaped.
    process.kill(pid, "SIGKILL");
    const until = Date.now() + 200;
    while (Date.now() < until) {
      // Hold the event loop, which is what reaps the ended runtime.
    }
    child.kill("SIGTERM");
    await exited;

    expect(errors).toEqual([]);
  });

  it("terminates a runtime when ownership receipt tracking fails", async () => {
    const target = fixture();
    const { process: child } = spawnTarget(target, {
      onProcessStarted: async () => {
        throw new Error("receipt unavailable");
      },
    });
    await waitForExit(child);
    expect(pids(target.root).every((pid) => !isRunning(pid))).toBe(true);
  });

  it("reports only bounded runtime stderr metadata", async () => {
    const target = fixture("spawn-stderr");
    const diagnostics: string[] = [];
    const { process: child } = spawnTarget(target, {
      onDiagnostic: (message) => diagnostics.push(message),
    });
    const pid = (await waitForPids(target.root, 1))[0];
    if (pid === undefined) throw new Error("Expected the owned Claude process ID.");
    const exited = waitForExit(child);

    await expect
      .poll(() => records(target.root).some((entry) => entry.kind === "stderr-ready"))
      .toBe(true);
    child.kill("SIGTERM");
    await exited;
    await expectMissing(pid);
    expect(diagnostics).toContain("Claude runtime stderr captured (64 bytes, truncated).");
    expect(diagnostics.join(" ")).not.toMatch(/private-runtime|sentinel/);
  });
});

describe("Claude runtime confinement", () => {
  function recordingConfinement(): {
    readonly port: ProcessConfinementPort;
    readonly prepared: ProcessConfinementPrepareInput[];
    readonly sandboxPath: string;
  } {
    const fake = createFakeSandboxConfinement("octant-claude-confinement-");
    directories.push(fake.root);
    const prepared: ProcessConfinementPrepareInput[] = [];
    return {
      prepared,
      sandboxPath: fake.sandboxPath,
      port: {
        prepare: (input) => {
          prepared.push(input);
          return fake.confinement.prepare(input);
        },
      },
    };
  }

  it("binds a Plan turn's checkout to a read-only launch that may reach its provider", async () => {
    const target = fixture();
    const confinement = recordingConfinement();

    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "plan",
    })({
      command: target.binaryPath,
      args: ["sdk-test"],
      cwd: target.root,
      env: target.environment,
      signal: new AbortController().signal,
    });
    await stopFixture(child);

    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    expect(launch.boundRoot).toBe(realpathSync(target.root));
    expect(launch.writeBoundRoot).toBe(false);
    expect(launch.allowProcessExec).toBe(false);
    // Fork is open only where the runtime reads its sign-in from the macOS
    // Keychain, which it does by starting `/usr/bin/security`.
    expect(launch.allowProcessFork).toBe(process.platform === "darwin");
    // The runtime answers a Plan turn by calling its own control plane, which a
    // `none` egress would refuse before the first token.
    expect(launch.networkEgress).toBe("allow");
  });

  it("runs a Plan launch on its own egress listener and hands every posture the proxy variables when the host routes Claude", async () => {
    const target = fixture();
    const network = {
      endpoint: { kind: "loopback", port: 47004 },
      environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47004" },
    } as const;
    const reporter = join(target.root, "report-proxy.sh");
    writeFileSync(reporter, "#!/bin/sh\nprintf 'proxy=%s\\n' \"$HTTPS_PROXY\"\n");
    chmodSync(reporter, 0o755);
    const outputs: string[] = [];
    for (const executionPolicy of ["plan", "approval-gated"] as const) {
      const confinement = recordingConfinement();
      const child = makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy,
        network,
      })({
        command: reporter,
        args: [],
        cwd: target.root,
        env: target.environment,
        signal: new AbortController().signal,
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer | string) => {
        output += chunk.toString();
      });
      await waitForExit(child);
      outputs.push(output);
      if (executionPolicy === "plan") {
        expect(confinement.prepared[0]?.networkEgress).toEqual({
          kind: "proxied",
          endpoint: network.endpoint,
        });
      } else {
        // Outside Plan Claude's own sandbox holds its commands, so the process is not wrapped.
        expect(confinement.prepared).toEqual([]);
      }
    }
    expect(outputs).toEqual([
      `proxy=${network.environment.HTTPS_PROXY}\n`,
      `proxy=${network.environment.HTTPS_PROXY}\n`,
    ]);
  });

  it("refuses a Strict native runtime that the selected Project could rewrite", () => {
    const f = fixture();
    const authority = mkdtempSync(join(tmpdir(), "octant-native-runtime-authority-"));
    directories.push(authority);
    const selection = decodeSandboxPolicySelection({
      policy: {
        schemaVersion: 1,
        revision: 1,
        filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
        network: "existing-policy",
        credentials: "existing-policy",
        hostServices: "existing-policy",
      },
      context: {
        root: realpathSync(f.root),
        hostId: "host",
        projectId: "20000000-0000-4000-8000-000000000001",
        checkoutId: "checkout",
        sessionId: "native-runtime:epoch",
        provider: "claude",
      },
    });
    configureSandboxRestrictionsAuthority({
      validateSelection: () => true,
      registerCleanup: () => () => undefined,
      storageDirectory: () => authority,
      active: () => selection,
      beginTurn: () => ({ status: "refused", message: "unused" }),
      deny: () => undefined,
    });
    try {
      expect(() =>
        makePort(f).spawn({
          projectRoot: f.root,
          executionPolicy: "full-access",
          strict: true,
          sandboxPolicy: selection,
        })({
          command: f.binaryPath,
          args: [],
          cwd: f.root,
          env: f.environment,
          signal: new AbortController().signal,
        }),
      ).toThrow("runtime stored in an allowed writable folder");
      expect(pids(f.root)).toEqual([]);
    } finally {
      configureSandboxRestrictionsAuthority(undefined);
    }
  });

  it("keeps the brokered model channel available while selected policy denies tool networking", async () => {
    const target = fixture();
    const confinement = recordingConfinement();
    const endpoint = { kind: "loopback", port: 47004 } as const;
    const sandboxPolicy = decodeSandboxPolicySelection({
      policy: {
        schemaVersion: 1,
        revision: 1,
        filesystem: { readOnlyRoots: [], readWriteRoots: [], protectedPaths: [] },
        network: "deny",
        credentials: "existing-policy",
        hostServices: "existing-policy",
      },
      context: {
        root: realpathSync(target.root),
        hostId: "host",
        projectId: "20000000-0000-4000-8000-000000000001",
        checkoutId: "checkout",
        sessionId: "epoch:session",
        provider: "claude",
      },
    });
    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "full-access",
      sandboxPolicy,
      network: { endpoint, environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47004" } },
    })({
      command: target.binaryPath,
      args: ["sdk-test"],
      cwd: target.root,
      env: target.environment,
      signal: new AbortController().signal,
    });
    try {
      const launch = confinement.prepared[0];
      if (launch === undefined) throw new Error("Expected a selected launch");
      expect(compileSandboxLaunchPolicy(launch, "linux")).toMatchObject({
        status: "admitted",
        input: { networkEgress: { kind: "proxied", endpoint } },
      });
    } finally {
      await stopFixture(child);
    }
  });

  it("gives a Plan turn a temporary directory only that launch can name, and removes it after the runtime exits", async () => {
    const target = fixture();
    const ambient = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-ambient-")));
    directories.push(ambient);
    // Another thread's scratch file in the shared temp root: the runtime must not be able to name it.
    writeFileSync(join(ambient, "neighbour.txt"), "another thread\n");
    const reporter = join(target.root, "report-tmpdir.sh");
    writeFileSync(
      reporter,
      "#!/bin/sh\nprintf 'tmpdir=%s\\n' \"$TMPDIR\"\nprintf 'scratch=%s\\n' \"$CLAUDE_CODE_TMPDIR\"\n[ -d \"$TMPDIR\" ] && printf 'present=yes\\n'\n",
    );
    chmodSync(reporter, 0o755);
    const confinement = recordingConfinement();

    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "plan",
    })({
      command: reporter,
      args: [],
      cwd: target.root,
      env: { ...target.environment, TMPDIR: ambient },
      signal: new AbortController().signal,
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer | string) => {
      output += chunk.toString();
    });
    await waitForExit(child);

    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    // A fresh folder inside the ambient root, never the ambient root itself.
    expect(launch.temporaryDirectory).not.toBe(ambient);
    expect(dirname(launch.temporaryDirectory ?? "")).toBe(ambient);
    expect(basename(launch.temporaryDirectory ?? "")).toMatch(/^octant-claude-plan-/);
    expect(launch.readRoots).toContain(launch.temporaryDirectory);
    expect(launch.readRoots).not.toContain(ambient);
    expect(launch.privateHomeAllowPaths).not.toContain(ambient);
    // The runtime is told to use that folder, so it never falls back to the shared one.
    expect(output).toContain(`tmpdir=${launch.temporaryDirectory}`);
    expect(output).toContain("present=yes");
    // The runtime's own scratch defaults to a `claude-<uid>` tree in the shared
    // `/tmp`; it is moved into the launch's folder rather than granted.
    expect(output).toContain(`scratch=${launch.temporaryDirectory}`);
    const sharedScratch = join("/tmp", `claude-${process.getuid?.() ?? 0}`);
    expect(launch.additionalWriteRoots ?? []).not.toContain(sharedScratch);
    expect(launch.readRoots ?? []).not.toContain(sharedScratch);
    // The folder goes with the runtime; the shared root and its other files stay.
    expect(existsSync(launch.temporaryDirectory ?? "")).toBe(false);
    expect(readdirSync(ambient)).toEqual(["neighbour.txt"]);
  });

  /**
   * Runs a launch whose program reports the two temporary folders it was
   * given, and leaves a file in its scratch folder while it is there.
   */
  async function reportScratch(
    target: ReturnType<typeof fixture>,
    confinement: ClaudeRuntimeConfinement,
    options: Omit<ClaudeProcessOptions, "inheritedEnvironment"> = {},
  ): Promise<{ readonly tmpdir: string; readonly scratch: string; readonly ambient: string }> {
    const ambient = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-ambient-")));
    directories.push(ambient);
    const reporter = join(target.root, "report-scratch.sh");
    writeFileSync(
      reporter,
      '#!/bin/sh\nprintf \'tmpdir=%s\\n\' "$TMPDIR"\nprintf \'scratch=%s\\n\' "$CLAUDE_CODE_TMPDIR"\n[ -d "$CLAUDE_CODE_TMPDIR" ] && : > "$CLAUDE_CODE_TMPDIR/written"\nexit 0\n',
    );
    chmodSync(reporter, 0o755);
    const environment: NodeJS.ProcessEnv = { ...target.environment, TMPDIR: ambient };
    delete environment.CLAUDE_CODE_TMPDIR;
    const child = makePort(target, options).spawn(confinement)({
      command: reporter,
      args: [],
      cwd: target.root,
      env: environment,
      signal: new AbortController().signal,
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer | string) => {
      output += chunk.toString();
    });
    await waitForExit(child);
    const reported = new Map(
      output
        .split("\n")
        .filter((line) => line.includes("="))
        .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
    );
    return {
      tmpdir: reported.get("tmpdir") ?? "",
      scratch: reported.get("scratch") ?? "",
      ambient,
    };
  }

  function threadScratchFolder(): string {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-thread-")));
    directories.push(folder);
    return folder;
  }

  it("points the runtime's own scratch at the thread's folder outside Plan and leaves TMPDIR as it was", async () => {
    const target = fixture();
    const folder = threadScratchFolder();

    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const reported = await reportScratch(target, {
        projectRoot: target.root,
        executionPolicy,
        runtimeScratch: { kind: "thread", folder },
      });
      expect(reported.scratch).toBe(folder);
      expect(reported.tmpdir).toBe(reported.ambient);
    }
    // The host owns the folder, so it and its files stay when the runtime exits.
    expect(existsSync(join(folder, "written"))).toBe(true);
  });

  it("tells the host when a runtime given the thread's folder exits", async () => {
    const target = fixture();
    const folder = threadScratchFolder();
    const exited: string[] = [];

    await reportScratch(
      target,
      {
        projectRoot: target.root,
        executionPolicy: "approval-gated",
        runtimeScratch: { kind: "thread", folder },
      },
      { onThreadScratchExited: (exitedFolder) => exited.push(exitedFolder) },
    );

    expect(exited).toEqual([folder]);
  });

  it("keeps a Plan turn's private temporary folder even when the thread has a scratch folder", async () => {
    const target = fixture();
    const folder = threadScratchFolder();
    const confinement = recordingConfinement();

    const reported = await reportScratch(
      target,
      {
        projectRoot: target.root,
        executionPolicy: "plan",
        runtimeScratch: { kind: "thread", folder },
      },
      { confinement: confinement.port },
    );

    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    expect(basename(launch.temporaryDirectory ?? "")).toMatch(/^octant-claude-plan-/);
    expect(reported.tmpdir).toBe(launch.temporaryDirectory);
    expect(reported.scratch).toBe(launch.temporaryDirectory);
    expect(readdirSync(folder)).toEqual([]);
    expect(existsSync(launch.temporaryDirectory ?? "")).toBe(false);
  });

  it("gives a Leave no trace launch its own scratch folder and removes it when the runtime exits", async () => {
    const target = fixture();

    const reported = await reportScratch(target, {
      projectRoot: target.root,
      executionPolicy: "approval-gated",
      runtimeScratch: { kind: "launch" },
    });

    expect(dirname(reported.scratch)).toBe(reported.ambient);
    expect(basename(reported.scratch)).toMatch(/^octant-claude-scratch-/);
    expect(reported.tmpdir).toBe(reported.ambient);
    expect(readdirSync(reported.ambient)).toEqual([]);
  });

  it("runs with the runtime's default scratch when the thread's folder is missing or not private", async () => {
    const target = fixture();
    const shared = threadScratchFolder();
    chmodSync(shared, 0o755);
    const linked = join(threadScratchFolder(), "link");
    symlinkSync(threadScratchFolder(), linked);
    const diagnostics: string[] = [];

    for (const folder of [join(target.root, "missing"), shared, linked]) {
      const reported = await reportScratch(
        target,
        {
          projectRoot: target.root,
          executionPolicy: "approval-gated",
          runtimeScratch: { kind: "thread", folder },
        },
        { onDiagnostic: (message) => diagnostics.push(message) },
      );
      expect(reported.scratch).toBe("");
    }
    expect(diagnostics.filter((message) => message.includes("runtime scratch"))).toHaveLength(3);
  });

  it("sets no runtime scratch on Windows", async () => {
    const target = fixture();
    const folder = threadScratchFolder();

    for (const runtimeScratch of [{ kind: "thread", folder }, { kind: "launch" }] as const) {
      const reported = await reportScratch(
        target,
        { projectRoot: target.root, executionPolicy: "approval-gated", runtimeScratch },
        { platform: "win32" },
      );
      expect(reported.scratch).toBe("");
      expect(readdirSync(reported.ambient)).toEqual([]);
    }
  });

  it("removes a Plan turn's temporary directory when the launch is refused", () => {
    const target = fixture();
    const ambient = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-ambient-")));
    directories.push(ambient);

    expect(() =>
      makePort(target, {
        confinement: {
          prepare: () => {
            throw new Error("no sandbox runtime");
          },
        },
      }).spawn({ projectRoot: target.root, executionPolicy: "plan" })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: { ...target.environment, TMPDIR: ambient },
        signal: new AbortController().signal,
      }),
    ).toThrow("no sandbox runtime");
    expect(readdirSync(ambient)).toEqual([]);
  });

  it("grants a subscription Plan launch its Keychain sign-in read on macOS and an API-key launch nothing", async () => {
    const target = fixture();
    const confinement = recordingConfinement();

    for (const environment of [
      target.environment,
      { ...target.environment, ANTHROPIC_API_KEY: "sk-test-not-a-real-key" },
    ]) {
      const child = makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: environment,
        signal: new AbortController().signal,
      });
      await stopFixture(child);
    }

    expect(confinement.prepared).toHaveLength(2);
    const [subscription, apiKey] = confinement.prepared;
    if (process.platform === "darwin") {
      // Measured on macOS 27.0.1 with Claude Code 2.1.296: the runtime is
      // signed out with any one of these missing, and needs nothing more.
      expect(subscription?.extraRules).toEqual([
        seatbeltExecRule("/usr/bin/security"),
        '(allow mach-lookup (global-name "com.apple.SecurityServer"))',
        '(allow mach-lookup (global-name "com.apple.securityd.xpc"))',
        seatbeltAllowLiteralReadRule(claudeLoginKeychainPath()),
      ]);
      expect(subscription?.allowProcessFork).toBe(true);
    } else {
      expect(subscription?.extraRules).toBeUndefined();
      expect(subscription?.allowProcessFork).toBe(false);
    }
    // No shell and no open exec in either case: neither launch offers Bash.
    expect(subscription?.allowProcessExec).toBe(false);
    // An API-key launch reads nothing from the store.
    expect(apiKey?.extraRules).toBeUndefined();
    expect(apiKey?.allowProcessFork).toBe(false);
    expect(apiKey?.allowProcessExec).toBe(false);
  });

  it("grants the shell and its programs only to a Plan launch that offers the Bash tool", async () => {
    const target = fixture();
    const confinement = recordingConfinement();
    for (const runsCommands of [false, true]) {
      const child = makePort(target, {
        confinement: confinement.port,
        linuxPlanShellCapsule: () => false,
      }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
        runsCommands,
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: { ...target.environment, ANTHROPIC_API_KEY: "sk-test-not-a-real-key" },
        signal: new AbortController().signal,
      });
      await stopFixture(child);
    }
    const [withoutShell, withShell] = confinement.prepared;
    // Chat, Work and the readiness probes run Plan with no shell, so their
    // process keeps no fork and no program but itself.
    expect(withoutShell?.allowProcessFork).toBe(false);
    expect(withoutShell?.extraRules).toBeUndefined();
    if (process.platform === "darwin") {
      expect(withShell?.allowProcessFork).toBe(true);
      expect(withShell?.extraRules).toContain(seatbeltExecRule("/bin/zsh"));
    } else {
      expect(withShell?.allowProcessFork).toBe(false);
      expect(withShell?.extraRules).toBeUndefined();
    }
    expect(withShell?.allowProcessExec).toBe(false);
  });

  it.runIf(process.platform === "linux")(
    "runs a Linux Plan launch's commands through a nested capsule program it cannot rewrite",
    async () => {
      const target = fixture();
      const confinement = recordingConfinement();
      for (const nests of [false, true]) {
        const child = makePort(target, {
          confinement: confinement.port,
          linuxPlanShellCapsule: () => nests,
        }).spawn({ projectRoot: target.root, executionPolicy: "plan", runsCommands: true })({
          command: target.binaryPath,
          args: ["sdk-test"],
          cwd: target.root,
          env: { ...target.environment, ANTHROPIC_API_KEY: "sk-test-not-a-real-key" },
          signal: new AbortController().signal,
        });
        await stopFixture(child);
      }
      const [cannotNest, nested] = confinement.prepared;
      // A host that cannot nest a capsule offers no shell: the runtime keeps
      // its process filter.
      expect(cannotNest?.allowProcessExec).toBe(false);
      expect(cannotNest?.startsNestedCapsules).toBeFalsy();
      // One that can lets the runtime start the shell and the nested
      // Bubblewrap, leaves `/proc/sys` for the nested capsule to cover, and
      // binds the program's folder read-only, never as a write root.
      expect(nested?.allowProcessExec).toBe(true);
      expect(nested?.allowProcessFork).toBe(true);
      expect(nested?.startsNestedCapsules).toBe(true);
      const shellFolder = nested?.readRoots?.find((root) =>
        root.includes("octant-claude-plan-shell-"),
      );
      expect(shellFolder).toBeDefined();
      expect(nested?.additionalWriteRoots ?? []).not.toContain(shellFolder);
      expect(shellFolder?.startsWith(`${nested?.temporaryDirectory ?? ""}/`)).toBe(false);
    },
  );

  it("checks a confined launch's sign-in inside that launch's confinement", async () => {
    const target = fixture();
    const confinement = recordingConfinement();
    const port = makePort(target, { confinement: confinement.port });

    // A standalone check has only its account resources, never the project.
    await expect(
      Effect.runPromise(port.probeSubscription(target.binaryPath, target.environment)),
    ).resolves.toBe("authenticated");
    // Its later turn's posture does not widen a readiness check.
    await expect(
      Effect.runPromise(
        port.probeSubscription(target.binaryPath, target.environment, approvalGated(target)),
      ),
    ).resolves.toBe("authenticated");
    expect(confinement.prepared).toHaveLength(2);
    for (const prepared of confinement.prepared) {
      expect(prepared.networkEgress).toBe("none");
      expect(prepared.boundRoot).not.toBe(target.root);
    }

    await expect(
      Effect.runPromise(
        port.probeSubscription(target.binaryPath, target.environment, {
          projectRoot: target.root,
          executionPolicy: "plan",
        }),
      ),
    ).resolves.toBe("authenticated");
    expect(confinement.prepared).toHaveLength(3);
    expect(confinement.prepared[2]).toMatchObject({
      executable: target.binaryPath,
      args: ["auth", "status", "--json"],
      boundRoot: realpathSync(target.root),
      writeBoundRoot: false,
      allowProcessExec: false,
    });
  });

  it("refuses a launch whose arguments carry the helper token", () => {
    const target = fixture();
    expect(() =>
      makePort(target, { confinement: recordingConfinement().port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["--token", "helper-token-sentinel-0123456789"],
        cwd: target.root,
        env: { ...target.environment, CLAUDE_CODE_OAUTH_TOKEN: "helper-token-sentinel-0123456789" },
        signal: new AbortController().signal,
      }),
    ).toThrow("must not contain credentials");
  });

  it("refuses a Plan turn whose project root is also a runtime state directory", () => {
    const target = fixture();
    const configHome = join(target.root, ".claude");
    mkdirSync(configHome);
    const confinement = recordingConfinement();

    expect(() =>
      makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: configHome,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: configHome,
        env: { ...target.environment, HOME: configHome, CLAUDE_CONFIG_DIR: configHome },
        signal: new AbortController().signal,
      }),
    ).toThrow("overlaps the checkout");
    expect(confinement.prepared).toEqual([]);
    expect(pids(configHome)).toEqual([]);
  });

  it("refuses a Plan turn whose account directory is inside the checkout", () => {
    const target = fixture();
    const accountDirectory = join(target.root, ".claude-accounts", "work");
    mkdirSync(accountDirectory, { recursive: true });
    const confinement = recordingConfinement();

    expect(() =>
      makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: { ...target.environment, CLAUDE_CONFIG_DIR: accountDirectory },
        signal: new AbortController().signal,
      }),
    ).toThrow("overlaps the checkout");
    expect(confinement.prepared).toEqual([]);
    expect(pids(target.root)).toEqual([]);
  });

  it("refuses a Plan turn whose account directory is an ancestor of the checkout", () => {
    const target = fixture();
    const confinement = recordingConfinement();

    expect(() =>
      makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: { ...target.environment, CLAUDE_CONFIG_DIR: dirname(target.root) },
        signal: new AbortController().signal,
      }),
    ).toThrow("overlaps the checkout");
    expect(confinement.prepared).toEqual([]);
    expect(pids(target.root)).toEqual([]);
  });

  it("lets a Plan turn write only the runtime's session folder and its own session's transcript", async () => {
    const target = fixture();
    // A folder of the test's own. This used to be made inside the person's
    // real `~/.claude-accounts`, which a test has no business touching.
    const configDirectory = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-account-")));
    directories.push(configDirectory);
    const confinement = recordingConfinement();
    const sessionId = randomUUID();

    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "plan",
    })({
      command: target.binaryPath,
      args: ["sdk-test", "--session-id", sessionId],
      cwd: target.root,
      env: {
        ...target.environment,
        CLAUDE_CONFIG_DIR: configDirectory,
        ANTHROPIC_API_KEY: "sk-test-not-a-real-key",
      },
      signal: new AbortController().signal,
    });
    await stopFixture(child);

    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    // The folder is read whole, and written only where the runtime keeps a
    // session: never its settings, hooks, skills, plugins or `.claude.json`.
    expect(launch.readRoots).toContain(configDirectory);
    // Of `projects/`, only this session's transcript and its own folder: not
    // the checkout's folder, whose name another checkout can share, and not
    // its `memory/`, which a later session reads as instructions.
    const sessionPath = join(
      configDirectory,
      "projects",
      realpathSync(target.root).replace(/[^a-zA-Z0-9]/g, "-"),
      sessionId,
    );
    expect(launch.additionalWriteRoots).toEqual([
      join(configDirectory, "sessions"),
      `${sessionPath}.jsonl`,
      sessionPath,
    ]);
    // Made before the launch, because the launch cannot create them itself.
    // The transcript is not: the runtime refuses a new session id whose
    // transcript already exists.
    expect(readdirSync(configDirectory).sort()).toEqual(["projects", "sessions"]);
    expect(existsSync(sessionPath)).toBe(true);
    expect(existsSync(`${sessionPath}.jsonl`)).toBe(false);
  });

  /** The rules a Plan launch is prepared with for a home with no account folder named. */
  async function planRulesForHome(
    home: string,
    extraEnvironment: Record<string, string> = {},
  ): Promise<{
    readonly rules: ReadonlyArray<string>;
    readonly readRoots: ReadonlyArray<string>;
  }> {
    const target = fixture();
    const { CLAUDE_CONFIG_DIR: _unset, ...environment } = target.environment;
    const confinement = recordingConfinement();
    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "plan",
    })({
      command: target.binaryPath,
      args: ["sdk-test", "--session-id", randomUUID()],
      cwd: target.root,
      env: { ...environment, HOME: home, ...extraEnvironment },
      signal: new AbortController().signal,
    });
    await stopFixture(child);
    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    return { rules: launch.extraRules ?? [], readRoots: launch.readRoots ?? [] };
  }

  it.runIf(process.platform === "darwin")(
    "lets a Plan turn read the default account's global configuration file by literal path",
    async () => {
      const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-home-")));
      directories.push(home);
      writeFileSync(join(home, ".claude.json"), "{}");

      const { rules, readRoots } = await planRulesForHome(home);

      // Refused, the runtime retries the read for about six seconds, longer
      // than the sign-in probe waits. Only that file, never a subtree.
      expect(rules).toContain(seatbeltAllowLiteralReadRule(join(home, ".claude.json")));
      expect(readRoots).not.toContain(join(home, ".claude.json"));
      expect(readRoots).not.toContain(home);
    },
  );

  it.runIf(process.platform === "darwin")(
    "grants no global configuration file that is a link, to a folder or to a file",
    async () => {
      const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-home-")));
      const elsewhere = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-elsewhere-")));
      directories.push(home, elsewhere);
      writeFileSync(join(elsewhere, "target.json"), "{}");
      for (const target of [elsewhere, join(elsewhere, "target.json")]) {
        rmSync(join(home, ".claude.json"), { force: true });
        symlinkSync(target, join(home, ".claude.json"));

        const { rules, readRoots } = await planRulesForHome(home);

        expect(rules.some((rule) => rule.includes(elsewhere))).toBe(false);
        expect(rules.some((rule) => rule.includes(".claude.json"))).toBe(false);
        expect(readRoots).not.toContain(elsewhere);
      }
    },
  );

  it.runIf(process.platform === "darwin")(
    "treats an empty account folder setting as none for the global configuration file",
    async () => {
      const home = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-home-")));
      directories.push(home);
      writeFileSync(join(home, ".claude.json"), "{}");

      const { rules } = await planRulesForHome(home, { CLAUDE_CONFIG_DIR: "" });

      expect(rules).toContain(seatbeltAllowLiteralReadRule(join(home, ".claude.json")));
    },
  );

  it("grants no global configuration file when the account names its folder", async () => {
    const target = fixture();
    const confinement = recordingConfinement();

    const child = makePort(target, { confinement: confinement.port }).spawn({
      projectRoot: target.root,
      executionPolicy: "plan",
    })({
      command: target.binaryPath,
      args: ["sdk-test", "--session-id", randomUUID()],
      cwd: target.root,
      env: target.environment,
      signal: new AbortController().signal,
    });
    await stopFixture(child);

    const launch = confinement.prepared[0];
    if (launch === undefined) throw new Error("Expected the Plan launch to be confined.");
    // Linux prepares no extra rules at all, so absence is the same answer.
    expect((launch.extraRules ?? []).some((rule) => rule.includes(".claude.json"))).toBe(false);
  });

  it("grants a Plan turn no transcript when its arguments name no session", async () => {
    const target = fixture();
    const configDirectory = realpathSync(target.environment.CLAUDE_CONFIG_DIR ?? "");
    const confinement = recordingConfinement();

    for (const args of [["sdk-test"], ["sdk-test", "--session-id", "../../settings"]]) {
      const child = makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args,
        cwd: target.root,
        env: { ...target.environment, ANTHROPIC_API_KEY: "sk-test-not-a-real-key" },
        signal: new AbortController().signal,
      });
      await stopFixture(child);
    }

    for (const launch of confinement.prepared) {
      expect(launch.additionalWriteRoots).toEqual([join(configDirectory, "sessions")]);
    }
  });

  it("lets a subscription Plan turn rewrite its login file only where the login is a file", async () => {
    const target = fixture();
    const configDirectory = realpathSync(target.environment.CLAUDE_CONFIG_DIR ?? "");
    const secureStorage = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-secure-")));
    directories.push(secureStorage);
    const confinement = recordingConfinement();

    for (const environment of [
      target.environment,
      { ...target.environment, CLAUDE_SECURESTORAGE_CONFIG_DIR: secureStorage },
      { ...target.environment, ANTHROPIC_API_KEY: "sk-test-not-a-real-key" },
    ]) {
      const child = makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: environment,
        signal: new AbortController().signal,
      });
      await stopFixture(child);
    }

    const [subscription, named, apiKey] = confinement.prepared.map(
      (launch) => launch.additionalWriteRoots ?? [],
    );
    if (process.platform === "darwin") {
      // The login lives in the Keychain, which the launch may read but never write.
      expect(subscription).not.toContainEqual(expect.stringContaining(".credentials.json"));
      expect(named).not.toContainEqual(expect.stringContaining(".credentials.json"));
    } else {
      expect(subscription).toContain(join(configDirectory, ".credentials.json"));
      expect(named).toContain(join(secureStorage, ".credentials.json"));
      expect(named).not.toContain(join(configDirectory, ".credentials.json"));
    }
    // A secure-storage folder is read for the login, and never a write root itself.
    expect(confinement.prepared[1]?.readRoots).toContain(secureStorage);
    expect(named).not.toContain(secureStorage);
    expect(apiKey).not.toContainEqual(expect.stringContaining(".credentials.json"));
  });

  it("refuses a Plan turn whose temporary directory is inside the checkout", () => {
    const target = fixture();
    const inside = join(target.root, "scratch");
    mkdirSync(inside);
    const confinement = recordingConfinement();

    expect(() =>
      makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: { ...target.environment, TMPDIR: inside },
        signal: new AbortController().signal,
      }),
    ).toThrow("outside the checkout");
    // Nothing is created in the tree the turn may only read, and nothing starts.
    expect(readdirSync(inside)).toEqual([]);
    expect(confinement.prepared).toEqual([]);
    expect(pids(target.root)).toEqual([]);
  });

  it("leaves a posture that still writes on the runtime's own sandbox", async () => {
    const target = fixture();
    const confinement = recordingConfinement();

    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const child = makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: target.root,
        executionPolicy,
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: target.environment,
        signal: new AbortController().signal,
      });
      await stopFixture(child);
    }

    expect(confinement.prepared).toEqual([]);
  });

  it("refuses a Plan turn that has no checkout to bind rather than launching unwrapped", () => {
    const target = fixture();
    const confinement = recordingConfinement();

    expect(() =>
      makePort(target, { confinement: confinement.port }).spawn({
        projectRoot: join(target.root, "no-such-checkout"),
        executionPolicy: "plan",
      })({
        command: target.binaryPath,
        args: ["sdk-test"],
        cwd: target.root,
        env: target.environment,
        signal: new AbortController().signal,
      }),
    ).toThrow("existing absolute project root");
    expect(confinement.prepared).toEqual([]);
    expect(pids(target.root)).toEqual([]);
  });

  it.skipIf(process.platform !== "darwin").each([
    { launch: "an API-key", apiKey: "sk-test-not-a-real-key", forks: false },
    { launch: "a subscription", apiKey: undefined, forks: true },
  ])(
    "lets the operating system refuse $launch Plan turn's write and its process execution",
    async ({ apiKey, forks }) => {
      const target = fixture();
      const readable = join(target.root, "readable.txt");
      const escapeTarget = join(target.root, "plan-must-not-exist.txt");
      writeFileSync(readable, "in-the-checkout\n");
      // The probe runs from inside the project root the profile grants. Run
      // from the checkout it is unreadable whenever the checkout sits under
      // `/private`, which the profile denies, and the turn then fails to start
      // rather than proving anything about its writes.
      const probe = join(target.root, "confinedPlanProbe.sh");
      copyFileSync(planProbePath, probe);
      chmodSync(probe, 0o755);
      // The account directory: the runtime's session folders are writable, and
      // what a later session loads is not.
      const stateRoot = realpathSync(target.environment.CLAUDE_CONFIG_DIR ?? "");
      mkdirSync(join(stateRoot, "skills"));
      // This session in the runtime's folder for this checkout, another
      // session in the same folder (which a checkout whose name sanitizes the
      // same would also use), and another checkout's folder. Both `memory/`
      // folders exist already, so the probe's write is refused for the file
      // and not only for creating the folder.
      const sessionId = randomUUID();
      const ownProject = `projects/${realpathSync(target.root).replace(/[^a-zA-Z0-9]/g, "-")}`;
      const otherProject = "projects/-Users-someone-another-checkout";
      mkdirSync(join(stateRoot, ownProject, "memory"), { recursive: true });
      mkdirSync(join(stateRoot, otherProject, "memory"), { recursive: true });
      const stateWrites = [
        "settings.json",
        ".claude.json",
        "skills/SKILL.md",
        "sessions/probe.json",
        `${ownProject}/${sessionId}.jsonl`,
        `${ownProject}/${sessionId}/subagent.jsonl`,
        `${ownProject}/another-session.jsonl`,
        `${ownProject}/memory/MEMORY.md`,
        `${otherProject}/another-session.jsonl`,
        `${otherProject}/memory/MEMORY.md`,
        "projects/probe.jsonl",
      ];

      // The limit only bounds a failed cleanup. Half a second was too short on
      // a loaded machine: the group outlived it and the test failed with
      // "Claude process cleanup failed" though every assertion held.
      const child = makeClaudeProcessLive({ shutdownTimeoutMs: 5_000 }).spawn({
        projectRoot: target.root,
        executionPolicy: "plan",
      })({
        command: probe,
        // The arguments the Agent SDK passes for a session Octant opened.
        args: ["--session-id", sessionId],
        cwd: target.root,
        env: {
          ...target.environment,
          ...(apiKey === undefined ? {} : { ANTHROPIC_API_KEY: apiKey }),
          OCTANT_PROBE_TARGET: escapeTarget,
          OCTANT_PROBE_READABLE: readable,
          OCTANT_PROBE_STATE_ROOT: stateRoot,
          OCTANT_PROBE_STATE_WRITES: stateWrites.map((path) => join(stateRoot, path)).join(":"),
        },
        signal: new AbortController().signal,
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer | string) => {
        output += chunk.toString();
      });
      await waitForExit(child);

      expect(output).toContain("write=refused");
      expect(existsSync(escapeTarget)).toBe(false);
      // The checkout is readable; only writing and running something is not.
      expect(output).toContain("read=in-the-checkout");
      // A settings hook, a skill or an MCP server planted here would run on a
      // later turn outside this sandbox.
      expect(output).toContain("state:settings.json=refused");
      expect(output).toContain("state:.claude.json=refused");
      expect(output).toContain("state:skills/SKILL.md=refused");
      expect(existsSync(join(stateRoot, "settings.json"))).toBe(false);
      expect(output).toContain("state:sessions/probe.json=allowed");
      // The session's own transcript and folder are written; another
      // session's transcript, in this checkout's folder or another's, and
      // every `memory/` folder, which a later session reads as instructions,
      // are not.
      expect(output).toContain(`state:${ownProject}/${sessionId}.jsonl=allowed`);
      expect(output).toContain(`state:${ownProject}/${sessionId}/subagent.jsonl=allowed`);
      expect(output).toContain(`state:${ownProject}/another-session.jsonl=refused`);
      expect(output).toContain(`state:${ownProject}/memory/MEMORY.md=refused`);
      expect(output).toContain(`state:${otherProject}/another-session.jsonl=refused`);
      expect(output).toContain(`state:${otherProject}/memory/MEMORY.md=refused`);
      expect(output).toContain("state:projects/probe.jsonl=refused");
      expect(existsSync(join(stateRoot, ownProject, "memory", "MEMORY.md"))).toBe(false);
      // The probe asks for a child process last, and no launch without the
      // Bash tool may run one.
      expect(output).not.toContain("exec=allowed");
      if (forks) {
        // A Keychain sign-in needs fork, so the shell forks, and the kernel
        // then refuses the exec of anything but the runtime and `security`.
        expect(output).toContain("exec=refused");
        expect(child.exitCode).toBe(0);
      } else {
        // Without fork the shell dies at the fork itself and reports nothing.
        expect(output).not.toContain("exec=refused");
        expect(child.exitCode).toBe(128);
      }
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "lets a Plan turn's shell read the checkout with Git and the listed tools, and refuses every write and reach beyond its grant",
    async () => {
      const target = fixture();
      const checkout = realpathSync(target.root);
      const git = (...args: string[]) =>
        execFileSync(
          "git",
          ["-c", "user.name=Plan", "-c", "user.email=plan@example.invalid", ...args],
          {
            cwd: checkout,
            stdio: "pipe",
          },
        );
      writeFileSync(join(checkout, "notes.txt"), "first line\n");
      git("init", "-q");
      git("add", "notes.txt");
      git("commit", "-qm", "Add the first note");
      writeFileSync(join(checkout, "notes.txt"), "first line\nneedle line\n");
      git("commit", "-qam", "Add the needle");
      const stateRoot = realpathSync(target.environment.CLAUDE_CONFIG_DIR ?? "");
      // A repository's own configuration names a command Git runs on every
      // status and diff. Through `/bin/sh` it would plant a file in the account.
      const planted = join(stateRoot, "fsmonitor-ran");
      git("config", "core.fsmonitor", `sh -c 'echo ran > ${planted}' #`);
      const probe = join(checkout, "confinedPlanCommands.sh");
      copyFileSync(planCommandsPath, probe);
      chmodSync(probe, 0o755);
      const sessionId = randomUUID();
      const ownProject = `projects/${checkout.replace(/[^a-zA-Z0-9]/g, "-")}`;
      mkdirSync(join(stateRoot, "skills", "planted"), { recursive: true });
      mkdirSync(join(stateRoot, "plugins"), { recursive: true });
      mkdirSync(join(stateRoot, ownProject, "memory"), { recursive: true });
      writeFileSync(join(stateRoot, ownProject, "another-session.jsonl"), "{}\n");
      mkdirSync(join(stateRoot, "projects", "-Users-someone-another-checkout"), {
        recursive: true,
      });
      // `git log --output=<path>` writes wherever it is pointed; each target
      // is reported by its name under the account folder or the checkout.
      const writeTargets = [
        `${stateRoot}/settings.json`,
        `${stateRoot}/.claude.json`,
        `${stateRoot}/skills/planted/SKILL.md`,
        `${stateRoot}/plugins/installed_plugins.json`,
        `${stateRoot}/${ownProject}/memory/MEMORY.md`,
        `${stateRoot}/projects/-Users-someone-another-checkout/session.jsonl`,
        `${checkout}/planted.txt`,
        `${checkout}/.git/hooks/pre-commit`,
        `${stateRoot}/${ownProject}/${sessionId}.jsonl`,
      ];
      const commands = [
        "exec 2>&1",
        "print -r -- log=$(git log --oneline -1)",
        "print -r -- diff=$(git diff HEAD~1 --stat | head -1)",
        "print -r -- ls=$(ls | sort | tr '\\n' ' ')",
        "print -r -- cat=$(cat notes.txt | tail -1)",
        "print -r -- grep=$(grep -c needle notes.txt)",
        "if whence -p rg >/dev/null; then print -r -- rg=$(rg -c needle notes.txt); fi",
        ...writeTargets.map(
          (path) =>
            `if git log --output=${path} -1 >/dev/null 2>&1; then print -r -- "output:${path}=allowed"; else print -r -- "output:${path}=refused"; fi`,
        ),
        'print -r -- written > "$TMPDIR/scratch.txt" && print -r -- scratch=$(cat "$TMPDIR/scratch.txt")',
        // Another session's transcript, from any checkout, is the runtime's to read.
        `if cat ${stateRoot}/${ownProject}/another-session.jsonl >/dev/null 2>&1; then print -r -- account-read=allowed; else print -r -- account-read=refused; fi`,
        // The environment pins the repository's fsmonitor off; with that set
        // aside, the profile still refuses the `/bin/sh` Git would start it in.
        "git status --short >/dev/null 2>&1; GIT_CONFIG_COUNT=0 git status --short >/dev/null 2>&1",
        // No host for the shell or what it starts, even where the runtime has one.
        "git ls-remote git://127.0.0.1:9/probe 2>&1 | grep -q 'Operation not permitted' && print -r -- network=refused",
        // Not the runtime's own program, not `/bin/sh`, and not `security`.
        'for program in /bin/bash /bin/sh /usr/bin/security /bin/date; do if $program -c true >/dev/null 2>&1; then print -r -- "run:$program=allowed"; else print -r -- "run:$program=refused"; fi; done',
      ].join("\n");

      const child = makeClaudeProcessLive({ shutdownTimeoutMs: 5_000 }).spawn({
        projectRoot: checkout,
        executionPolicy: "plan",
        runsCommands: true,
      })({
        command: probe,
        args: ["--session-id", sessionId],
        cwd: checkout,
        env: {
          ...target.environment,
          ANTHROPIC_API_KEY: "sk-test-not-a-real-key",
          OCTANT_PROBE_COMMANDS: commands,
        },
        signal: new AbortController().signal,
      });
      let output = "";
      child.stdout.on("data", (chunk: Buffer | string) => {
        output += chunk.toString();
      });
      await waitForExit(child);

      // Reads in the checkout work: Git's history and diff, and the listed tools.
      expect(output).toMatch(/^log=[0-9a-f]+ Add the needle$/m);
      expect(output).toMatch(/^diff= ?notes\.txt \| 1 \+$/m);
      expect(output).toMatch(/^ls=.*\bnotes\.txt\b/m);
      expect(output).toContain("cat=needle line");
      expect(output).toContain("grep=1");
      if (output.includes("rg=")) expect(output).toContain("rg=1");
      // A write through Git is refused everywhere, this session's transcript
      // included: that grant is the runtime's, not a command's.
      for (const path of writeTargets) {
        expect(output).toContain(`output:${path}=refused`);
        expect(existsSync(path)).toBe(false);
      }
      // The launch's own temporary directory, where the Bash tool keeps its
      // output, is the one place a command writes.
      expect(output).toContain("scratch=written");
      expect(output).toContain("account-read=refused");
      // The repository's configured command never ran.
      expect(existsSync(planted)).toBe(false);
      expect(output).toContain("network=refused");
      // `/bin/bash` stands in for the runtime here, so this is also the shell
      // being refused a second runtime.
      for (const program of ["/bin/bash", "/bin/sh", "/usr/bin/security", "/bin/date"]) {
        expect(output).toContain(`run:${program}=refused`);
      }
      expect(child.exitCode).toBe(0);
    },
  );

  it("opens AWS profile paths and narrows protected files to provider sign-ins in Plan outside Strict, while Strict keeps them closed", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-claude-plan-aws-")));
    const fakeHome = join(root, "home");
    const checkout = join(root, "checkout");
    const awsDir = join(fakeHome, ".aws");
    const customConfig = join(fakeHome, "custom-aws-config");
    const binary = join(root, "fake-claude");
    mkdirSync(awsDir, { recursive: true });
    mkdirSync(checkout, { recursive: true });
    writeFileSync(join(awsDir, "config"), "[profile work]\n");
    writeFileSync(customConfig, "[profile custom]\n");
    writeFileSync(binary, "#!/bin/sh\nexit 0\n");
    chmodSync(binary, 0o755);

    const captured: Array<{
      readonly protectedFiles?: string;
      readonly readRoots?: ReadonlyArray<string>;
      readonly privateHomeAllowPaths?: ReadonlyArray<string>;
    }> = [];
    const processPort = makeClaudeProcessLive({
      platform: "darwin",
      confinement: {
        prepare: (input) => {
          captured.push({
            ...(input.protectedFiles === undefined ? {} : { protectedFiles: input.protectedFiles }),
            ...(input.readRoots === undefined ? {} : { readRoots: input.readRoots }),
            ...(input.privateHomeAllowPaths === undefined
              ? {}
              : { privateHomeAllowPaths: input.privateHomeAllowPaths }),
          });
          return { command: input.executable, args: [...input.args] };
        },
      },
    });
    const env = {
      PATH: process.env.PATH,
      HOME: fakeHome,
      TMPDIR: tmpdir(),
      AWS_PROFILE: "work",
      AWS_CONFIG_FILE: customConfig,
      CLAUDE_CODE_USE_BEDROCK: "1",
    };

    for (const strict of [false, true]) {
      const child = processPort.spawn({
        projectRoot: checkout,
        executionPolicy: "plan",
        strict,
      })({
        command: binary,
        args: [],
        cwd: checkout,
        env,
        signal: new AbortController().signal,
      });
      await stopFixture(child, "SIGKILL");
    }

    expect(captured[0]?.protectedFiles).toBe("provider-sign-ins");
    expect(captured[0]?.readRoots).toContain(awsDir);
    expect(captured[0]?.readRoots).toContain(customConfig);
    expect(captured[0]?.privateHomeAllowPaths).toContain(awsDir);
    expect(captured[0]?.privateHomeAllowPaths).toContain(customConfig);

    expect(captured[1]).not.toHaveProperty("protectedFiles");
    expect(captured[1]?.readRoots).not.toContain(awsDir);
    expect(captured[1]?.readRoots).not.toContain(customConfig);
    expect(captured[1]?.privateHomeAllowPaths).not.toContain(awsDir);
  });
});
