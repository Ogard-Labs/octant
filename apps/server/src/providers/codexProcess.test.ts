import { spawnSync } from "node:child_process";
import {
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_SANDBOX_MISSING_REASON,
  WINDOWS_STRICT_CHAT_REFUSAL,
  WINDOWS_STRICT_NETWORK_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  WINDOWS_STRICT_SHIM_REFUSAL,
} from "@octant/domain/guardrail-policy";
import {
  accessSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { ProviderFailure } from "@octant/contracts";
import { Effect, Result, Exit, Fiber, Scope } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  codexAccountProcessEnvironment,
  codexAppServerArgs,
  codexProcessEnvironment,
  makeCodexProcessLive,
  prepareCodexLaunch,
  probeCodexBinary,
  sanitizeCodexEnvironment,
  type CodexLaunchAuthority,
  type CodexProbeOptions,
  type CodexProcessOptions,
} from "./codexProcess";
import {
  buildDenyDefaultSeatbeltProfile,
  makeProcessConfinementLive,
  ownAccountRoots,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";

const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeCodexCli.ts", import.meta.url));
// The lifecycle tests drive a fake CLI; the profile itself is covered below.
const UNWRAPPED: CodexLaunchAuthority = {
  kind: "thread",
  root: tmpdir(),
  mode: "code",
  executionPolicy: "full-access",
};
const directories: string[] = [];

/**
 * These suites assert process lifecycle, not the profile. The live builder
 * refuses on a host without `sandbox-exec`, and a real profile would deny the
 * fixture the records file it writes beside itself, so the launch is prepared
 * with the confinement passed straight through.
 */
const passthroughConfinement: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

function probeCodex(binaryPath: string, overrides: CodexProbeOptions = {}) {
  return probeCodexBinary(binaryPath, { confinement: passthroughConfinement, ...overrides });
}

function fixture(mode = "ready"): { readonly binaryPath: string; readonly root: string } {
  const root = mkdtempSync(join(tmpdir(), "octant-codex-"));
  directories.push(root);
  const binaryPath = join(root, "codex-fixture");
  writeFileSync(
    binaryPath,
    `#!/bin/sh\nFAKE_CODEX_MODE='${mode}' FAKE_CODEX_ROOT='${root}' exec '${fakeCliPath}' "$@"\n`,
  );
  chmodSync(binaryPath, 0o755);
  return { binaryPath, root };
}

function versionFixture(output: string): string {
  const root = mkdtempSync(join(tmpdir(), "octant-codex-version-"));
  directories.push(root);
  const binaryPath = join(root, "codex-version-fixture");
  writeFileSync(binaryPath, `#!/bin/sh\nprintf '%s\\n' '${output}'\n`);
  chmodSync(binaryPath, 0o755);
  return binaryPath;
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

async function failureOf<A>(effect: Effect.Effect<A, ProviderFailure, never>) {
  const either = await Effect.runPromise(Effect.result(effect));
  expect(Result.isFailure(either)).toBe(true);
  if (Result.isSuccess(either)) throw new Error("Expected a typed provider failure.");
  return either.failure;
}

function makePort(overrides: CodexProcessOptions = {}) {
  return makeCodexProcessLive({
    versionProbeConfinement: passthroughConfinement,
    octantVersion: "0.1.0-test",
    startupTimeoutMs: 500,
    shutdownTimeoutMs: 100,
    ...overrides,
  });
}

beforeAll(() => {
  chmodSync(fakeCliPath, 0o755);
  accessSync(fakeCliPath);
});

afterAll(() => {
  for (const root of directories.splice(0)) {
    for (const pid of pids(root)) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ESRCH" && code !== "EPERM") throw error;
      }
    }
    rmSync(root, { recursive: true, force: true });
  }
});

describe("sanitizeCodexEnvironment", () => {
  it("keeps a Windows host's system, profile and path names whatever their case, and still drops Octant's own", () => {
    expect(
      sanitizeCodexEnvironment(
        {
          Path: "C:\\Windows\\System32",
          SystemRoot: "C:\\Windows",
          USERPROFILE: "C:\\Users\\fixture",
          OPENAI_API_KEY: "provider-owned",
          OCTANT_PRIVATE_SECRET: "must-not-cross",
        },
        "win32",
      ),
    ).toEqual({
      PATH: "C:\\Windows\\System32",
      SYSTEMROOT: "C:\\Windows",
      USERPROFILE: "C:\\Users\\fixture",
      OPENAI_API_KEY: "provider-owned",
    });
  });

  it("carries only what the Codex CLI reads and drops every other host variable", () => {
    expect(
      sanitizeCodexEnvironment({
        PATH: "/usr/bin",
        VITEST_MAX_WORKERS: "2",
        VITEST_MAX_THREADS: "2",
        VITEST_MIN_THREADS: "1",
        CMAKE_BUILD_PARALLEL_LEVEL: "2",
        HOME: "/Users/test",
        TMPDIR: "/var/folders/tmp",
        TERM: "xterm-256color",
        LANG: "en_US.UTF-8",
        LC_CTYPE: "en_US.UTF-8",
        HTTPS_PROXY: "http://proxy.internal:3128",
        https_proxy: "http://proxy.internal:3128",
        SSL_CERT_FILE: "/etc/ssl/cert.pem",
        CODEX_HOME: "/Users/test/.codex",
        CODEX_CA_CERTIFICATE: "/etc/ssl/corporate.pem",
        OPENAI_BASE_URL: "https://api.openai.com/v1",
        OPENAI_API_KEY: "provider-owned",
        CODEX_ACCESS_TOKEN: "provider-owned-too",
        AWS_BEARER_TOKEN_BEDROCK: "bedrock-provider-owned",
        AWS_REGION: "us-east-1",
        OCTANT_DESKTOP_BRIDGE_SECRET: "must-not-cross",
        OCTANT_ANOTHER_VALUE: "remove-me",
        ELECTRON_RUN_AS_NODE: "1",
        NODE_OPTIONS: "--require private-hook",
      }),
    ).toEqual({
      PATH: "/usr/bin",
      VITEST_MAX_WORKERS: "2",
      VITEST_MAX_THREADS: "2",
      VITEST_MIN_THREADS: "1",
      CMAKE_BUILD_PARALLEL_LEVEL: "2",
      HOME: "/Users/test",
      TMPDIR: "/var/folders/tmp",
      TERM: "xterm-256color",
      LANG: "en_US.UTF-8",
      LC_CTYPE: "en_US.UTF-8",
      HTTPS_PROXY: "http://proxy.internal:3128",
      https_proxy: "http://proxy.internal:3128",
      SSL_CERT_FILE: "/etc/ssl/cert.pem",
      CODEX_HOME: "/Users/test/.codex",
      CODEX_CA_CERTIFICATE: "/etc/ssl/corporate.pem",
      OPENAI_BASE_URL: "https://api.openai.com/v1",
      OPENAI_API_KEY: "provider-owned",
      CODEX_ACCESS_TOKEN: "provider-owned-too",
      AWS_BEARER_TOKEN_BEDROCK: "bedrock-provider-owned",
      AWS_REGION: "us-east-1",
    });
  });

  it("keeps general-purpose cloud and source-host credentials out of the app-server", () => {
    // The app-server runs model-generated shell commands without confinement,
    // so a host credential that crosses is readable by the model. IAM keys
    // grant far more than the Bedrock access a bearer token does, and an AWS
    // profile or shared-config location only points the runtime and its
    // commands at those same reusable keys.
    expect(
      sanitizeCodexEnvironment({
        PATH: "/usr/bin",
        GITHUB_TOKEN: "must-not-cross",
        GH_TOKEN: "must-not-cross",
        CODEX_GITHUB_PERSONAL_ACCESS_TOKEN: "must-not-cross",
        AWS_ACCESS_KEY_ID: "must-not-cross",
        AWS_SECRET_ACCESS_KEY: "must-not-cross",
        AWS_SESSION_TOKEN: "must-not-cross",
        AWS_PROFILE: "must-not-cross",
        AWS_DEFAULT_PROFILE: "must-not-cross",
        AWS_CONFIG_FILE: "must-not-cross",
        AWS_SHARED_CREDENTIALS_FILE: "must-not-cross",
        ANTHROPIC_API_KEY: "another-provider",
        STRIPE_SECRET_KEY: "must-not-cross",
      }),
    ).toEqual({ PATH: "/usr/bin" });
  });

  it("keeps inherited auth on the host-overlay account", () => {
    const environment = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment: {
        PATH: "/usr/bin",
        OPENAI_API_KEY: "host-key",
        CODEX_ACCESS_TOKEN: "host-token",
        CODEX_API_KEY: "host-codex-key",
        AWS_BEARER_TOKEN_BEDROCK: "host-bedrock",
      },
      codexHome: "/Users/test/.codex",
      inheritHostAuth: true,
    });
    expect(environment.CODEX_HOME).toBe("/Users/test/.codex");
    expect(environment.OPENAI_API_KEY).toBe("host-key");
    expect(environment.CODEX_ACCESS_TOKEN).toBe("host-token");
    expect(environment.CODEX_API_KEY).toBe("host-codex-key");
    expect(environment.AWS_BEARER_TOKEN_BEDROCK).toBe("host-bedrock");
  });

  it("strips inherited auth variables and pins CODEX_HOME for one account", () => {
    const environment = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment: {
        PATH: "/usr/bin",
        CODEX_HOME: "/Users/test/.codex",
        OPENAI_API_KEY: "inherited-must-not-cross",
        CODEX_ACCESS_TOKEN: "inherited-must-not-cross",
        CODEX_API_KEY: "inherited-must-not-cross",
        AWS_BEARER_TOKEN_BEDROCK: "inherited-must-not-cross",
      },
      codexHome: "/Users/test/.codex-accounts/work",
    });
    expect(environment.CODEX_HOME).toBe("/Users/test/.codex-accounts/work");
    expect(environment.OPENAI_API_KEY).toBeUndefined();
    expect(environment.CODEX_ACCESS_TOKEN).toBeUndefined();
    expect(environment.CODEX_API_KEY).toBeUndefined();
    expect(environment.AWS_BEARER_TOKEN_BEDROCK).toBeUndefined();
    expect(JSON.stringify(environment)).not.toMatch(/cli_auth_credentials_store|auth\.json/i);
  });

  it("keeps an extra account's thread state out of the host's database and the AWS profile out of every account", () => {
    const hostEnvironment = {
      PATH: "/usr/bin",
      CODEX_SQLITE_HOME: "/Users/test/.codex-state",
      AWS_PROFILE: "work",
      AWS_REGION: "eu-north-1",
    };

    const extra = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/test/.codex-accounts/work",
    });
    expect(extra.CODEX_SQLITE_HOME).toBeUndefined();
    expect(extra.AWS_PROFILE).toBeUndefined();
    expect(extra.AWS_REGION).toBe("eu-north-1");

    const first = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/test/.codex",
      inheritHostAuth: true,
    });
    expect(first.CODEX_SQLITE_HOME).toBe("/Users/test/.codex-state");
    expect(first.AWS_PROFILE).toBeUndefined();
  });

  it("injects only a broker-resolved API key after stripping inherited auth", () => {
    const environment = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment: {
        PATH: "/usr/bin",
        OPENAI_API_KEY: "inherited-must-not-cross",
      },
      codexHome: "/Users/test/.codex-accounts/api",
      brokerApiKey: "broker-resolved-key",
    });
    expect(environment.OPENAI_API_KEY).toBe("broker-resolved-key");
    expect(environment.CODEX_HOME).toBe("/Users/test/.codex-accounts/api");
  });

  it("under Strict adds the names the person let through to Codex's fixed list, never another provider's key, and outside Strict the list changes nothing", () => {
    const hostEnvironment = {
      PATH: "/usr/bin",
      GH_TOKEN: "host-gh",
      NPM_TOKEN: "host-npm",
      ANTHROPIC_API_KEY: "another-provider",
      OCTANT_DESKTOP_BRIDGE_SECRET: "must-not-cross",
    };
    const launch = (strict: boolean, credentialPassThrough: ReadonlyArray<string>) =>
      codexAccountProcessEnvironment({
        binaryPath: "/opt/homebrew/bin/codex",
        hostEnvironment,
        codexHome: "/Users/test/.codex",
        inheritHostAuth: true,
        ...(strict ? {} : { strict: false as const }),
        credentialPassThrough,
      });

    const strict = launch(true, ["GH_TOKEN", "ANTHROPIC_API_KEY", "OCTANT_DESKTOP_BRIDGE_SECRET"]);
    expect(strict.GH_TOKEN).toBe("host-gh");
    expect(strict.NPM_TOKEN).toBeUndefined();
    expect(strict.ANTHROPIC_API_KEY).toBeUndefined();
    expect(strict.OCTANT_DESKTOP_BRIDGE_SECRET).toBeUndefined();
    expect(launch(true, []).GH_TOKEN).toBeUndefined();

    expect(launch(false, ["GH_TOKEN"])).toEqual(launch(false, []));
    expect(launch(false, [])).toMatchObject({ GH_TOKEN: "host-gh", NPM_TOKEN: "host-npm" });
  });

  it("matches a let-through name in any case on Windows, where the Strict list is upper-cased", () => {
    expect(
      sanitizeCodexEnvironment({ Path: "C:\\bin", Gh_Token: "host-gh" }, "win32", ["GH_TOKEN"]),
    ).toMatchObject({ PATH: "C:\\bin", GH_TOKEN: "host-gh" });
  });

  it("gives a lease outside Strict the host's environment, the person's own tool credentials and another model provider's key included, less Octant's own, and under Strict the fixed list", () => {
    const hostEnvironment = {
      PATH: "/usr/bin",
      GH_TOKEN: "host-gh",
      NPM_TOKEN: "host-npm",
      AWS_PROFILE: "work",
      AWS_ACCESS_KEY_ID: "AKIAEXAMPLE",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      SOME_SERVICE_API_KEY: "service-key",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corporate.pem",
      OPENAI_API_KEY: "codex-own",
      ANTHROPIC_API_KEY: "another-provider",
      OCTANT_DESKTOP_BRIDGE_SECRET: "must-not-cross",
    };
    const open = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/test/.codex",
      inheritHostAuth: true,
      strict: false,
    });
    expect(open).toMatchObject({
      GH_TOKEN: "host-gh",
      NPM_TOKEN: "host-npm",
      AWS_PROFILE: "work",
      AWS_ACCESS_KEY_ID: "AKIAEXAMPLE",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      SOME_SERVICE_API_KEY: "service-key",
      NODE_EXTRA_CA_CERTS: "/etc/ssl/corporate.pem",
      OPENAI_API_KEY: "codex-own",
      ANTHROPIC_API_KEY: "another-provider",
      CODEX_HOME: "/Users/test/.codex",
    });
    expect(open.OCTANT_DESKTOP_BRIDGE_SECRET).toBeUndefined();

    // Strict keeps the fixed list.
    const strict = codexAccountProcessEnvironment({
      binaryPath: "/opt/homebrew/bin/codex",
      hostEnvironment,
      codexHome: "/Users/test/.codex",
      inheritHostAuth: true,
    });
    expect(strict).toEqual({
      PATH: "/opt/homebrew/bin:/usr/bin",
      OPENAI_API_KEY: "codex-own",
      CODEX_HOME: "/Users/test/.codex",
    });
  });

  it("prepends the configured binary directory for env-based interpreters", () => {
    const binaryPath = "/opt/homebrew/bin/codex";

    expect(codexProcessEnvironment(binaryPath, { PATH: "/usr/bin" }).PATH).toBe(
      ["/opt/homebrew/bin", "/usr/bin"].join(delimiter),
    );
  });
});

describe("probeCodexBinary", () => {
  it("validates an absolute executable path", async () => {
    expect(await failureOf(probeCodex("codex"))).toEqual({
      category: "invalid-configuration",
      message: "Codex binary path must be absolute.",
    });

    const root = mkdtempSync(join(tmpdir(), "octant-codex-invalid-"));
    directories.push(root);
    const binaryPath = join(root, "codex");
    writeFileSync(binaryPath, "not executable");
    expect((await failureOf(probeCodex(binaryPath))).category).toBe("invalid-configuration");
  });

  it("parses only the exact codex semantic version output", async () => {
    const valid = fixture("version");
    await expect(Effect.runPromise(probeCodex(valid.binaryPath))).resolves.toEqual({
      binaryPath: valid.binaryPath,
      version: "0.144.4",
    });

    const malformed = fixture("version-malformed");
    expect((await failureOf(probeCodex(malformed.binaryPath))).category).toBe("protocol");
  });

  it("accepts SemVer 2 prerelease and build metadata", async () => {
    const binaryPath = versionFixture("codex-cli 1.2.3-alpha.1+build.005");
    await expect(Effect.runPromise(probeCodex(binaryPath))).resolves.toEqual({
      binaryPath,
      version: "1.2.3-alpha.1+build.005",
    });
  });

  it("preserves a successful fast probe when receipt persistence loses the exit race", async () => {
    const binaryPath = versionFixture("codex-cli 0.144.4");
    await expect(
      Effect.runPromise(
        probeCodex(binaryPath, {
          onProcessStarted: async () => {
            throw new Error("receipt raced process exit");
          },
        }),
      ),
    ).resolves.toEqual({ binaryPath, version: "0.144.4" });
  });

  it("drains stdout that arrives after process exit before parsing the version", async () => {
    const delayed = fixture("version-delayed-output");
    await expect(Effect.runPromise(probeCodex(delayed.binaryPath))).resolves.toEqual({
      binaryPath: delayed.binaryPath,
      version: "0.144.4",
    });
    for (const pid of pids(delayed.root)) await expectMissing(pid);
  });

  it("rejects trailing output that arrives after process exit", async () => {
    const noisy = fixture("version-delayed-noise");
    const failure = await failureOf(probeCodex(noisy.binaryPath));
    expect(failure).toEqual({
      category: "protocol",
      message: "Codex binary returned an unrecognized version.",
    });
    for (const pid of pids(noisy.root)) await expectMissing(pid);
  });

  it.each(["version-oversized-valid-prefix", "version-oversized-multibyte"])(
    "rejects oversized version output without parsing a truncated prefix: %s",
    async (mode) => {
      const target = fixture(mode);
      const failure = await failureOf(probeCodex(target.binaryPath));
      expect(failure).toEqual({
        category: "protocol",
        message: "Codex binary version output exceeded the limit.",
      });
      for (const pid of pids(target.root)) await expectMissing(pid);
    },
  );

  it.each([
    "codex-cli 01.2.3",
    "codex-cli 1.02.3",
    "codex-cli 1.2.03",
    "codex-cli 1.2.3-",
    "codex-cli 1.2.3-alpha..1",
    "codex-cli 1.2.3-01",
    "codex-cli 1.2.3-alpha_1",
    "codex-cli 1.2.3+",
    "codex-cli 1.2.3+build..1",
  ])("rejects invalid SemVer 2 output: %s", async (output) => {
    const failure = await failureOf(probeCodex(versionFixture(output)));
    expect(failure).toEqual({
      category: "protocol",
      message: "Codex binary returned an unrecognized version.",
    });
  });

  it("bounds non-zero and timed-out probes and removes their process groups", async () => {
    const nonzero = fixture("version-nonzero");
    expect((await failureOf(probeCodex(nonzero.binaryPath))).category).toBe("unavailable");

    const timeout = fixture("version-timeout");
    const failure = await failureOf(
      probeCodex(timeout.binaryPath, { timeoutMs: 3_000, shutdownTimeoutMs: 50 }),
    );
    expect(failure).toEqual({
      category: "unavailable",
      message: "Codex binary probe timed out.",
    });
    for (const pid of await waitForPids(timeout.root, 2)) await expectMissing(pid);
  });

  it("times out a probe cleanly when it ended on its own and is not reaped yet", async () => {
    const target = fixture("version-timeout");
    const started = Date.now();
    const probing = failureOf(
      probeCodex(target.binaryPath, { timeoutMs: 1_000, shutdownTimeoutMs: 50 }),
    );
    const [pid, descendant] = await waitForPids(target.root, 2);
    if (pid === undefined || descendant === undefined)
      throw new Error("Expected the probe and descendant process IDs.");
    // The probe and its descendant end just before the timeout fires, and this
    // process has not reaped the probe yet: on macOS its process group then
    // answers EPERM, not ESRCH, until it is reaped. Held from the check phase,
    // the event loop's next turn runs the due timeout before it reads the
    // ended probe's exit.
    await new Promise<void>((resolve) =>
      setImmediate(() => {
        process.kill(descendant, "SIGKILL");
        process.kill(pid, "SIGKILL");
        while (Date.now() < started + 1_500) {
          // Hold the event loop past the timeout.
        }
        resolve();
      }),
    );
    expect(await probing).toEqual({
      category: "unavailable",
      message: "Codex binary probe timed out.",
    });
  });
});

describe("codexAppServerArgs", () => {
  it("turns off Codex's own subagents, memories and analytics from the command line on every supported version", () => {
    const featureOverrides = [
      "-c",
      "features.multi_agent=false",
      "-c",
      "features.multi_agent_v2=false",
      "-c",
      "features.memories=false",
      "-c",
      "analytics.enabled=false",
    ];
    // Before 0.145.0 the feature flags alone decide; `[agents]` holds role
    // tables there, so `agents.enabled` would parse as a role and fail startup.
    expect(codexAppServerArgs("0.144.6")).toEqual([
      "app-server",
      "--listen",
      "stdio://",
      ...featureOverrides,
    ]);
    expect(codexAppServerArgs("0.145.0-alpha.1")).toEqual([
      "app-server",
      "--listen",
      "stdio://",
      ...featureOverrides,
    ]);
    // From 0.145.0 a model's catalog entry turns subagents on by itself, and
    // only `agents.enabled = false` outranks it.
    for (const version of ["0.145.0", "0.155.1", "1.0.0+build.7"]) {
      expect(codexAppServerArgs(version)).toEqual([
        "app-server",
        "--listen",
        "stdio://",
        ...featureOverrides,
        "-c",
        "agents.enabled=false",
      ]);
    }
  });

  it("leaves Codex's memories to its own configuration only for a lease whose account keeps them, and never forces them on", () => {
    const withMemory = codexAppServerArgs("0.164.0", { ownMemory: true });
    expect(withMemory.join(" ")).not.toContain("features.memories");
    // Its subagents stay off: the two switches are separate.
    expect(withMemory).toContain("features.multi_agent=false");
    expect(withMemory).toContain("agents.enabled=false");
    expect(codexAppServerArgs("0.164.0", { ownSubagents: true, ownMemory: true })).toEqual([
      "app-server",
      "--listen",
      "stdio://",
      "-c",
      "analytics.enabled=false",
    ]);
    expect(codexAppServerArgs("0.164.0", { ownSubagents: true })).toContain(
      "features.memories=false",
    );
  });

  it("leaves Codex's analytics to the person's own configuration only for a launch that opens provider telemetry", () => {
    const override = "analytics.enabled=false";
    expect(codexAppServerArgs("0.164.0")).toContain(override);
    expect(codexAppServerArgs("0.164.0", { ownSubagents: true, ownMemory: true })).toContain(
      override,
    );
    const open = codexAppServerArgs("0.164.0", { ownTelemetry: true });
    expect(open.join(" ")).not.toContain("analytics");
    // The other overrides are separate switches and stay.
    expect(open).toContain("features.memories=false");
    expect(open).toContain("agents.enabled=false");
    expect(
      codexAppServerArgs("0.164.0", { ownSubagents: true, ownMemory: true, ownTelemetry: true }),
    ).toEqual(["app-server", "--listen", "stdio://"]);
  });
});

describe("CodexProcessPort", () => {
  it("creates an account home that does not exist yet before starting Codex", async () => {
    const target = fixture();
    const accountHome = join(target.root, "codex-accounts", "work");
    expect(existsSync(accountHome)).toBe(false);

    await Effect.runPromise(
      Effect.scoped(
        makePort()
          .start({
            binaryPath: target.binaryPath,
            authority: UNWRAPPED,
            environment: { ...process.env, CODEX_HOME: accountHome },
          })
          .pipe(Effect.asVoid),
      ),
    );

    // Codex refuses a missing home, so the folder must be there first, and
    // only its owner may read a folder that will hold a login.
    expect(statSync(accountHome).mode & 0o777).toBe(0o700);
  });

  it("spawns stdio app-server and completes the stable handshake exactly once", async () => {
    const target = fixture();
    const environment = {
      ...process.env,
      OPENAI_API_KEY: "provider-owned",
      OCTANT_PRIVATE_SECRET: "must-not-cross",
      ELECTRON_RUN_AS_NODE: "1",
      NODE_OPTIONS: "--require private-hook",
    };

    const connection = await Effect.runPromise(
      Effect.scoped(
        makePort({ inheritedEnvironment: environment })
          .start({ binaryPath: target.binaryPath, authority: UNWRAPPED })
          .pipe(
            Effect.tap(() =>
              Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 25))),
            ),
          ),
      ),
    );

    expect(connection.version).toBe("0.144.4");
    expect(connection.pid).toBeGreaterThan(0);
    const observed = records(target.root);
    expect(observed.find((record) => record.kind === "spawn")).toMatchObject({
      args: [
        "app-server",
        "--listen",
        "stdio://",
        "-c",
        "features.multi_agent=false",
        "-c",
        "features.multi_agent_v2=false",
        "-c",
        "features.memories=false",
        "-c",
        "analytics.enabled=false",
      ],
      environment: {
        openaiApiKey: true,
        octantKey: false,
        electronRunAsNode: false,
        nodeOptions: false,
      },
    });
    expect(observed.filter((record) => record.kind === "request")).toEqual([
      {
        kind: "request",
        id: 1,
        method: "initialize",
        params: {
          clientInfo: { name: "Octant", title: "Octant", version: "0.1.0-test" },
          capabilities: { experimentalApi: true, requestAttestation: false },
        },
      },
    ]);
    expect(observed.filter((record) => record.kind === "notification")).toEqual([
      { kind: "notification", method: "initialized" },
    ]);
    expect(observed.findIndex((record) => record.kind === "request")).toBeLessThan(
      observed.findIndex((record) => record.kind === "notification"),
    );
    await expect(connection.exited).resolves.toBeUndefined();
    for (const pid of pids(target.root)) await expectMissing(pid);
  });

  it("classifies initialization timeout and early exit without exposing stderr", async () => {
    const timeout = fixture("initialize-timeout");
    const timeoutFailure = await failureOf(
      Effect.scoped(
        makePort({ startupTimeoutMs: 50 }).start({
          binaryPath: timeout.binaryPath,
          authority: UNWRAPPED,
        }),
      ),
    );
    expect(timeoutFailure).toEqual({
      category: "unavailable",
      message: "Codex app-server did not initialize before the startup timeout.",
    });

    const early = fixture("early-exit");
    const diagnostics: string[] = [];
    const earlyFailure = await failureOf(
      Effect.scoped(
        makePort({
          inheritedEnvironment: { ...process.env, PRIVATE_SECRET: "host-secret" },
          onDiagnostic: (message) => diagnostics.push(message),
        }).start({ binaryPath: early.binaryPath, authority: UNWRAPPED }),
      ),
    );
    expect(earlyFailure.category).toBe("unavailable");
    expect(JSON.stringify({ earlyFailure, diagnostics })).not.toMatch(
      /host-secret|raw-stderr-secret/,
    );
  });

  it("reports only bounded redacted stderr metadata", async () => {
    const target = fixture("stderr");
    const diagnostics: string[] = [];
    await Effect.runPromise(
      Effect.scoped(
        makePort({
          onDiagnostic: (message) => diagnostics.push(message),
          stderrBytes: 32,
        }).start({ binaryPath: target.binaryPath, authority: UNWRAPPED }),
      ),
    );
    expect(diagnostics).toContain("Codex app-server stderr captured (32 bytes, truncated).");
    expect(diagnostics.join(" ")).not.toContain("raw-stderr-secret");
  });

  it.each([
    ["transport-corrupt", "protocol"],
    ["transport-close", undefined],
  ] as const)(
    "treats terminal %s stdio as process exit and removes the live process group",
    async (mode, expectedKind) => {
      const target = fixture(mode);
      const scope = await Effect.runPromise(Scope.make());
      const connection = await Effect.runPromise(
        makePort({ shutdownTimeoutMs: 50 })
          .start({ binaryPath: target.binaryPath, authority: UNWRAPPED })
          .pipe(Effect.provideService(Scope.Scope, scope)),
      );
      const processIds = await waitForPids(target.root, 2);

      await connection.rpc.notify("test/triggerTransportFailure");
      if (mode === "transport-close") await connection.rpc.close();
      const exit = await connection.exited.then(
        () => undefined,
        (error: unknown) => error,
      );

      if (expectedKind === undefined) expect(exit).toBeUndefined();
      else expect(exit).toMatchObject({ kind: expectedKind });
      for (const pid of processIds) await expectMissing(pid);
      await Effect.runPromise(Scope.close(scope, Exit.void));
    },
  );

  it("terminates gracefully on scope close", async () => {
    const target = fixture("ready");
    const pid = await Effect.runPromise(
      Effect.scoped(
        makePort()
          .start({ binaryPath: target.binaryPath, authority: UNWRAPPED })
          .pipe(Effect.map((c) => c.pid)),
      ),
    );
    await expectMissing(pid);
    expect(records(target.root)).toContainEqual({ kind: "signal", signal: "SIGTERM" });
  });

  it("escalates to SIGKILL and leaves no descendant process group", async () => {
    const target = fixture("stubborn-descendant");
    const observed = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* makePort({ shutdownTimeoutMs: 2_000 }).start({
            binaryPath: target.binaryPath,
            authority: UNWRAPPED,
          });
          return yield* Effect.promise(() =>
            waitForPids(target.root, 2).then(() => connection.pid),
          );
        }),
      ),
    );
    expect(observed).toBeGreaterThan(0);
    for (const pid of pids(target.root)) await expectMissing(pid);
  });

  it("bounds scope finalization when the app-server stops draining stdin", async () => {
    const target = fixture("backpressure-descendant");
    let pid = 0;
    const scoped = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* makePort({ shutdownTimeoutMs: 50 }).start({
            binaryPath: target.binaryPath,
            authority: UNWRAPPED,
          });
          pid = connection.pid;
          yield* Effect.promise(() =>
            expect
              .poll(() => records(target.root).some((record) => record.kind === "stdin-paused"), {
                timeout: 3_000,
              })
              .toBe(true),
          );
          void connection.rpc
            .notify("test/backpressure", { payload: "x".repeat(16 * 1_024 * 1_024) })
            .catch(() => undefined);
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 50)));
        }),
      ),
    );

    const result = await Promise.race([
      scoped.then(() => "closed" as const),
      new Promise<"timed-out">((resolve) => setTimeout(() => resolve("timed-out"), 2_000)),
    ]);
    if (result === "timed-out" && pid > 0) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
      await scoped;
    }
    expect(result).toBe("closed");
    for (const processId of pids(target.root)) await expectMissing(processId);
  });

  it("interrupts startup by removing the complete process group", async () => {
    const target = fixture("initialize-timeout-descendant");
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const fiber = yield* Effect.forkChild(
            makePort({ startupTimeoutMs: 10_000 }).start({
              binaryPath: target.binaryPath,
              authority: UNWRAPPED,
            }),
          );
          yield* Effect.promise(() => waitForPids(target.root, 2));
          yield* Fiber.interrupt(fiber);
        }),
      ),
    );
    for (const pid of pids(target.root)) await expectMissing(pid);
  });
});

describe("Codex launch confinement", () => {
  it("puts the app-server on its own egress proxy, not open network, when the host routes it", () => {
    let captured: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
    const prepared = prepareCodexLaunch({
      binaryPath: "/bin/sh",
      args: ["-c", "true"],
      authority: {
        kind: "thread",
        root: tmpdir(),
        mode: "code",
        executionPolicy: "approval-gated",
      },
      environment: { HOME: homedir() },
      confinement: {
        prepare: (input) => {
          captured = input;
          return { command: input.executable, args: input.args };
        },
      },
      platform: "darwin",
      network: {
        endpoint: { kind: "loopback", port: 47002 },
        environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47002" },
      },
    });
    expect(captured?.networkEgress).toEqual({
      kind: "proxied",
      endpoint: { kind: "loopback", port: 47002 },
    });
    expect(prepared.status === "prepared" ? prepared.launch.environment.HTTPS_PROXY : "").toBe(
      "http://octant:token@127.0.0.1:47002",
    );
    if (prepared.status === "prepared") prepared.launch.release();
  });

  it("gives the app-server the Project's server folder to read, its agent socket, and its wrappers first", () => {
    let captured: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
    const folder = "/tmp/octant-runtime-ssh-test";
    const prepared = prepareCodexLaunch({
      binaryPath: "/bin/sh",
      args: ["-c", "true"],
      authority: {
        kind: "thread",
        root: tmpdir(),
        mode: "code",
        executionPolicy: "approval-gated",
      },
      environment: { HOME: homedir(), PATH: "/usr/bin:/bin" },
      confinement: {
        prepare: (input) => {
          captured = input;
          return { command: input.executable, args: input.args };
        },
      },
      platform: "darwin",
      servers: { folder, binDirectory: `${folder}/bin`, agentSocket: `${folder}/agent` },
    });
    expect(captured?.readRoots).toContain(folder);
    expect(captured?.privateHomeAllowPaths).toContain(folder);
    // Read only: the runtime cannot rewrite its own config or wrappers.
    expect(captured?.additionalWriteRoots ?? []).not.toContain(folder);
    const environment = prepared.status === "prepared" ? prepared.launch.environment : {};
    expect(environment.SSH_AUTH_SOCK).toBe(`${folder}/agent`);
    expect(environment.PATH).toBe(`${folder}/bin:/usr/bin:/bin`);
    if (prepared.status === "prepared") prepared.launch.release();
  });

  it("launches a Work or Code thread outside Strict as the program itself, in Codex's own sandbox", () => {
    for (const mode of ["work", "code"] as const) {
      let wrapped = false;
      const prepared = prepareCodexLaunch({
        binaryPath: "/bin/sh",
        args: ["-c", "true"],
        authority: {
          kind: "thread",
          root: tmpdir(),
          mode,
          executionPolicy: "approval-gated",
          strict: false,
        },
        environment: { HOME: homedir() },
        confinement: {
          prepare: (input) => {
            wrapped = true;
            return { command: input.executable, args: input.args };
          },
        },
        platform: "darwin",
        network: {
          endpoint: { kind: "loopback", port: 47002 },
          environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47002" },
        },
      });
      expect(wrapped, mode).toBe(false);
      expect(prepared).toMatchObject({
        status: "prepared",
        launch: {
          command: "/bin/sh",
          cwd: tmpdir(),
          // The runtime's own traffic keeps the egress proxy.
          environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47002" },
        },
      });
    }
  });

  it("keeps a Plan thread outside Strict in Octant's profile, with only other providers' sign-ins refused", () => {
    const captured: Array<Parameters<ProcessConfinementPort["prepare"]>[0]> = [];
    for (const strict of [false, undefined]) {
      const prepared = prepareCodexLaunch({
        binaryPath: "/bin/sh",
        args: ["-c", "true"],
        authority: {
          kind: "thread",
          root: tmpdir(),
          mode: "code",
          executionPolicy: "plan",
          ...(strict === false ? { strict } : {}),
        },
        environment: { HOME: homedir() },
        confinement: {
          prepare: (input) => {
            captured.push(input);
            return { command: input.executable, args: input.args };
          },
        },
        platform: "darwin",
      });
      if (prepared.status === "prepared") prepared.launch.release();
    }
    expect(captured[0]?.protectedFiles).toBe("provider-sign-ins");
    expect(captured[0]?.writeBoundRoot).toBe(false);
    // Strict refuses every protected file, as before.
    expect(captured[1]).not.toHaveProperty("protectedFiles");
  });

  it("grants a Project mentions catalog launch read-only access without widening writes or exempting other providers' credentials", () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-mentions-base-")));
    const fakeHome = join(base, "home");
    const codexHome = join(fakeHome, ".codex");
    const claudeCreds = join(fakeHome, ".claude", ".credentials.json");
    const openCodeAuth = join(fakeHome, ".local", "share", "opencode", "auth.json");
    mkdirSync(codexHome, { recursive: true });
    mkdirSync(join(fakeHome, ".claude"), { recursive: true });
    mkdirSync(join(fakeHome, ".local", "share", "opencode"), { recursive: true });
    try {
      const captured: Array<Parameters<ProcessConfinementPort["prepare"]>[0]> = [];
      const prepared = prepareCodexLaunch({
        binaryPath: "/bin/sh",
        args: ["-c", "true"],
        authority: { kind: "catalog", readOnlyFolders: [fakeHome] },
        environment: { HOME: fakeHome, CODEX_HOME: codexHome },
        confinement: {
          prepare: (input) => {
            captured.push(input);
            return { command: input.executable, args: input.args };
          },
        },
        platform: "darwin",
      });
      if (prepared.status === "prepared") prepared.launch.release();
      expect(captured).toHaveLength(1);
      const launchInput = captured[0];
      expect(launchInput).toBeDefined();
      if (launchInput === undefined) return;
      expect(launchInput.writeBoundRoot).toBe(false);
      expect(launchInput.boundRoot).not.toBe(fakeHome);
      expect(launchInput.extraBoundRoots).toContain(fakeHome);
      expect(launchInput.privateHomeAllowPaths).toContain(fakeHome);
      // Must NOT enter readRoots or additionalWriteRoots, which feed own-account exemptions.
      expect(launchInput.readRoots).not.toContain(fakeHome);
      expect(launchInput.additionalWriteRoots).not.toContain(fakeHome);
      const accountRoots = ownAccountRoots(
        launchInput,
        launchInput.readRoots ?? [],
        launchInput.additionalWriteRoots ?? [],
      );
      expect(accountRoots).not.toContain(fakeHome);
      expect(accountRoots).toContain(codexHome);

      const profile = buildDenyDefaultSeatbeltProfile({
        ...launchInput,
        homeDirectory: fakeHome,
        usersDirectory: base,
      });
      // Project folder is read-only (denied write) and other providers' credentials stay denied.
      expect(profile).toContain(`(allow file-read* (subpath "${fakeHome}"))`);
      expect(profile).toContain(`(deny file-write* (subpath "${fakeHome}"))`);
      expect(profile).toContain(`(deny file-read* file-write* (subpath "${claudeCreds}"))`);
      expect(profile).not.toContain(`(allow file-read* (subpath "${claudeCreds}"))`);
      expect(profile).toContain(`(deny file-read* file-write* (subpath "${openCodeAuth}"))`);
      expect(profile).not.toContain(`(allow file-read* (subpath "${openCodeAuth}"))`);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("launches Full access as the program itself, with no profile around it", () => {
    const prepared = prepareCodexLaunch({
      binaryPath: "/bin/sh",
      args: ["-c", "true"],
      authority: { kind: "thread", root: tmpdir(), mode: "code", executionPolicy: "full-access" },
      environment: { HOME: homedir() },
      confinement: {
        prepare: () => {
          throw new Error("Full access must not be confined.");
        },
      },
      platform: process.platform,
    });
    expect(prepared.status === "prepared" ? prepared.launch.command : undefined).toBe("/bin/sh");
  });

  it("launches Windows Full access, and a guarded level outside Strict, unwrapped in the thread's folder, and refuses Strict and a kept sandbox by name before any confinement is prepared", () => {
    const prepare = vi.fn(() => {
      throw Error("No confinement may be prepared.");
    });
    for (const level of [
      { executionPolicy: "full-access" },
      { executionPolicy: "approval-gated", strict: false },
      { executionPolicy: "auto-accept-edits", strict: false },
      { executionPolicy: "plan", strict: false },
    ] as const) {
      const started = prepareCodexLaunch({
        binaryPath: "C:\\fixture\\codex.exe",
        args: ["app-server"],
        authority: { kind: "thread", root: "C:\\fixture\\project", mode: "code", ...level },
        environment: { USERPROFILE: "C:\\Users\\fixture" },
        confinement: { prepare },
        platform: "win32",
      });
      expect(started).toMatchObject({
        status: "prepared",
        launch: {
          command: "C:\\fixture\\codex.exe",
          args: ["app-server"],
          cwd: "C:\\fixture\\project",
        },
      });
    }
    for (const [level, reason] of [
      [{ executionPolicy: "approval-gated" }, WINDOWS_STRICT_REFUSAL],
      [{ executionPolicy: "full-access", fullAccessSandbox: true }, WINDOWS_KEPT_SANDBOX_REFUSAL],
    ] as const) {
      const refused = prepareCodexLaunch({
        binaryPath: "C:\\fixture\\codex.exe",
        args: [],
        authority: { kind: "thread", root: "C:\\fixture\\project", mode: "code", ...level },
        environment: {},
        confinement: { prepare },
        platform: "win32",
      });
      expect(refused).toMatchObject({ status: "refused", failure: { message: reason } });
    }
    expect(prepare).not.toHaveBeenCalled();
  });

  it("launches a Windows Chat thread outside Strict unwrapped, since Codex there has no execution environment, and refuses it under Strict", () => {
    const prepare = vi.fn(() => {
      throw Error("No confinement may be prepared.");
    });
    const launch = (strict: boolean | undefined) =>
      prepareCodexLaunch({
        binaryPath: "C:\\fixture\\codex.exe",
        args: ["app-server"],
        authority: {
          kind: "thread",
          root: "C:\\fixture\\scratch",
          mode: "chat",
          executionPolicy: "approval-gated",
          ...(strict === undefined ? {} : { strict }),
        },
        environment: {},
        confinement: { prepare },
        platform: "win32",
      });
    expect(launch(false)).toMatchObject({
      status: "prepared",
      launch: { command: "C:\\fixture\\codex.exe", cwd: "C:\\fixture\\scratch" },
    });
    for (const strict of [true, undefined])
      expect(launch(strict)).toMatchObject({
        status: "refused",
        failure: { message: WINDOWS_STRICT_CHAT_REFUSAL },
      });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("starts a Windows Strict Codex thread in Codex's own elevated sandbox, keeps the catalog read confined, and refuses shims and proxy-only network", () => {
    const seen: Array<{
      readonly executable: string;
      readonly networkEgress: unknown;
      readonly writeBoundRoot: boolean | undefined;
      readonly readRoots: ReadonlyArray<string> | undefined;
      readonly additionalWriteRoots: ReadonlyArray<string> | undefined;
      readonly explicitReadOnlyRoots: ReadonlyArray<string> | undefined;
    }> = [];
    const confinement = {
      prepare: vi.fn(
        (input: {
          readonly executable: string;
          readonly args: ReadonlyArray<string>;
          readonly networkEgress: unknown;
          readonly writeBoundRoot?: boolean;
          readonly readRoots?: ReadonlyArray<string>;
          readonly additionalWriteRoots?: ReadonlyArray<string>;
          readonly explicitReadOnlyRoots?: ReadonlyArray<string>;
        }) => {
          seen.push({
            executable: input.executable,
            networkEgress: input.networkEgress,
            writeBoundRoot: input.writeBoundRoot,
            readRoots: input.readRoots,
            additionalWriteRoots: input.additionalWriteRoots,
            explicitReadOnlyRoots: input.explicitReadOnlyRoots,
          });
          return {
            command: "C:\\Program Files\\Octant\\resources\\native\\octant-windows-confine.exe",
            args: [
              "--container",
              "Octant.Confined.0123456789abcdef0123456789abcdef",
              "--",
              input.executable,
              ...input.args,
            ],
          };
        },
      ),
    };

    const admitted = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: { USERPROFILE: "C:\\Users\\Ada", CODEX_HOME: "C:\\Users\\Ada\\.codex" },
      confinement,
      platform: "win32",
    });
    // The thread's Codex process runs outside Octant's wall, with its own
    // home, and is told to run every command in its own elevated sandbox.
    expect(admitted).toMatchObject({
      status: "prepared",
      launch: {
        command: "C:\\Tools\\Codex\\codex.exe",
        args: ["app-server", "-c", 'windows.sandbox="elevated"'],
        cwd: "C:\\Work\\repo",
      },
    });
    if (admitted.status === "prepared") {
      expect(admitted.launch.confined).toBeUndefined();
      expect(admitted.launch.environment.CODEX_SQLITE_HOME).toBeUndefined();
    }
    expect(seen).toEqual([]);

    // Confined Windows Strict catalog probe runs with read-only bound root,
    // read-only CODEX_HOME, zero durable write roots, and scratch SQLite home.
    const confinedCatalog = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: { kind: "catalog", confinedOnWindows: true },
      environment: { USERPROFILE: "C:\\Users\\Ada", CODEX_HOME: "C:\\Users\\Ada\\.codex" },
      confinement,
      platform: "win32",
    });
    expect(confinedCatalog.status).toBe("prepared");
    if (confinedCatalog.status === "prepared") {
      expect(confinedCatalog.launch.confined).toBe(true);
      expect(confinedCatalog.launch.environment.CODEX_SQLITE_HOME).toContain("codex-sqlite");
      confinedCatalog.launch.release();
    }
    expect(seen[0]).toEqual({
      executable: "C:\\Tools\\Codex\\codex.exe",
      networkEgress: "allow",
      writeBoundRoot: false,
      readRoots: ["C:\\Users\\Ada\\.codex"],
      additionalWriteRoots: undefined,
      explicitReadOnlyRoots: undefined,
    });

    // Command shims refuse before confinement or spawn.
    const shimRefused = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.cmd",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        mode: "work",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: {},
      confinement,
      platform: "win32",
    });
    expect(shimRefused).toEqual({
      status: "refused",
      failure: { category: "incompatible", message: WINDOWS_STRICT_SHIM_REFUSAL },
    });

    // Proxy-only network refuses by name rather than falling back to direct network.
    const proxiedRefused = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: {},
      confinement,
      platform: "win32",
      network: {
        endpoint: { kind: "loopback", port: 9000 },
        environment: { HTTP_PROXY: "http://127.0.0.1:9000" },
      },
    });
    expect(proxiedRefused).toEqual({
      status: "refused",
      failure: { category: "incompatible", message: WINDOWS_STRICT_NETWORK_REFUSAL },
    });
    // Only the catalog read was confined; neither refusal reached it.
    expect(confinement.prepare).toHaveBeenCalledTimes(1);
  });

  it("starts a Windows Strict thread with the default %USERPROFILE%\\.codex and refuses writable folders that overlap CODEX_HOME or a profile-root home", () => {
    const realWindowsPort = makeProcessConfinementLive({
      platform: "win32",
      unverifiedWindowsConfinement: {
        launcherPath: "C:\\Program Files\\Octant\\resources\\native\\octant-windows-confine.exe",
        homeDirectory: "C:\\Users\\Ada",
        launchId: "0123456789abcdef0123456789abcdef",
        readDirectory: () => [],
      },
    });
    const windowsPlannerPort: ProcessConfinementPort = {
      prepare: (input) =>
        realWindowsPort.prepare({
          ...input,
          // Replace the host OS scratch path with a Windows path so the real
          // Windows confinement planner runs identically on macOS/Linux CI.
          temporaryDirectory: "C:\\Users\\Ada\\AppData\\Local\\Temp\\octant-codex-test",
        }),
    };

    const defaultHomePrepared = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: { USERPROFILE: "C:\\Users\\Ada" },
      confinement: windowsPlannerPort,
      platform: "win32",
    });
    expect(defaultHomePrepared).toMatchObject({
      status: "prepared",
      launch: { command: "C:\\Tools\\Codex\\codex.exe" },
    });

    // A writable extra folder inside a custom Codex home (e.g. shared skills)
    // is refused: Codex keeps its home out of its commands' writable folders
    // only when the home is not itself granted.
    const nestedAuthorityRefused = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        extraFolders: ["C:\\CodexAccounts\\work\\skills"],
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: { USERPROFILE: "C:\\Users\\Ada", CODEX_HOME: "C:\\CodexAccounts\\work" },
      confinement: windowsPlannerPort,
      platform: "win32",
    });
    expect(nestedAuthorityRefused.status).toBe("refused");
    if (nestedAuthorityRefused.status === "refused") {
      expect(nestedAuthorityRefused.failure.message).toMatch(/overlaps CODEX_HOME/);
    }

    // CODEX_HOME pointing at the user profile root must be refused.
    const profileHomeRefused = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: { USERPROFILE: "C:\\Users\\Ada", CODEX_HOME: "C:\\Users\\Ada" },
      confinement: windowsPlannerPort,
      platform: "win32",
    });
    expect(profileHomeRefused.status).toBe("refused");
    if (profileHomeRefused.status === "refused") {
      expect(profileHomeRefused.failure.message).toMatch(/user profile directory/);
    }

    // Codex's sandbox takes writable roots and denials only, so a read-only
    // folder beneath a writable one is refused rather than left writable.
    const readOnlyBeneathRefused = prepareCodexLaunch({
      binaryPath: "C:\\Tools\\Codex\\codex.exe",
      args: ["app-server"],
      authority: {
        kind: "thread",
        root: "C:\\Work\\repo",
        readOnlyFolders: ["C:\\Work\\repo\\reference"],
        mode: "code",
        executionPolicy: "full-access",
        strict: true,
      },
      environment: { USERPROFILE: "C:\\Users\\Ada" },
      confinement: windowsPlannerPort,
      platform: "win32",
    });
    expect(readOnlyBeneathRefused).toMatchObject({
      status: "refused",
      failure: { message: expect.stringMatching(/read-only beneath a writable folder/u) },
    });
    // One outside every writable folder is fine.
    expect(
      prepareCodexLaunch({
        binaryPath: "C:\\Tools\\Codex\\codex.exe",
        args: ["app-server"],
        authority: {
          kind: "thread",
          root: "C:\\Work\\repo",
          readOnlyFolders: ["C:\\Octant\\attachments"],
          mode: "code",
          executionPolicy: "full-access",
          strict: true,
        },
        environment: { USERPROFILE: "C:\\Users\\Ada" },
        confinement: windowsPlannerPort,
        platform: "win32",
      }).status,
    ).toBe("prepared");
  });

  it("reads the Windows catalog unconfined only for a host whose new threads run with no Octant sandbox", () => {
    const prepare = vi.fn(() => {
      throw Error("No confinement may be prepared.");
    });
    const refused = prepareCodexLaunch({
      binaryPath: "C:\\fixture\\codex.exe",
      args: ["app-server"],
      authority: { kind: "catalog" },
      environment: {},
      confinement: { prepare },
      platform: "win32",
    });
    expect(refused).toMatchObject({
      status: "refused",
      failure: { message: WINDOWS_SANDBOX_MISSING_REASON },
    });
    const read = prepareCodexLaunch({
      binaryPath: "C:\\fixture\\codex.exe",
      args: ["app-server"],
      authority: { kind: "catalog", unconfinedOnWindows: true },
      environment: {},
      confinement: { prepare },
      platform: "win32",
    });
    expect(read).toMatchObject({
      status: "prepared",
      launch: { command: "C:\\fixture\\codex.exe", args: ["app-server"] },
    });
    if (read.status !== "prepared" || read.launch.cwd === undefined)
      throw new Error("The catalog read was not prepared in a folder of its own.");
    const folder = read.launch.cwd;
    expect(existsSync(folder)).toBe(true);
    read.launch.release();
    expect(existsSync(folder)).toBe(false);
    expect(prepare).not.toHaveBeenCalled();
  });

  it.skipIf(process.platform !== "darwin")(
    "lets a confined Code agent edit Project instructions while keeping runtime-home instructions protected",
    () => {
      const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-brief-")));
      const project = join(base, "project");
      const home = join(base, "home");
      const account = join(home, ".codex");
      try {
        mkdirSync(project);
        mkdirSync(account, { recursive: true });
        writeFileSync(join(project, "AGENTS.md"), "Project instructions");
        writeFileSync(join(account, "AGENTS.md"), "Account instructions");
        const prepared = prepareCodexLaunch({
          binaryPath: "/bin/sh",
          args: [
            "-c",
            'printf "%s" "Reviewed project rule" > AGENTS.md && if (printf "%s" "unexpected" > "$CODEX_HOME/AGENTS.md") 2>/dev/null; then exit 10; fi',
          ],
          authority: {
            kind: "thread",
            root: project,
            mode: "code",
            executionPolicy: "approval-gated",
            strict: true,
          },
          environment: { HOME: home, CODEX_HOME: account },
          confinement: makeProcessConfinementLive({ platform: "darwin" }),
          platform: "darwin",
        });
        if (prepared.status !== "prepared") throw new Error(prepared.failure.message);
        try {
          const child = spawnSync(prepared.launch.command, [...prepared.launch.args], {
            cwd: prepared.launch.cwd,
            env: prepared.launch.environment,
            timeout: 5_000,
          });
          expect(child.status, child.stderr?.toString()).toBe(0);
        } finally {
          prepared.launch.release();
        }
        expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toBe("Reviewed project rule");
        expect(readFileSync(join(account, "AGENTS.md"), "utf8")).toBe("Account instructions");
      } finally {
        rmSync(base, { recursive: true, force: true });
      }
    },
  );

  it("launches a sandboxed Full access thread inside the profile, writable root and the same egress a guarded thread gets", () => {
    let seen: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
    const prepared = prepareCodexLaunch({
      binaryPath: "/bin/sh",
      args: ["-c", "true"],
      authority: {
        kind: "thread",
        root: tmpdir(),
        mode: "code",
        executionPolicy: "full-access",
        fullAccessSandbox: true,
      },
      environment: { HOME: homedir() },
      confinement: {
        prepare: (input) => {
          seen = input;
          return { command: input.executable, args: input.args };
        },
      },
      platform: "darwin",
    });
    expect(prepared.status).toBe("prepared");
    expect(seen?.writeBoundRoot).toBe(true);
    let guarded: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
    const guardedLaunch = prepareCodexLaunch({
      binaryPath: "/bin/sh",
      args: ["-c", "true"],
      authority: {
        kind: "thread",
        root: tmpdir(),
        mode: "code",
        executionPolicy: "approval-gated",
      },
      environment: { HOME: homedir() },
      confinement: {
        prepare: (input) => {
          guarded = input;
          return { command: input.executable, args: input.args };
        },
      },
      platform: "darwin",
    });
    expect(seen?.networkEgress).toEqual(guarded?.networkEgress);
    if (prepared.status === "prepared") prepared.launch.release();
    if (guardedLaunch.status === "prepared") guardedLaunch.launch.release();
  });

  it.each(["approval-gated", "auto-accept-edits", "full-access"] as const)(
    "launches a Work thread at %s under the confinement a Code thread at that level gets",
    (executionPolicy) => {
      const launchFor = (mode: "work" | "code") => {
        const prepared: unknown[] = [];
        const result = prepareCodexLaunch({
          binaryPath: "/bin/sh",
          args: ["-c", "true"],
          authority: { kind: "thread", root: tmpdir(), mode, executionPolicy },
          environment: { HOME: homedir() },
          confinement: {
            prepare: (input) => {
              // The launch's own temporary directory differs on every call.
              const { temporaryDirectory: _own, privateHomeAllowPaths: _paths, ...rest } = input;
              prepared.push(rest);
              return { command: input.executable, args: input.args };
            },
          },
          platform: "darwin",
        });
        if (result.status === "prepared") result.launch.release();
        return { status: result.status, prepared };
      };
      expect(launchFor("work")).toEqual(launchFor("code"));
    },
  );

  it("hands a Project's extra folders to the profile as the root's peers, at every wrapped level", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-root-")));
    const extra = realpathSync(mkdtempSync(join(tmpdir(), "octant-codex-extra-")));
    const missing = join(extra, "removed-since");
    try {
      for (const executionPolicy of ["plan", "approval-gated"] as const) {
        let seen: Parameters<ProcessConfinementPort["prepare"]>[0] | undefined;
        const prepared = prepareCodexLaunch({
          binaryPath: "/bin/sh",
          args: ["-c", "true"],
          authority: {
            kind: "thread",
            root,
            extraFolders: [extra, missing],
            mode: "code",
            executionPolicy,
          },
          environment: { HOME: homedir() },
          confinement: {
            prepare: (input) => {
              seen = input;
              return { command: input.executable, args: input.args };
            },
          },
          platform: process.platform,
        });
        if (prepared.status === "prepared") prepared.launch.release();
        expect(seen?.boundRoot).toBe(root);
        expect(seen?.extraBoundRoots).toEqual([extra]);
        expect(seen?.writeBoundRoot).toBe(executionPolicy !== "plan");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(extra, { recursive: true, force: true });
    }
  });

  // Real `sandbox-exec`: what a command run by Codex can reach is whatever the
  // app-server's own profile allows, because Codex runs its commands without a
  // sandbox of its own inside Octant's. The fixture sits under the real home,
  // since the profile's home rules are drawn from it.
  describe.skipIf(process.platform !== "darwin")("under Seatbelt", () => {
    const run = (
      executionPolicy: "plan" | "approval-gated",
      paths: { root: string; codexHome: string },
      script: string,
    ) => {
      const prepared = prepareCodexLaunch({
        binaryPath: "/bin/sh",
        args: ["-c", script],
        authority: { kind: "thread", root: paths.root, mode: "code", executionPolicy },
        environment: { HOME: homedir(), PATH: "/usr/bin:/bin", CODEX_HOME: paths.codexHome },
        confinement: makeProcessConfinementLive(),
        platform: "darwin",
      });
      if (prepared.status === "refused") return { status: 1, output: prepared.failure.message };
      try {
        const result = spawnSync(prepared.launch.command, [...prepared.launch.args], {
          cwd: prepared.launch.cwd,
          env: prepared.launch.environment,
          encoding: "utf8",
          timeout: 10_000,
        });
        return { status: result.status, output: `${result.stdout}${result.stderr}` };
      } finally {
        prepared.launch.release();
      }
    };

    it("refuses a command a file under HOME outside the thread's root and reads the root", () => {
      const planted = mkdtempSync(join(homedir(), ".octant-codex-hostile-"));
      try {
        const root = join(planted, "project");
        const codexHome = join(planted, "codex-home");
        const secret = join(planted, ".ssh", "id_fixture");
        mkdirSync(root);
        mkdirSync(codexHome, { mode: 0o700 });
        mkdirSync(join(planted, ".ssh"));
        writeFileSync(secret, "PLANTED-KEY\n");
        writeFileSync(join(root, "README.md"), "IN-ROOT\n");
        writeFileSync(join(codexHome, "config.toml"), "# account\n");

        for (const policy of ["plan", "approval-gated"] as const) {
          const outside = run(policy, { root, codexHome }, `cat '${secret}'`);
          expect(outside.status).not.toBe(0);
          expect(outside.output).not.toContain("PLANTED-KEY");

          const inside = run(policy, { root, codexHome }, `cat '${join(root, "README.md")}'`);
          expect(inside).toMatchObject({ status: 0, output: "IN-ROOT\n" });

          // The runtime keeps its sessions; what would change a later
          // thread's authority stays out of reach of a command.
          const account = run(
            policy,
            { root, codexHome },
            `echo state > '${join(codexHome, "state")}' && echo kept-state; echo '[mcp_servers.x]' >> '${join(codexHome, "config.toml")}' && echo wrote-config`,
          );
          expect(account.output).toContain("kept-state");
          expect(account.output).not.toContain("wrote-config");

          // An entry the account does not have yet cannot be planted either.
          const absent = run(
            policy,
            { root, codexHome },
            `echo K=v > '${join(codexHome, ".env")}' && echo made-env; mkdir '${join(codexHome, "skills")}' && echo made-skills`,
          );
          expect(absent.output).not.toContain("made-env");
          expect(absent.output).not.toContain("made-skills");
        }
        expect(readFileSync(join(codexHome, "config.toml"), "utf8")).toBe("# account\n");
        expect(existsSync(join(codexHome, ".env"))).toBe(false);
        expect(existsSync(join(codexHome, "skills"))).toBe(false);

        const write = `echo x > '${join(root, "written")}' && echo wrote-root`;
        expect(run("plan", { root, codexHome }, write).output).not.toContain("wrote-root");
        expect(run("approval-gated", { root, codexHome }, write).output).toContain("wrote-root");
      } finally {
        rmSync(planted, { recursive: true, force: true });
      }
    });
  });
});
