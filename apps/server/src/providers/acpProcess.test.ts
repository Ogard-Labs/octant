import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  ProviderExecutionPolicy,
  ProviderFailure,
  ProviderNativeSetup,
} from "@octant/contracts";
import { decodeProviderInstance } from "@octant/contracts";
import { Effect, Result } from "effect";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  acpNegotiationAccepted,
  acpWindowsSetupOffRefusal,
  ensureGrokRuntimeUnpacked,
  makeAcpConfinementLive,
  makeAcpProcessLive,
  probeAcpBinary,
  acpRunsOnOwnHome,
  sanitizeAcpEnvironment,
  type AcpConfinementPort,
  type AcpProbeOptions,
  type AcpProcessOptions,
} from "./acpProcess";
import {
  SEATBELT_DENY_SERVER_CONTROL_SOCKETS,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import { projectCodeEntries } from "@octant/domain";
import {
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_SANDBOX_MISSING_REASON,
  WINDOWS_STRICT_FOLDERLESS_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  windowsStrictRuntimeRefusal,
} from "@octant/domain/guardrail-policy";
import { NO_PROTECTED_FILES_CHANGES } from "@octant/domain/secret-guard-policy";
import { applyProtectedFilesChoice, configureSecretGuardLocations } from "../process/secretGuard";
import { endJustBeforeTimeout } from "../process/unreapedExit.test-support";
import { accountAcpProfile, acpProviderProfiles, type AcpProviderProfile } from "./acpProfiles";
import { addedAcpAgentProfile } from "./addedAcpAgent";

const fakeCliPath = fileURLToPath(new URL("./fixtures/fakeAcpAgent.py", import.meta.url));
const directories: string[] = [];

const kilo = acpProviderProfiles.kilo;
const opencode = acpProviderProfiles.opencode;
const devin = acpProviderProfiles.devin;
const vibe = acpProviderProfiles["mistral-vibe"];
const kimi = acpProviderProfiles["kimi-code"];
const grok = acpProviderProfiles.grok;
const goose = acpProviderProfiles.goose;
const glm = acpProviderProfiles.glm;
const gemini = acpProviderProfiles.gemini;
const copilot = acpProviderProfiles.copilot;
const cline = acpProviderProfiles.cline;
const qwen = acpProviderProfiles.qwen;
const fx = acpProviderProfiles.fx;
const antigravity = acpProviderProfiles.antigravity;
const profiles = Object.values(acpProviderProfiles).filter(
  (profile) => profile.kind !== "opencode",
);
const denyDefaultProfiles = [
  kilo,
  devin,
  vibe,
  grok,
  goose,
  glm,
  gemini,
  copilot,
  cline,
  qwen,
  fx,
  antigravity,
];

/** `--version` outputs per profile: [ready, too-old, malformed]. */
const versionOutputs: Record<AcpProviderProfile["kind"], readonly [string, string, string]> = {
  opencode: ["opencode2 v0.0.0-beta-18721", "opencode2 v0.0.0-beta-18720", "opencode2 preview"],
  kilo: ["7.4.11", "0.9.9", "kilo release 7.4.11 extra"],
  devin: ["devin 3000.1.27 (0d4bf12e)", "devin 3000.1.26 (0d4bf12e)", "devin release 3000.1.27"],
  "mistral-vibe": ["vibe-acp 2.24.1", "vibe-acp 2.24.0", "mistral vibe release 2.24.1 extra"],
  "kimi-code": ["0.27.0", "0.25.9", "Kimi Code build 0.27.0 private-noise"],
  grok: [
    "grok 1.0.4 (d846eb93d94d)",
    "grok 0.9.9 (d846eb93d94d)",
    "grok build 1.0.4 private-noise",
  ],
  goose: ["1.48.0", "1.47.9", "goose release 1.48.0 private-noise"],
  glm: ["1.8.0", "1.7.9", "glm-acp-agent 1.8.0 private-noise"],
  gemini: ["0.58.0", "0.57.9", "gemini-cli release 0.58.0 private-noise"],
  copilot: [
    "GitHub Copilot CLI 1.0.82.",
    "GitHub Copilot CLI 1.0.81.",
    "GitHub Copilot CLI 1.0.82. trailing-noise",
  ],
  cline: ["3.0.61", "3.0.60", "cline release 3.0.61 private-noise"],
  qwen: ["0.23.0", "0.22.9", "qwen-code release 0.23.0 private-noise"],
  fx: ["0.0.13", "0.0.12", "fx release 0.0.13 private-noise"],
  antigravity: ["agy 1.5.12", "agy 1.4.5", "agy development build private-noise"],
  // An added agent has no floor, so it has no too-old release.
  "acp-agent": ["1.2.3", "1.2.3", "no version"],
};
const readyVersions: Record<AcpProviderProfile["kind"], string> = {
  opencode: "0.0.0",
  kilo: "7.4.11",
  devin: "3000.1.27",
  "mistral-vibe": "2.24.1",
  "kimi-code": "0.27.0",
  grok: "1.0.4",
  goose: "1.48.0",
  glm: "1.8.0",
  gemini: "0.58.0",
  copilot: "1.0.82",
  cline: "3.0.61",
  qwen: "0.23.0",
  fx: "0.0.13",
  antigravity: "1.5.12",
  "acp-agent": "1.2.3",
};

function fixture(profile: AcpProviderProfile, mode = "ready") {
  const root = mkdtempSync(join(tmpdir(), "octant-acp-"));
  directories.push(root);
  const binaryPath = join(root, "agent-fixture");
  const [ready, old, malformed] = versionOutputs[profile.kind];
  const versionOutput =
    mode === "version-old" ? old : mode === "version-malformed" ? malformed : ready;
  if (profile.process.npmPackageName !== undefined) {
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ name: profile.process.npmPackageName, version: versionOutput })}\n`,
    );
  }
  writeFileSync(
    binaryPath,
    `#!/bin/sh\nif [ "\${1:-}" = "--version" ]; then printf '%s\\n' '${versionOutput}'; exit 0; fi\nif [ '${mode}' = 'startup-argument-error' ]; then printf '%s\\n' 'error: unexpected argument --private-token=must-not-cross' >&2; exit 2; fi\nFAKE_ACP_MODE='${mode}' FAKE_ACP_ROOT='${root}' FAKE_ACP_AGENT_NAME='${profile.process.agentName}' exec /usr/bin/python3 '${fakeCliPath}' "$@"\n`,
  );
  chmodSync(binaryPath, 0o755);
  const sandboxPath = join(root, "sandbox-exec");
  writeFileSync(sandboxPath, '#!/bin/sh\nshift 3\nexec "$@"\n', { mode: 0o700 });
  chmodSync(sandboxPath, 0o700);
  const bwrapPath = join(root, "bwrap");
  writeFileSync(bwrapPath, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
  chmodSync(bwrapPath, 0o700);
  return { binaryPath, root, sandboxPath, bwrapPath, canonicalRoot: realpathSync(root) };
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

function spawnRecord(root: string) {
  return records(root).find((record) => record.kind === "spawn") as
    | { args: string[]; cwd: string; environment: Record<string, string> }
    | undefined;
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}

async function failureOf<A>(effect: Effect.Effect<A, ProviderFailure, never>) {
  const either = await Effect.runPromise(Effect.result(effect));
  expect(Result.isFailure(either)).toBe(true);
  if (Result.isSuccess(either)) throw new Error("Expected a typed provider failure.");
  return either.failure;
}

const passthroughConfinement: AcpConfinementPort = {
  prepare: (input) =>
    Effect.succeed({
      command: input.binaryPath,
      args: [],
      cwd: input.root,
      environment: input.environment,
    }),
};

/**
 * These suites assert protocol and lifecycle, not the profile. The live builder
 * refuses on a host without `sandbox-exec`, so the version launch is prepared
 * with the confinement passed straight through.
 */
const passthroughVersionProbeConfinement: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

function probeAcp(
  profile: AcpProviderProfile,
  binaryPath: string,
  overrides: AcpProbeOptions = {},
) {
  return probeAcpBinary(profile, binaryPath, {
    confinement: passthroughVersionProbeConfinement,
    ...overrides,
  });
}

function port(overrides: Partial<AcpProcessOptions> = {}) {
  return makeAcpProcessLive({
    confinement: passthroughConfinement,
    versionProbeConfinement: passthroughVersionProbeConfinement,
    // The process suite runs profiles in parallel under the monorepo test
    // load. Keep fixture startup tolerant of scheduler contention; production
    // uses the separate 10s default in acpProcess.ts.
    startupTimeoutMs: 2_000,
    shutdownTimeoutMs: 100,
    ...overrides,
  });
}

beforeAll(() => chmodSync(fakeCliPath, 0o755));

afterAll(() => {
  for (const root of directories.splice(0)) {
    for (const record of records(root)) {
      if (record.kind !== "pid") continue;
      try {
        process.kill(-Number(record.pid), "SIGKILL");
      } catch {}
    }
    rmSync(root, { recursive: true, force: true });
  }
});

it("checks the companion identity, fork lineage and folder before moving a Vibe session", async () => {
  const fixtureRoot = fixture(vibe).root;
  const managedHome = join(fixtureRoot, "managed");
  const sourceRoot = join(fixtureRoot, "source");
  const root = join(fixtureRoot, "target");
  for (const folder of [managedHome, sourceRoot, root]) mkdirSync(folder);
  const binaryPath = join(fixtureRoot, "vibe-acp");
  const companion = join(fixtureRoot, "vibe-app-server");
  writeFileSync(binaryPath, "#!/bin/sh\necho vibe-acp 3.2.0\n", { mode: 0o700 });
  const launcher = port();
  const relocate = launcher.relocateVibeSession;
  if (!relocate) throw new Error("Missing local Vibe relocation port");
  const request = {
    profile: vibe,
    managedHome,
    binaryPath,
    root,
    readOnlyFolders: [sourceRoot],
    executionPolicy: "plan" as const,
    mode: "code" as const,
    purpose: "session" as const,
    move: {
      version: "3.2.0",
      sourceRoot,
      sourceSessionId: "source",
      childSessionId: "child",
      current: () => true,
    },
  };
  for (const problem of ["release", "lineage", "busy", "wrong-result", "ok"]) {
    const log = join(fixtureRoot, problem + ".log");
    writeFileSync(
      companion,
      `#!/usr/bin/python3
import json,sys
log=open(${JSON.stringify(log)},"w")
for line in sys.stdin:
  msg=json.loads(line)
  method=msg["method"]
  print(method,file=log,flush=True)
  if method=="initialized":continue
  if method=="initialize":result={"serverInfo":{"name":"vibe-app-server","version":"${problem === "release" ? "3.1.0" : "3.2.0"}"}}
  else:
    assert msg["params"]["sessionId"]=="child"
    cwd=${JSON.stringify(sourceRoot)}
    if method=="session/relocate" and "${problem}"!="wrong-result":cwd=msg["params"]["cwd"]
    result={"state":{"session":{"id":"child","parentSessionId":"${problem === "lineage" ? "other" : "source"}","cwd":cwd,"workspaceRoots":[],"status":{"type":"${problem === "busy" ? "running" : "idle"}"}}}}
  print(json.dumps({"jsonrpc":"2.0","id":msg["id"],"result":result}),flush=True)
`,
      { mode: 0o700 },
    );
    const moved = await Effect.runPromise(Effect.scoped(relocate(request)));
    expect(moved).toBe(problem === "ok");
    const calls = readFileSync(log, "utf8").trim().split("\n");
    expect(calls.includes("session/relocate")).toBe(["wrong-result", "ok"].includes(problem));
    if (moved)
      expect(calls.slice(0, 4)).toEqual([
        "initialize",
        "initialized",
        "session/read",
        "session/relocate",
      ]);
  }
});

it("isolates concurrent Vibe model writes but keeps sign-in, setup and native session storage", async () => {
  const target = fixture(vibe);
  const host = join(target.root, "profile");
  const managedHome = join(target.root, "managed");
  mkdirSync(host);
  mkdirSync(managedHome);
  mkdirSync(join(host, "skills"));
  mkdirSync(join(host, "locks"));
  writeFileSync(join(host, "config.toml"), 'active_model = "personal"');
  writeFileSync(join(host, ".env"), "EXAMPLE=fixture");
  writeFileSync(
    target.binaryPath,
    readFileSync(target.binaryPath, "utf8").replace(
      versionOutputs["mistral-vibe"][0],
      "vibe-acp 3.2.0",
    ),
  );
  const launcher = port({
    confinement: {
      prepare: (input) =>
        Effect.succeed({
          command: input.binaryPath,
          args: [],
          cwd: input.root,
          environment: { ...input.environment, VIBE_HOME: host },
        }),
    },
  });
  const start = (purpose: "probe" | "session") =>
    launcher.start({
      profile: vibe,
      purpose,
      binaryPath: target.binaryPath,
      root: target.root,
      managedHome,
      mode: "code",
      executionPolicy: "approval-gated",
    });
  const homes = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        yield* start("probe");
        yield* start("session");
        const homes = records(target.root)
          .filter((record) => record.kind === "spawn")
          .map((record) => (record.environment as Record<string, string>).VIBE_HOME!);
        expect(new Set(homes).size).toBe(2);
        for (const home of homes) {
          expect(home).not.toBe(host);
          expect(existsSync(join(home, "locks"))).toBe(false);
          expect(readFileSync(join(home, "config.toml"), "utf8")).toBe('active_model = "personal"');
          writeFileSync(join(home, "config.toml"), 'active_model = "session"');
          expect(readFileSync(join(home, ".env"), "utf8")).toBe("EXAMPLE=fixture");
          expect(realpathSync(join(home, "skills"))).toBe(realpathSync(join(host, "skills")));
          expect(realpathSync(join(home, "logs"))).toBe(realpathSync(join(host, "logs")));
        }
        writeFileSync(join(homes[0]!, "logs", "native"), "saved");
        expect(readFileSync(join(homes[1]!, "logs", "native"), "utf8")).toBe("saved");
        return homes;
      }),
    ),
  );
  for (const home of homes) expect(existsSync(home)).toBe(false);
  expect(readFileSync(join(host, "config.toml"), "utf8")).toBe('active_model = "personal"');
  expect(readFileSync(join(host, "logs", "native"), "utf8")).toBe("saved");
});

describe.each(profiles)("ACP process boundary ($displayName)", (profile) => {
  it("outside Strict passes the host's environment, the person's own tool credentials and another model provider's key included, less Octant's variables and the host names the profile withholds, and lifts only channel guards once the person turns provider telemetry on", () => {
    const host = {
      PATH: "/usr/bin",
      HOME: "/Users/test",
      HTTPS_PROXY: "http://proxy.invalid",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      SOME_SERVICE_API_KEY: "service-key",
      ANTHROPIC_API_KEY: "another-provider-key",
      OCTANT_SECRET: "must-not-cross",
    };
    // Provider telemetry is off by default, so a launch whose person chose
    // nothing keeps every guard, channel guards included.
    expect(
      sanitizeAcpEnvironment(profile, host, {
        managedHome: "/private/tmp/octant-acp-home",
        strict: false,
      }),
    ).toMatchObject(profile.process.guards);
    const environment = sanitizeAcpEnvironment(profile, host, {
      managedHome: "/private/tmp/octant-acp-home",
      strict: false,
      ownChannels: { telemetry: true, selfUpdate: false },
    });
    const channels = new Set(profile.process.channelGuards ?? []);
    expect(environment).toMatchObject({
      PATH: "/usr/bin",
      HTTPS_PROXY: "http://proxy.invalid",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      SOME_SERVICE_API_KEY: "service-key",
      ANTHROPIC_API_KEY: "another-provider-key",
      ...Object.fromEntries(
        Object.entries(profile.process.guards).filter(([name]) => !channels.has(name)),
      ),
    });
    for (const name of channels) {
      expect(environment[name]).toBeUndefined();
    }
    if (!profile.process.passthroughVariables.includes("HOME")) {
      expect(environment.HOME).not.toBe("/Users/test");
    }
    expect(JSON.stringify(environment)).not.toContain("must-not-cross");
  });

  it("under Strict passes only the tool credentials the person let through to the agent, never a model provider's key, and keeps every guard whatever the person's switches say", () => {
    const host = {
      PATH: "/usr/bin",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      AWS_SECRET_ACCESS_KEY: "aws-secret",
      SOME_SERVICE_API_KEY: "service-key",
      OPENAI_API_KEY: "another-provider",
    };
    const launch = (credentialPassThrough: ReadonlyArray<string>, strict = true) =>
      sanitizeAcpEnvironment(profile, host, {
        managedHome: "/private/tmp/octant-acp-home",
        ...(strict ? {} : { strict: false }),
        ownChannels: { telemetry: true, selfUpdate: true, credentialPassThrough },
      });
    const environment = launch(["GH_TOKEN", "OPENAI_API_KEY"]);
    expect(environment.PATH).toBe("/usr/bin");
    expect(environment.GH_TOKEN).toBe("gh-token");
    for (const name of [
      "NPM_TOKEN",
      "AWS_SECRET_ACCESS_KEY",
      "SOME_SERVICE_API_KEY",
      "OPENAI_API_KEY",
    ]) {
      expect(environment[name], name).toBeUndefined();
    }
    expect(environment).toMatchObject(profile.process.guards);
    expect(launch([]).GH_TOKEN).toBeUndefined();
    // Outside Strict the list changes nothing: the host's environment crosses either way.
    expect(launch(["GH_TOKEN"], false)).toEqual(launch([], false));
    expect(launch([], false)).toMatchObject({ GH_TOKEN: "gh-token", NPM_TOKEN: "npm-token" });
  });

  it("keeps the person's own home outside Strict only for a launch that runs on it, and the managed home under Strict", () => {
    const managedHome = "/private/tmp/octant-acp-home";
    const host = {
      PATH: "/usr/bin",
      HOME: "/Users/test",
      XDG_CONFIG_HOME: "/Users/test/.config",
      XDG_DATA_HOME: "/Users/test/.local/share",
    };
    const managed = profile.process.environment({ managedHome, executionPolicy: "approval-gated" });
    const own = sanitizeAcpEnvironment(profile, host, {
      managedHome,
      strict: false,
      ownHome: true,
    });
    expect(own).toMatchObject(host);
    for (const [name, value] of Object.entries(managed)) {
      // Every other variable of the profile, the agent's own key and data
      // folder among them, still applies.
      if (name !== "HOME" && !name.startsWith("XDG_")) expect(own[name], name).toBe(value);
      else if (!(name in host)) expect(own[name], name).toBeUndefined();
    }
    // Without it, and under Strict whatever the launch asks, the profile's
    // managed home stays.
    for (const environment of [
      sanitizeAcpEnvironment(profile, host, { managedHome, strict: false }),
      sanitizeAcpEnvironment(profile, host, { managedHome, ownHome: true }),
    ]) {
      expect(environment).toMatchObject(managed);
      if (managed.HOME !== undefined) expect(environment.HOME).toBe(managedHome);
    }
  });

  it("outside Strict keeps its telemetry guards when the person turned provider telemetry off and drops its self-update guards when the person lets providers update themselves", () => {
    const environment = sanitizeAcpEnvironment(
      profile,
      { PATH: "/usr/bin" },
      {
        managedHome: "/private/tmp/octant-acp-home",
        strict: false,
        ownChannels: { telemetry: false, selfUpdate: true },
      },
    );
    for (const name of profile.process.channelGuards ?? []) {
      expect(environment[name]).toBe(profile.process.guards[name]);
    }
    for (const name of profile.process.selfUpdateGuards ?? []) {
      expect(environment[name]).toBeUndefined();
    }
  });

  it("under Strict keeps every telemetry and self-update guard whatever the person's switches say", () => {
    const environment = sanitizeAcpEnvironment(
      profile,
      { PATH: "/usr/bin" },
      {
        managedHome: "/private/tmp/octant-acp-home",
        strict: true,
        ownChannels: { telemetry: true, selfUpdate: true },
      },
    );
    for (const name of [
      ...(profile.process.channelGuards ?? []),
      ...(profile.process.selfUpdateGuards ?? []),
    ]) {
      expect(environment[name]).toBe(profile.process.guards[name]);
    }
  });

  it("forces feature denial and strips inherited credentials and executable authority", () => {
    const environment = sanitizeAcpEnvironment(
      profile,
      {
        PATH: "/usr/bin",
        HOME: "/Users/test",
        KIMI_CODE_HOME: "/Users/test/.kimi-code",
        KIMI_CODE_EXPERIMENTAL_FLAG: "danger",
        MISTRAL_API_KEY: "must-not-cross",
        MOONSHOT_API_KEY: "must-not-cross",
        ANTHROPIC_API_KEY: "must-not-cross",
        OCTANT_SECRET: "must-not-cross",
        NODE_OPTIONS: "--require private-hook",
        HTTPS_PROXY: "http://proxy.invalid",
      },
      { managedHome: "/private/tmp/octant-acp-home" },
    );
    expect(environment).toEqual({
      PATH: "/usr/bin",
      ...(profile.process.passthroughVariables.includes("HOME") ? { HOME: "/Users/test" } : {}),
      ...profile.process.environment({
        managedHome: "/private/tmp/octant-acp-home",
        executionPolicy: "approval-gated",
      }),
      ...profile.process.guards,
    });
    expect(JSON.stringify(environment)).not.toContain("must-not-cross");
    expect(environment).not.toHaveProperty("NODE_OPTIONS");
    expect(environment).not.toHaveProperty("HTTPS_PROXY");
    expect(environment).not.toHaveProperty("KIMI_CODE_EXPERIMENTAL_FLAG");
  });

  it("probes exact supported versions and rejects older or malformed output", async () => {
    const ready = fixture(profile);
    await expect(Effect.runPromise(probeAcp(profile, ready.binaryPath))).resolves.toEqual({
      binaryPath: ready.binaryPath,
      version: readyVersions[profile.kind],
    });
    const old = fixture(profile, "version-old");
    await expect(failureOf(probeAcp(profile, old.binaryPath))).resolves.toEqual({
      category: "incompatible",
      reason: "runtime-incompatible",
      message: `${profile.displayName} ${profile.process.minimumVersion.join(".")} or later is required.`,
      diagnostic: {
        stage: "version-check",
        kind: "version-mismatch",
        detectedVersion: expect.stringMatching(/^\d+\.\d+\.\d+$/),
        supportedVersion: profile.process.minimumVersion.join("."),
      },
    });
    const malformed = fixture(profile, "version-malformed");
    await expect(failureOf(probeAcp(profile, malformed.binaryPath))).resolves.toMatchObject({
      category: "protocol",
    });
  }, 15_000);

  it("refuses a release listed as known to break with Octant, naming it", async () => {
    const version = readyVersions[profile.kind];
    const broken = { ...profile, process: { ...profile.process, brokenVersions: [version] } };
    const ready = fixture(broken);
    await expect(failureOf(probeAcp(broken, ready.binaryPath))).resolves.toEqual({
      category: "incompatible",
      reason: "runtime-incompatible",
      message: `${profile.displayName} ${version} is known to break with Octant. Install another release.`,
      diagnostic: {
        stage: "version-check",
        kind: "version-mismatch",
        detectedVersion: version,
      },
    });
  }, 15_000);

  it.skipIf(profile.process.npmPackageName !== undefined)(
    "reads the version from stdout when the program warns on stderr before answering",
    async () => {
      // Given a throwaway home the program may explain what it could not set up.
      // Folded into one buffer, that line made a working install unrecognised.
      const root = mkdtempSync(join(tmpdir(), "octant-acp-noisy-"));
      directories.push(root);
      const binaryPath = join(root, "agent-noisy");
      const [ready] = versionOutputs[profile.kind];
      writeFileSync(
        binaryPath,
        `#!/bin/sh\nprintf '%s\\n' 'warning: no home directory' >&2\nsleep 0.1\nprintf '%s\\n' '${ready}'\n`,
      );
      chmodSync(binaryPath, 0o755);

      await expect(Effect.runPromise(probeAcp(profile, binaryPath))).resolves.toEqual({
        binaryPath,
        version: readyVersions[profile.kind],
      });
    },
    15_000,
  );

  it.skipIf(profile.process.npmPackageName !== undefined)(
    "falls back to stderr when the program prints its version there instead",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-acp-stderr-"));
      directories.push(root);
      const binaryPath = join(root, "agent-stderr");
      const [ready] = versionOutputs[profile.kind];
      writeFileSync(binaryPath, `#!/bin/sh\nprintf '%s\\n' '${ready}' >&2\n`);
      chmodSync(binaryPath, 0o755);

      await expect(Effect.runPromise(probeAcp(profile, binaryPath))).resolves.toEqual({
        binaryPath,
        version: readyVersions[profile.kind],
      });
    },
    15_000,
  );

  it("spawns the agent through confinement with a sanitized environment and negotiates ACP", async () => {
    const target = fixture(profile);
    const prepare = vi.fn(passthroughConfinement.prepare);
    const processPort = port({
      confinement: { prepare },
      inheritedEnvironment: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        KIMI_CODE_HOME: "/Users/test/.kimi-code",
        OCTANT_SECRET: "remove",
        NODE_OPTIONS: "--require private-hook",
        HTTPS_PROXY: "http://proxy.invalid",
      },
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* processPort.start({
            profile,
            binaryPath: target.binaryPath,
            root: target.root,
            managedHome: target.root,
            mode: "code",
            executionPolicy: "approval-gated",
          });
          expect(connection.version).toBe(readyVersions[profile.kind]);
          expect(connection.initialized.agentInfo?.name).toBe(profile.process.agentName);
          yield* Effect.promise(() =>
            expect.poll(() => spawnRecord(target.root) !== undefined).toBe(true),
          );
        }),
      ),
    );
    expect(prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        profile,
        binaryPath: target.binaryPath,
        root: target.root,
        managedHome: target.root,
        mode: "code",
        executionPolicy: "approval-gated",
      }),
    );
    const spawn = spawnRecord(target.root);
    expect(spawn).toMatchObject({ args: [], cwd: target.canonicalRoot });
    expect(spawn?.environment).toMatchObject(profile.process.guards);
    expect(spawn?.environment).toMatchObject(
      profile.process.environment({
        managedHome: target.root,
        executionPolicy: "approval-gated",
        version: profile.process.minimumVersion.join("."),
      }),
    );
    for (const key of Object.keys(spawn?.environment ?? {})) {
      expect(key.startsWith("OCTANT_")).toBe(false);
    }
    expect(spawn?.environment).not.toHaveProperty("NODE_OPTIONS");
    expect(spawn?.environment).not.toHaveProperty("HTTPS_PROXY");
    expect(spawn?.environment).not.toHaveProperty("HTTP_PROXY");
  });
});

describe("an ACP agent's own account key outside Strict", () => {
  const launch = (profile: AcpProviderProfile, apiKey?: string) =>
    sanitizeAcpEnvironment(
      profile,
      { PATH: "/usr/bin", MISTRAL_API_KEY: "host-key" },
      {
        managedHome: "/private/tmp/octant-acp-home",
        strict: false,
        ...(apiKey === undefined ? {} : { apiKey }),
      },
    );

  it("never takes the key of the agent's own account from the host, so the account chosen in Octant decides who a turn is billed to", () => {
    expect(launch(vibe)).not.toHaveProperty("MISTRAL_API_KEY");
    expect(launch(vibe, "account-key").MISTRAL_API_KEY).toBe("account-key");
  });

  it("hands the same host key to an agent whose account does not sign in with it", () => {
    expect(launch(gemini).MISTRAL_API_KEY).toBe("host-key");
  });
});

describe("ACP process lifecycle", () => {
  it("starts an agent outside Strict on the person's own home when the session carries their setup, and on the managed home when it does not or when its sessions follow the home", async () => {
    const setup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;
    const homeOf = async (profile: AcpProviderProfile, nativeSetup: typeof setup | undefined) => {
      const target = fixture(profile);
      const processPort = port({
        inheritedEnvironment: { PATH: process.env.PATH, HOME: "/Users/person" },
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* processPort.start({
              profile,
              binaryPath: target.binaryPath,
              root: target.root,
              managedHome: target.root,
              mode: "code",
              executionPolicy: "approval-gated",
              strict: false,
              ...(nativeSetup === undefined ? {} : { nativeSetup }),
            });
            yield* Effect.promise(() =>
              expect.poll(() => spawnRecord(target.root) !== undefined).toBe(true),
            );
          }),
        ),
      );
      return { home: spawnRecord(target.root)?.environment.HOME, managedHome: target.root };
    };
    expect((await homeOf(gemini, setup)).home).toBe("/Users/person");
    const off = await homeOf(gemini, undefined);
    expect(off.home).toBe(off.managedHome);
    // Goose keeps its sessions under its home, so it never leaves the managed one.
    const following = await homeOf(goose, setup);
    expect(following.home).toBe(following.managedHome);
  });

  it("reports a bounded classified diagnostic when the provider rejects startup arguments", async () => {
    const target = fixture(devin, "startup-argument-error");
    const result = await failureOf(
      Effect.scoped(
        port({ confinement: passthroughConfinement }).start({
          profile: devin,
          binaryPath: target.binaryPath,
          root: target.root,
          managedHome: target.root,
          mode: "code",
          executionPolicy: "approval-gated",
        }),
      ),
    );

    expect(result).toMatchObject({
      category: "unavailable",
      diagnostic: {
        stage: "initialization",
        kind: "exited",
        exitCode: 2,
        detectedVersion: readyVersions.devin,
        stderrContext: "Provider process rejected its configured arguments.",
      },
    });
    expect(JSON.stringify(result)).not.toContain("must-not-cross");
  });

  it("uses Devin's supported ACP launch flags", () => {
    const managedHome = "/private/tmp/octant-devin-home";
    expect(devin.process.args({ root: "/private/tmp/octant-root", managedHome })).toEqual([
      "--config",
      join(managedHome, ".config/devin/config.json"),
      "--respect-workspace-trust",
      "true",
      "--permission-mode",
      "auto",
      "acp",
    ]);
    const files = devin.process.managedFiles({
      managedHome,
      executionPolicy: "approval-gated",
    });
    expect(files).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: join(managedHome, ".config/devin/mcp_config.json") }),
      ]),
    );
    expect(files.map((file) => file.path)).not.toContain(
      join(managedHome, ".config/devin/octant-agent.json"),
    );
    expect(files.find((file) => file.path.endsWith("/config.json"))?.content).toContain(
      '"subagents_enabled": false',
    );
  });

  it("switches off every Project skill source Devin's own config can turn off", () => {
    const managedHome = "/private/tmp/octant-devin-home";
    const content = devin.process
      .managedFiles({ managedHome, executionPolicy: "approval-gated" })
      .find((file) => file.path === join(managedHome, ".config/devin/config.json"))?.content;
    const configuration = JSON.parse(content ?? "{}") as {
      readonly read_config_from?: Readonly<Record<string, boolean>>;
    };
    // `copilot` is the source behind <project>/.github/skills: Devin 3000.10.27
    // and 3000.11.3 list a package there until it is false.
    expect(configuration.read_config_from).toEqual({
      cursor: false,
      windsurf: false,
      claude: false,
      opencode: false,
      zed: false,
      copilot: false,
      agents_standard: false,
    });
  });

  it("keeps Devin from updating itself unless the launch lets providers update themselves", () => {
    const managedHome = "/private/tmp/octant-devin-home";
    const configuration = (selfUpdate: boolean) =>
      JSON.parse(
        devin.process
          .managedFiles({ managedHome, executionPolicy: "approval-gated", selfUpdate })
          .find((file) => file.path === join(managedHome, ".config/devin/config.json"))?.content ??
          "{}",
      ) as Readonly<Record<string, unknown>>;
    expect(configuration(false).auto_update).toBe(false);
    expect(configuration(true)).not.toHaveProperty("auto_update");
  });

  it("does not send the unsupported session close method to Devin", () => {
    expect(devin.closesSessions).toBe(false);
  });

  it("injects a Mistral Vibe API key only when selected", () => {
    const environment = sanitizeAcpEnvironment(
      vibe,
      { PATH: "/usr/bin", MISTRAL_API_KEY: "inherited-must-not-cross" },
      { managedHome: "/private/tmp/octant-acp-home", apiKey: "selected-key" },
    );
    expect(environment.MISTRAL_API_KEY).toBe("selected-key");
    expect(JSON.stringify({ ...environment, MISTRAL_API_KEY: "redacted" })).not.toContain(
      "selected-key",
    );
    expect(
      sanitizeAcpEnvironment(kilo, { PATH: "/usr/bin" }, { managedHome: "/x", apiKey: "k" }),
    ).not.toHaveProperty("MISTRAL_API_KEY");
  });

  it("preserves a fast version probe when receipt persistence loses the exit race", async () => {
    const target = fixture(kilo);
    await expect(
      Effect.runPromise(
        probeAcp(kilo, target.binaryPath, {
          onProcessStarted: async () => {
            throw new Error("receipt raced process exit");
          },
        }),
      ),
    ).resolves.toEqual({ binaryPath: target.binaryPath, version: "7.4.11" });
  });

  it("times out a version probe cleanly when it ended on its own and is not reaped yet", async () => {
    const target = fixture(kimi);
    const pidPath = join(target.root, "probe.pid");
    writeFileSync(target.binaryPath, `#!/bin/sh\necho $$ > '${pidPath}'\nexec /bin/sleep 30\n`);
    const timeoutMs = 3_000;
    const started = Date.now();
    const probing = failureOf(
      probeAcp(kimi, target.binaryPath, { timeoutMs, shutdownTimeoutMs: 50 }),
    );
    await vi.waitFor(() => expect(readFileSync(pidPath, "utf8").trim()).toMatch(/^\d+$/), {
      timeout: 2_500,
    });
    const pid = Number(readFileSync(pidPath, "utf8").trim());
    // The probe ends just before its timeout fires, before this process has
    // reaped it.
    await endJustBeforeTimeout({ pids: [pid], started, ready: Date.now(), timeoutMs });
    expect(await probing).toMatchObject({
      category: "unavailable",
      message: `${kimi.displayName} version probe timed out.`,
    });
  });

  it("refuses to spawn when the requested authority cannot be confined", async () => {
    const target = fixture(kimi);
    const confinement: AcpConfinementPort = {
      prepare: () =>
        Effect.fail({ category: "unavailable", message: "Confinement is unavailable." }),
    };
    const failure = await failureOf(
      Effect.scoped(
        port({ confinement }).start({
          profile: kimi,
          binaryPath: target.binaryPath,
          root: target.root,
          managedHome: join(target.canonicalRoot, "managed"),
          mode: "code",
          executionPolicy: "plan",
        }),
      ),
    );
    expect(failure.category).toBe("unavailable");
    expect(spawnRecord(target.root)).toBeUndefined();
  });

  it("cancels a receipt-held initialization and removes every owned child before returning", async () => {
    const target = fixture(kilo);
    let release: (() => void) | undefined;
    const ownershipReady = new Promise<void>((resolve) => {
      release = resolve;
    });
    let callbacks = 0;
    const controller = new AbortController();
    const pending = Effect.runPromise(
      Effect.scoped(
        port({ startupTimeoutMs: 5_000 }).start({
          profile: kilo,
          binaryPath: target.binaryPath,
          root: target.root,
          managedHome: target.root,
          mode: "code",
          executionPolicy: "plan",
          onProcessStarted: async () => {
            callbacks += 1;
            if (callbacks === 2) await ownershipReady;
            return { ready: Promise.resolve(), remove: async () => undefined };
          },
        }),
      ),
      { signal: controller.signal },
    );
    void pending.catch(() => undefined);
    try {
      await vi.waitFor(() => expect(spawnRecord(target.root)).toBeDefined(), { timeout: 5_000 });
      expect(records(target.root).some((record) => record.kind === "message")).toBe(false);
      controller.abort();
      await expect(pending).rejects.toThrow();
      const owned = records(target.root)
        .filter((record) => record.kind === "pid")
        .map((record) => Number(record.pid));
      expect(owned.length).toBeGreaterThan(0);
      expect(owned.map((pid) => isRunning(pid))).toEqual(owned.map(() => false));
      release?.();
      await Promise.resolve();
      await Promise.resolve();
      expect(records(target.root).some((record) => record.kind === "message")).toBe(false);
    } finally {
      controller.abort();
      release?.();
      await pending.catch(() => undefined);
    }
  });

  it("persists process ownership before ACP initialization", async () => {
    const target = fixture(kilo);
    let releaseOwnership!: () => void;
    const ownershipReady = new Promise<void>((resolve) => {
      releaseOwnership = resolve;
    });
    const receipt = { ready: Promise.resolve(), remove: async () => undefined };
    let processCount = 0;
    const connectionPromise = Effect.runPromise(
      Effect.scoped(
        // This test deliberately waits for the second ownership callback
        // before allowing initialization to continue. Keep enough startup
        // budget for the fixture process when the full server suite is busy;
        // production startup defaults stay unchanged.
        port({ startupTimeoutMs: 5_000 }).start({
          profile: kilo,
          binaryPath: target.binaryPath,
          root: target.root,
          managedHome: target.root,
          mode: "code",
          executionPolicy: "approval-gated",
          onProcessStarted: async () => {
            processCount += 1;
            if (processCount === 2) await ownershipReady;
            return receipt;
          },
        }),
      ),
    );

    // Observe failures immediately even while the test waits for the fixture
    // to start; always release the held receipt before deleting its directory.
    void connectionPromise.catch(() => undefined);
    try {
      await vi.waitFor(() => expect(spawnRecord(target.root)).toBeDefined(), { timeout: 5_000 });
      expect(records(target.root).some((record) => record.kind === "message")).toBe(false);
      releaseOwnership();
      await expect(connectionPromise).resolves.toMatchObject({
        initialized: { protocolVersion: 1 },
      });
    } finally {
      releaseOwnership();
      await connectionPromise.catch(() => undefined);
    }
  });

  it.each(["descendant", "stubborn-descendant"])(
    "terminates the owned %s process group without a global kill",
    async (mode) => {
      const target = fixture(kilo, mode);
      let pids: number[] = [];
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            yield* port().start({
              profile: kilo,
              binaryPath: target.binaryPath,
              root: target.root,
              managedHome: target.root,
              mode: "code",
              executionPolicy: "approval-gated",
            });
            yield* Effect.promise(() =>
              expect
                .poll(() => records(target.root).filter((record) => record.kind === "pid").length)
                .toBe(2),
            );
            pids = records(target.root)
              .filter((record) => record.kind === "pid")
              .map((record) => Number(record.pid));
          }),
        ),
      );
      await expect.poll(() => pids.every((pid) => !isRunning(pid)), { timeout: 3_000 }).toBe(true);
    },
  );
});

describe("ACP child-server profiles", () => {
  it("describes the beta OpenCode ACP launch and keeps structured questions unsupported", () => {
    expect(opencode.process.args({ root: "/tmp/project", managedHome: "/tmp/managed" })).toEqual([
      "acp",
    ]);
    expect(opencode.process.versionPattern.test("opencode2 v0.0.0-beta-18721")).toBe(true);
    // The 2.0.x CLI declares both executable names and prints the bare one.
    expect(opencode.process.versionPattern.test("opencode v2.0.1")).toBe(true);
    expect(opencode.userQuestions).toBe("unsupported");
    const environment = sanitizeAcpEnvironment(
      opencode,
      { PATH: "/usr/bin" },
      { managedHome: "/tmp/managed" },
    );
    const expectedConfig =
      [
        join(homedir(), ".config/opencode/opencode.jsonc"),
        join(homedir(), ".config/opencode/opencode.json"),
      ].find((path) => existsSync(path)) ?? join(homedir(), ".config/opencode/opencode.jsonc");
    expect(environment).toMatchObject({
      OPENCODE_CONFIG: expectedConfig,
      OPENCODE_CONFIG_DIR: "/tmp/managed/config",
      OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
      OPENCODE_DISABLE_PROJECT_CONFIG: "1",
      OPENCODE_PURE: "1",
    });
    // An approval-gated launch asks before reaching a folder outside the Project.
    expect(JSON.parse(environment.OPENCODE_CONFIG_CONTENT ?? "{}")).toMatchObject({
      permissions: expect.arrayContaining([
        { action: "external_directory", effect: "ask", resource: "*" },
        { action: "skill", effect: "deny", resource: "*" },
      ]),
    });
  });

  it("starts an ACP agent on Windows at Full access, below it, and in Chat outside Strict with no sandbox, and refuses Strict and a kept sandbox by name", async () => {
    const target = fixture(kilo);
    const kiloOwnSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;
    const confinement = makeAcpConfinementLive({
      platform: "win32",
      hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
    });
    const prepare = (level: {
      readonly mode?: ThreadRoute;
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
      readonly nativeSetup?: ProviderNativeSetup;
    }) =>
      Effect.runPromise(
        Effect.result(
          confinement.prepare({
            profile: kilo,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode: "code",
            environment: { PATH: "/usr/bin" },
            ...level,
          }),
        ),
      );
    for (const level of [
      { executionPolicy: "full-access" },
      // Kilo holds a Project's own setup back, which Windows can only do by
      // loading the person's setup instead (covered below).
      { executionPolicy: "approval-gated", strict: false, nativeSetup: kiloOwnSetup },
      { executionPolicy: "plan", strict: false, nativeSetup: kiloOwnSetup },
      { mode: "chat", executionPolicy: "approval-gated", strict: false },
    ] as const) {
      expect(await prepare(level)).toMatchObject({
        _tag: "Success",
        success: { command: target.binaryPath, cwd: target.canonicalRoot },
      });
    }
    for (const [level, message] of [
      [{ executionPolicy: "auto-accept-edits" }, WINDOWS_STRICT_REFUSAL],
      [{ executionPolicy: "full-access", strict: true }, windowsStrictRuntimeRefusal("acp-agent")],
      [{ executionPolicy: "full-access", fullAccessSandbox: true }, WINDOWS_KEPT_SANDBOX_REFUSAL],
      [
        { mode: "chat", executionPolicy: "approval-gated", strict: true },
        WINDOWS_STRICT_FOLDERLESS_REFUSAL,
      ],
      [{ mode: "chat", executionPolicy: "approval-gated" }, WINDOWS_STRICT_FOLDERLESS_REFUSAL],
    ] as const) {
      expect(await prepare(level)).toMatchObject({
        _tag: "Failure",
        failure: { category: "incompatible", message },
      });
    }
  });

  describe("on Windows, an agent that holds its own setup back", () => {
    const ownSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: true,
      hooks: true,
      projectCode: true,
    } as const;
    const prepareKimi = (level: {
      readonly mode?: ThreadRoute;
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly nativeSetup?: ProviderNativeSetup;
    }) => {
      const target = fixture(kimi);
      return Effect.runPromise(
        Effect.result(
          makeAcpConfinementLive({
            platform: "win32",
            hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
          }).prepare({
            profile: kimi,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode: "code",
            strict: false,
            environment: { PATH: "/usr/bin" },
            ...level,
          }),
        ),
      );
    };

    it("refuses a setup-off launch below Full access with a reason, since Windows has no sandbox to hold that setup back", async () => {
      for (const level of [
        { executionPolicy: "approval-gated" },
        { executionPolicy: "auto-accept-edits" },
        { executionPolicy: "plan" },
        { mode: "work", executionPolicy: "approval-gated" },
        { mode: "chat", executionPolicy: "approval-gated" },
      ] as const) {
        expect(await prepareKimi(level)).toMatchObject({
          _tag: "Failure",
          failure: {
            category: "incompatible",
            message: acpWindowsSetupOffRefusal(kimi, level.mode ?? "code"),
          },
        });
      }
      expect(acpWindowsSetupOffRefusal(kimi, "code")).toContain("Kimi Code");
    });

    it("offers Full access in the refusal only where the thread can switch to it, never in Chat", () => {
      expect(acpWindowsSetupOffRefusal(kimi, "code")).toContain("Full access");
      expect(acpWindowsSetupOffRefusal(kimi, "work")).toContain("Full access");
      expect(acpWindowsSetupOffRefusal(kimi, "chat")).not.toContain("Full access");
    });

    it("refuses the same launch before the agent's version is read", async () => {
      const target = fixture(kimi);
      const prepare = vi.fn(passthroughConfinement.prepare);
      const started = vi.fn(() => Promise.reject(new Error("The agent must not start.")));
      expect(
        await failureOf(
          Effect.scoped(
            makeAcpProcessLive({
              platform: "win32",
              confinement: { prepare },
            }).start({
              profile: kimi,
              binaryPath: target.binaryPath,
              root: target.canonicalRoot,
              managedHome: join(target.canonicalRoot, "managed-home"),
              mode: "code",
              executionPolicy: "approval-gated",
              strict: false,
              onProcessStarted: started,
            }),
          ),
        ),
      ).toEqual({ category: "incompatible", message: acpWindowsSetupOffRefusal(kimi, "code") });
      expect(prepare).not.toHaveBeenCalled();
      expect(started).not.toHaveBeenCalled();
    });

    it("starts the same launch at Full access, or with the person's own setup on", async () => {
      for (const level of [
        { executionPolicy: "full-access" },
        { executionPolicy: "approval-gated", nativeSetup: ownSetup },
        { mode: "chat", executionPolicy: "approval-gated", nativeSetup: ownSetup },
      ] as const) {
        expect(await prepareKimi(level)).toMatchObject({
          _tag: "Success",
          success: { command: expect.stringContaining("agent-fixture") },
        });
      }
    });

    it("starts a Chat launch of an agent that holds back only a Project's entries, since Chat has no Project folder", async () => {
      const target = fixture(kilo);
      expect(
        await Effect.runPromise(
          Effect.result(
            makeAcpConfinementLive({
              platform: "win32",
              hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
            }).prepare({
              profile: kilo,
              binaryPath: target.binaryPath,
              root: target.canonicalRoot,
              managedHome: join(target.canonicalRoot, "managed-home"),
              mode: "chat",
              executionPolicy: "approval-gated",
              strict: false,
              environment: { PATH: "/usr/bin" },
            }),
          ),
        ),
      ).toMatchObject({ _tag: "Success", success: { command: target.binaryPath } });
    });

    it("starts a setup-off launch below Full access of an agent that holds nothing back", async () => {
      const target = fixture(antigravity);
      expect(
        await Effect.runPromise(
          Effect.result(
            makeAcpConfinementLive({
              platform: "win32",
              hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
            }).prepare({
              profile: antigravity,
              binaryPath: target.binaryPath,
              root: target.canonicalRoot,
              managedHome: join(target.canonicalRoot, "managed-home"),
              mode: "code",
              executionPolicy: "approval-gated",
              strict: false,
              environment: { PATH: "/usr/bin" },
            }),
          ),
        ),
      ).toMatchObject({ _tag: "Success", success: { command: target.binaryPath } });
    });
  });

  it("reads an ACP agent's readiness on Windows only for a host whose new threads run with no Octant sandbox", async () => {
    const target = fixture(kilo);
    const start = (catalogUnconfined: boolean) =>
      failureOf(
        Effect.scoped(
          makeAcpProcessLive({
            platform: "win32",
            confinement: passthroughConfinement,
            windowsCatalogUnconfined: () => catalogUnconfined,
          }).start({
            profile: kilo,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode: "chat",
            executionPolicy: "plan",
            purpose: "probe",
          }),
        ),
      );
    expect(await start(false)).toMatchObject({
      category: "incompatible",
      message: WINDOWS_SANDBOX_MISSING_REASON,
    });
  });

  it("refuses chat and plan before spawning a nested OpenCode server", async () => {
    const target = fixture(opencode);
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
    });
    for (const [mode, executionPolicy] of [
      ["chat", "approval-gated"],
      ["code", "plan"],
    ] as const) {
      const result = await failureOf(
        confinement.prepare({
          profile: opencode,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode,
          executionPolicy,
          environment: { PATH: "/usr/bin" },
        }),
      );
      expect(result).toEqual({
        category: "incompatible",
        message:
          "OpenCode 2 needs to start a child server. Use a thread with folder access outside Plan.",
      });
    }
  });

  it("grants a Project's extra folder the root's writes in Work and only its reads in Plan", async () => {
    const target = fixture(opencode);
    const extra = `${target.canonicalRoot}-notes`;
    mkdirSync(extra, { recursive: true });
    const notes = realpathSync(extra);
    const profileFor = async (executionPolicy: "approval-gated" | "plan") =>
      (
        await Effect.runPromise(
          makeAcpConfinementLive({
            platform: "darwin",
            sandboxPath: target.sandboxPath,
            temporaryDirectory: join(target.canonicalRoot, "tmp"),
            hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
          }).prepare({
            profile: gemini,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            extraFolders: [notes],
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode: "work",
            executionPolicy,
            environment: { PATH: "/usr/bin" },
          }),
        )
      ).args[1];
    const working = await profileFor("approval-gated");
    expect(working).toContain(`(allow file-read* (subpath "${notes}"))`);
    expect(working).toContain(`(allow file-write* (subpath "${notes}"))`);
    const planning = await profileFor("plan");
    expect(planning).toContain(`(allow file-read* (subpath "${notes}"))`);
    expect(planning).toContain(`(deny file-write* (subpath "${notes}"))`);
    expect(planning).not.toContain(`(allow file-write* (subpath "${notes}"))`);
  });

  it.each(["approval-gated", "auto-accept-edits", "full-access"] as const)(
    "launches a Work session at %s under the Seatbelt profile a Code session at that level gets",
    async (executionPolicy) => {
      const target = fixture(opencode);
      const confinement = makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      });
      const launchFor = (mode: "work" | "code") =>
        Effect.runPromise(
          confinement.prepare({
            profile: opencode,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode,
            executionPolicy,
            environment: { PATH: "/usr/bin" },
          }),
        );
      const work = await launchFor("work");
      expect(work.args).toEqual((await launchFor("code")).args);
      // Work shares Code's shell at the thread's level: below Full access the
      // jail lets the agent exec and fork its commands inside the root.
      if (executionPolicy !== "full-access") {
        expect(work.args[1]).toContain("(allow process-fork)");
        expect(work.args[1]).toContain("(allow process-exec)");
      }
    },
  );

  it("reopens an agent's managed home under Octant's provider data when the connection check binds it as the root", async () => {
    // Every launch is denied Octant's provider data but for its own account
    // home. The check binds the managed home as the root, a bound root never
    // counted as one, and Mistral Vibe died reading its own working folder.
    const target = fixture(opencode);
    // The agent sits two folders down, so the runtime folder it reads stays
    // clear of the data folder; a read root around the data folder would
    // count as the agent's own account and lift the denial altogether.
    const binaryPath = join(target.canonicalRoot, "agent", "bin", "agent-fixture");
    mkdirSync(dirname(binaryPath), { recursive: true });
    copyFileSync(target.binaryPath, binaryPath);
    chmodSync(binaryPath, 0o755);
    const data = join(target.canonicalRoot, "data");
    const managedHome = join(data, "providers", "mistral-vibe", "instance-1");
    mkdirSync(managedHome, { recursive: true });
    configureSecretGuardLocations({ dataDirectory: data });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile: opencode,
        binaryPath,
        root: managedHome,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: { PATH: "/usr/bin" },
      }),
    );
    const profile = launch.args[1] ?? "";
    const denial = profile.indexOf(
      `(deny file-read* file-write* (subpath "${join(data, "providers")}"))`,
    );

    expect(denial).toBeGreaterThan(-1);
    expect(profile.lastIndexOf(`(allow file-read* (subpath "${managedHome}"))`)).toBeGreaterThan(
      denial,
    );
  });

  it("lets a script read its interpreter's own install tree, where the interpreter's link leads", async () => {
    // A uv tool: its entry point runs the virtualenv's `python3`, a link into
    // uv's managed Python outside the tool, whose standard library it reads.
    const target = fixture(opencode);
    const python = join(target.canonicalRoot, "uv-python", "cpython-3.12", "bin");
    const venvBin = join(target.canonicalRoot, "uv-tools", "vibe", "bin");
    mkdirSync(python, { recursive: true });
    mkdirSync(venvBin, { recursive: true });
    writeFileSync(join(python, "python3.12"), "#!/bin/sh\n", { mode: 0o755 });
    symlinkSync(join(python, "python3.12"), join(venvBin, "python3"));
    const binaryPath = join(venvBin, "vibe-acp");
    writeFileSync(binaryPath, `#!${join(venvBin, "python3")}\n`, { mode: 0o755 });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile: opencode,
        binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: { PATH: "/usr/bin" },
      }),
    );

    expect(launch.args[1]).toContain(
      `(allow file-read* (subpath "${join(target.canonicalRoot, "uv-python", "cpython-3.12")}"))`,
    );
  });

  it("reads the existing user configuration without granting it write access", async () => {
    const target = fixture(opencode);
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile: opencode,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: { PATH: "/usr/bin" },
      }),
    );
    const hostConfigs = [
      join(homedir(), ".config/opencode/opencode.jsonc"),
      join(homedir(), ".config/opencode/opencode.json"),
    ].filter((path) => existsSync(path));
    for (const hostConfig of hostConfigs) {
      const canonical = realpathSync(hostConfig);
      expect(launch.args[1]).toContain(`(allow file-read* (subpath "${canonical}"))`);
      expect(launch.args[1]).not.toContain(`(allow file-write* (subpath "${canonical}"))`);
    }
  });
});

describe.each(denyDefaultProfiles)("ACP deny-default confinement ($displayName)", (profile) => {
  function confinement(target: ReturnType<typeof fixture>, temporary = true) {
    return makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      ...(temporary ? { temporaryDirectory: join(target.canonicalRoot, "tmp") } : {}),
      hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
    });
  }

  it("uses Seatbelt for bounded modes and bypasses it only for explicit Full access", async () => {
    const target = fixture(profile);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthentication = profile.process.hostAuthentication;
    if (hostAuthentication?.kind === "credential-file") {
      writeFileSync(join(target.canonicalRoot, "host-auth"), "fixture-only\n", { mode: 0o600 });
    }
    const bounded = await Effect.runPromise(
      confinement(target).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: { PATH: "/usr/bin" },
      }),
    );
    const args = profile.process.args({ root: target.canonicalRoot, managedHome });
    expect(bounded.command).toBe(target.sandboxPath);
    expect(bounded.args.slice(-(args.length + 1))).toEqual([target.binaryPath, ...args]);
    const seatbelt = bounded.args[1]!;
    expect(seatbelt).toContain(`(allow file-write* (subpath "${target.canonicalRoot}"))`);
    expect(seatbelt).toContain(`(allow file-write* (subpath "${managedHome}"))`);
    expect(seatbelt).toContain(`(deny file-read* (subpath "${realpathSync(homedir())}"))`);
    if (hostAuthentication?.kind === "directory") {
      const hostAuth = join(target.canonicalRoot, "host-auth");
      expect(seatbelt).toContain(`(allow file-read* (subpath "${hostAuth}"))`);
      expect(seatbelt).toContain(`(allow file-write* (subpath "${hostAuth}"))`);
    }
    if (hostAuthentication?.kind === "credential-file") {
      const hostAuth = join(target.canonicalRoot, "host-auth");
      expect(seatbelt).toContain(`(allow file-read* (subpath "${hostAuth}"))`);
      expect(seatbelt).not.toContain(`(allow file-write* (subpath "${hostAuth}"))`);
      expect(realpathSync(join(managedHome, hostAuthentication.managedRelativePath))).toBe(
        hostAuth,
      );
    }
    for (const file of profile.process.managedFiles({
      managedHome,
      executionPolicy: "approval-gated",
    })) {
      expect(readFileSync(file.path, "utf8")).toBe(file.content);
    }

    const fullAccess = await Effect.runPromise(
      confinement(target).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "full-access",
        environment: { PATH: "/usr/bin" },
      }),
    );
    // Full access is no sandbox: the credential-file and extension denials
    // that apply below Full access do not wrap the launch.
    expect(fullAccess).toMatchObject({ command: target.binaryPath, args });
    for (const file of profile.process.managedFiles({
      managedHome,
      executionPolicy: "full-access",
    })) {
      expect(readFileSync(file.path, "utf8")).toBe(file.content);
    }
  });

  it("requires an existing Project root without creating or chmodding it", async () => {
    const target = fixture(profile);
    const missingRoot = join(target.canonicalRoot, "missing-project");
    const result = await failureOf(
      confinement(target, false).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: missingRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy: "full-access",
        environment: {},
      }),
    );
    expect(result).toMatchObject({ category: "invalid-configuration" });
    expect(existsSync(missingRoot)).toBe(false);
  });

  it("creates the managed home before using it as the root for auth and probe sessions", async () => {
    const target = fixture(profile);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const launch = await Effect.runPromise(
      confinement(target, false).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: managedHome,
        managedHome,
        mode: "chat",
        executionPolicy: "full-access",
        environment: {},
      }),
    );
    expect(launch.cwd).toBe(managedHome);
    expect(existsSync(managedHome)).toBe(true);
  });

  it("keeps Plan read-only on macOS and uses Bubblewrap on Linux", async () => {
    const target = fixture(profile);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const plan = await Effect.runPromise(
      confinement(target).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "plan",
        environment: {},
      }),
    );
    expect(plan.args[1]).not.toContain(`(allow file-write* (subpath "${target.canonicalRoot}"))`);
    expect(plan.args[1]).not.toContain("(allow process-exec)");
    // A keychain sign-in read forks `/usr/bin/security`; no other profile
    // without a detected 2.0+ bundled daemon forks in Plan, and none opens
    // general `process-exec`.
    if (profile.process.readsLoginKeychain === true) {
      expect(plan.args[1]).toContain("(allow process-fork)");
    } else {
      expect(plan.args[1]).not.toContain("(allow process-fork)");
    }
    expect(plan.args[1]).toContain(`(allow file-read* (subpath "${target.canonicalRoot}"))`);

    const chat = await Effect.runPromise(
      confinement(target).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-chat"),
        mode: "chat",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(chat.args[1]).not.toContain(`(allow file-write* (subpath "${target.canonicalRoot}"))`);

    const hostAuth = join(target.canonicalRoot, "host-auth");
    if (profile.process.hostAuthentication?.kind === "directory") {
      mkdirSync(hostAuth, { recursive: true });
    } else if (profile.process.hostAuthentication?.kind === "credential-file") {
      writeFileSync(hostAuth, "", { mode: 0o600 });
    }
    const linux = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "linux",
        sandboxPath: target.bwrapPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        ...(profile.process.hostAuthentication === undefined
          ? {}
          : { hostAuthenticationPath: hostAuth }),
      }).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(linux.command).toBe(target.bwrapPath);
    expect(linux.args).toContain("--unshare-all");
    expect(linux.args).toContain("--");
    expect(linux.args).toContain(target.binaryPath);
  });
});

describe("Kilo provider-owned data directory", () => {
  it("fails closed as unauthenticated when the host data directory is missing", async () => {
    const target = fixture(kilo);
    const failure = await failureOf(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
      }).prepare({
        profile: {
          ...kilo,
          process: {
            ...kilo.process,
            hostAuthentication: {
              kind: "directory",
              defaultPath: join(target.canonicalRoot, "absent-provider-data"),
              loginHint: "Run kilo auth login, then retry.",
            },
          },
        },
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(failure).toEqual({
      category: "unauthenticated",
      message:
        "Kilo provider-owned authentication is unavailable. Run kilo auth login, then retry.",
    });
  });
});

describe("Google Antigravity's data directory on a sign-in Octant passes", () => {
  it("creates the missing data directory for a Gemini API key or Agent Platform launch instead of asking for a personal sign-in", async () => {
    for (const signIn of [{ octantSignIn: true }, {}] as const) {
      const target = fixture(antigravity);
      const dataDirectory = join(target.canonicalRoot, "absent-gemini-home");
      const prepared = await Effect.runPromise(
        Effect.result(
          makeAcpConfinementLive({
            platform: "darwin",
            sandboxPath: target.sandboxPath,
            temporaryDirectory: join(target.canonicalRoot, "tmp"),
          }).prepare({
            profile: {
              ...antigravity,
              process: {
                ...antigravity.process,
                hostAuthentication: {
                  ...directoryHostAuthentication(antigravity),
                  defaultPath: dataDirectory,
                },
              },
            },
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome: join(target.canonicalRoot, "managed-home"),
            mode: "code",
            executionPolicy: "approval-gated",
            environment: {},
            ...signIn,
          }),
        ),
      );
      if ("octantSignIn" in signIn) {
        expect(Result.isSuccess(prepared)).toBe(true);
        expect(existsSync(dataDirectory)).toBe(true);
        expect(statSync(dataDirectory).mode & 0o777).toBe(0o700);
      } else {
        // The personal sign-in still needs the CLI's own login first.
        expect(prepared).toEqual(
          Result.fail({
            category: "unauthenticated",
            message: `Google Antigravity provider-owned authentication is unavailable. ${directoryHostAuthentication(antigravity).loginHint}`,
          }),
        );
        expect(existsSync(dataDirectory)).toBe(false);
      }
    }
  });
});

const directoryHostProfiles = Object.values(acpProviderProfiles).filter(
  (profile) => profile.process.hostAuthentication?.kind === "directory",
);
const apiKeyVariables: Partial<Record<AcpProviderProfile["kind"], string>> = {
  grok: "XAI_API_KEY",
  glm: "Z_AI_API_KEY",
  gemini: "GEMINI_API_KEY",
  cline: "CLINE_API_KEY",
  qwen: "OPENAI_API_KEY",
  "mistral-vibe": "MISTRAL_API_KEY",
  antigravity: "GEMINI_API_KEY",
};

function directoryHostAuthentication(profile: AcpProviderProfile) {
  const auth = profile.process.hostAuthentication;
  expect(auth?.kind).toBe("directory");
  if (auth?.kind !== "directory") {
    throw new Error("Expected a directory host profile.");
  }
  return auth;
}

function nativeHostProfilePath(hostHome: string, profile: AcpProviderProfile): string {
  return join(hostHome, relative(homedir(), directoryHostAuthentication(profile).defaultPath));
}

function seatbeltProfile(launch: { readonly args: ReadonlyArray<string> }): string {
  const profile = launch.args[1];
  expect(typeof profile).toBe("string");
  return typeof profile === "string" ? profile : "";
}

function seatbeltLines(launch: { readonly args: ReadonlyArray<string> }): ReadonlyArray<string> {
  return seatbeltProfile(launch).split("\n");
}

describe.each(directoryHostProfiles)("ACP host-profile contract ($displayName)", (profile) => {
  async function prepareHostLaunch(input: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly apiKey?: string;
    readonly hostPresent?: boolean;
  }) {
    const target = fixture(profile);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const requestedHostPath = nativeHostProfilePath(hostHome, profile);
    if (input.hostPresent !== false) mkdirSync(requestedHostPath, { recursive: true });
    const hostAuthenticationPath =
      input.hostPresent === false ? requestedHostPath : realpathSync(requestedHostPath);
    const environment = sanitizeAcpEnvironment(
      profile,
      { PATH: "/usr/bin", HOME: "/Users/octant-test" },
      {
        managedHome,
        executionPolicy: input.executionPolicy,
        ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
      },
    );
    const result = await Effect.runPromise(
      Effect.result(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          ...(input.hostPresent === false
            ? {}
            : { hostAuthenticationPath: hostAuthenticationPath }),
        }).prepare({
          profile:
            input.hostPresent === false
              ? {
                  ...profile,
                  process: {
                    ...profile.process,
                    hostAuthentication: {
                      kind: "directory",
                      defaultPath: hostAuthenticationPath,
                      loginHint: directoryHostAuthentication(profile).loginHint,
                      ...(directoryHostAuthentication(profile).environment === undefined
                        ? {}
                        : {
                            environment: directoryHostAuthentication(profile).environment,
                          }),
                    },
                  },
                }
              : profile,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: input.executionPolicy,
          environment,
        }),
      ),
    );
    return { target, managedHome, hostHome, hostAuthenticationPath, environment, result };
  }

  it("points the child at the native profile without granting the real home", async () => {
    const prepared = await prepareHostLaunch({ executionPolicy: "approval-gated" });
    expect(Result.isSuccess(prepared.result)).toBe(true);
    if (Result.isFailure(prepared.result))
      throw new Error("Expected a confined host-profile launch.");
    const launch = prepared.result.success;
    const hostEnv =
      directoryHostAuthentication(profile).environment?.(prepared.hostAuthenticationPath) ?? {};
    expect(launch.environment).toMatchObject(hostEnv);
    expect(launch.environment.HOME).not.toBe(prepared.hostHome);
    expect(launch.environment.HOME).not.toBe(homedir());
    expect(launch.command).toBe(prepared.target.sandboxPath);
    const lines = seatbeltLines(launch);
    expect(lines).toContain(`(allow file-read* (subpath "${prepared.hostAuthenticationPath}"))`);
    expect(lines).toContain(`(allow file-write* (subpath "${prepared.hostAuthenticationPath}"))`);
    expect(lines).toContain(`(allow file-write* (subpath "${prepared.managedHome}"))`);
    expect(lines).not.toContain(`(allow file-write* (subpath "${prepared.hostHome}"))`);
    expect(lines).not.toContain(`(allow file-write* (subpath "${homedir()}"))`);
    const configParent = dirname(prepared.hostAuthenticationPath);
    if (configParent !== prepared.hostAuthenticationPath) {
      expect(lines).not.toContain(`(allow file-write* (subpath "${configParent}"))`);
    }
  });

  it("refuses to launch when the native profile directory is missing", async () => {
    const prepared = await prepareHostLaunch({
      executionPolicy: "approval-gated",
      hostPresent: false,
    });
    expect(prepared.result).toEqual(
      Result.fail({
        category: "unauthenticated",
        message: `${profile.displayName} provider-owned authentication is unavailable. ${directoryHostAuthentication(profile).loginHint}`,
      }),
    );
  });

  it("keeps the native profile environment for explicit Full access", async () => {
    const prepared = await prepareHostLaunch({ executionPolicy: "full-access" });
    expect(Result.isSuccess(prepared.result)).toBe(true);
    if (Result.isFailure(prepared.result))
      throw new Error("Expected a Full access host-profile launch.");
    const launch = prepared.result.success;
    const hostEnv =
      directoryHostAuthentication(profile).environment?.(prepared.hostAuthenticationPath) ?? {};
    expect(launch.command).toBe(prepared.target.binaryPath);
    expect(launch.environment).toMatchObject(hostEnv);
    expect(launch.environment.HOME).not.toBe(prepared.hostHome);
    expect(launch.environment.HOME).not.toBe(homedir());
  });

  it("injects an API key only when that mode is selected", async () => {
    const variable = apiKeyVariables[profile.kind];
    const withoutKey = await prepareHostLaunch({ executionPolicy: "approval-gated" });
    expect(Result.isSuccess(withoutKey.result)).toBe(true);
    if (Result.isFailure(withoutKey.result)) throw new Error("Expected a host-profile launch.");
    if (variable === undefined) {
      expect(JSON.stringify(withoutKey.result.success.environment)).not.toContain("selected-key");
      return;
    }
    expect(withoutKey.result.success.environment[variable]).toBeUndefined();
    const withKey = await prepareHostLaunch({
      executionPolicy: "approval-gated",
      apiKey: "selected-key",
    });
    expect(Result.isSuccess(withKey.result)).toBe(true);
    if (Result.isFailure(withKey.result))
      throw new Error("Expected an API-key host-profile launch.");
    expect(withKey.result.success.environment[variable]).toBe("selected-key");
    const redacted = { ...withKey.result.success.environment, [variable]: "redacted" };
    expect(JSON.stringify(redacted)).not.toContain("selected-key");
  });
});

describe("Grok Build consumed configuration", () => {
  it("applies documented process overlays against GROK_HOME instead of an unread managed config", async () => {
    const target = fixture(grok);
    const managedHome = join(target.canonicalRoot, "managed-grok");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const hostAuthenticationPath = join(hostHome, ".grok");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    const canonicalHostPath = realpathSync(hostAuthenticationPath);
    const environment = sanitizeAcpEnvironment(
      grok,
      { PATH: "/usr/bin", HOME: "/Users/octant-test" },
      { managedHome, executionPolicy: "approval-gated" },
    );
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: canonicalHostPath,
      }).prepare({
        profile: grok,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment,
      }),
    );

    expect(launch.environment.GROK_HOME).toBe(canonicalHostPath);
    expect(launch.environment.GROK_HOME).not.toBe(managedHome);
    expect(launch.environment.GROK_DISABLE_AUTOUPDATER).toBe("1");
    expect(launch.environment.GROK_DISABLE_EXPERIMENTS).toBe("1");
    expect(launch.environment.GROK_MODEL_LIST_REFRESH).toBe("0");
    expect(JSON.parse(launch.environment.GROK_CONFIG ?? "{}")).toEqual({
      features: {
        telemetry: false,
        feedback: false,
        codebase_indexing: false,
      },
    });
    expect(existsSync(join(managedHome, "config.toml"))).toBe(false);
  });

  it("leaves Grok's telemetry and feedback to the person's own Grok settings once the person turns provider telemetry on, and forces both off otherwise", () => {
    const launch = (input: Parameters<typeof sanitizeAcpEnvironment>[2]) =>
      sanitizeAcpEnvironment(grok, { PATH: "/usr/bin" }, input);
    const telemetryVariables = [
      "GROK_TELEMETRY_ENABLED",
      "GROK_TELEMETRY_TRACE_UPLOAD",
      "GROK_TELEMETRY_MIXPANEL_ENABLED",
      "GROK_FEEDBACK_ENABLED",
    ];
    const closed = { telemetry: false, feedback: false };
    const kept = { codebase_indexing: false };
    const on = { telemetry: true, selfUpdate: false };

    const open = launch({ managedHome: "/x", strict: false, ownChannels: on });
    // The overlay outranks the person's config.toml, so neither it nor a
    // variable may name telemetry or feedback here.
    expect(JSON.parse(open.GROK_CONFIG ?? "{}")).toEqual({ features: kept });
    for (const name of telemetryVariables) expect(open, name).not.toHaveProperty(name);

    for (const environment of [
      launch({ managedHome: "/x", strict: false }),
      launch({
        managedHome: "/x",
        strict: false,
        ownChannels: { telemetry: false, selfUpdate: true },
      }),
      launch({ managedHome: "/x", ownChannels: on }),
      launch({ managedHome: "/x", strict: true, ownChannels: on }),
    ]) {
      expect(JSON.parse(environment.GROK_CONFIG ?? "{}")).toEqual({
        features: { ...closed, ...kept },
      });
      for (const name of telemetryVariables) expect(environment[name], name).toBe("0");
    }
  });

  it.each(["approval-gated"] as const)(
    "hides the person's folder-trust list so no Project is trusted (%s)",
    async (executionPolicy) => {
      const target = fixture(grok);
      const managedHome = join(target.canonicalRoot, "managed-grok");
      const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
      directories.push(hostHome);
      const hostAuthenticationPath = join(hostHome, ".grok");
      mkdirSync(hostAuthenticationPath, { recursive: true });
      writeFileSync(join(hostAuthenticationPath, "trusted_folders.toml"), "");
      writeFileSync(join(hostAuthenticationPath, "config.toml"), "");
      const canonicalHostPath = realpathSync(hostAuthenticationPath);
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: canonicalHostPath,
        }).prepare({
          profile: grok,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy,
          environment: sanitizeAcpEnvironment(
            grok,
            { PATH: "/usr/bin", HOME: "/Users/octant-test" },
            { managedHome, executionPolicy },
          ),
        }),
      );

      expect(launch.command).toBe(target.sandboxPath);
      const profileText = seatbeltProfile(launch);
      const trustList = join(canonicalHostPath, "trusted_folders.toml");
      const denyRead = profileText.lastIndexOf(`(deny file-read* (subpath "${trustList}"))`);
      expect(denyRead).toBeGreaterThan(-1);
      expect(profileText).toContain(`(deny file-write* (subpath "${trustList}"))`);
      if (executionPolicy === "approval-gated") {
        expect(denyRead).toBeGreaterThan(
          profileText.lastIndexOf(`(allow file-read* (subpath "${canonicalHostPath}"))`),
        );
      }
      expect(profileText).not.toContain(
        `(deny file-read* (subpath "${join(canonicalHostPath, "config.toml")}"))`,
      );
    },
  );
});

describe("Grok Build folder trust and leader", () => {
  it("keeps folder trust on even when the person switched it off", () => {
    const managedHome = "/tmp/managed-grok";
    const environment = sanitizeAcpEnvironment(
      grok,
      { PATH: "/usr/bin", GROK_FOLDER_TRUST: "0" },
      { managedHome, executionPolicy: "full-access" },
    );
    expect(environment.GROK_FOLDER_TRUST).toBe("1");
  });

  it("starts its own agent rather than joining a shared leader process", () => {
    expect(grok.process.args({ root: "/tmp/project", managedHome: "/tmp/managed" })).toEqual([
      "agent",
      "--no-leader",
      "stdio",
    ]);
  });
});

describe("Kimi Code host-profile extension surfaces", () => {
  it("denies reused MCP, skills, plugins, and hooks after granting the native profile", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const hostAuthenticationPath = join(hostHome, ".kimi-code");
    mkdirSync(join(hostAuthenticationPath, "skills"), { recursive: true });
    mkdirSync(join(hostAuthenticationPath, "plugins"), { recursive: true });
    mkdirSync(join(hostAuthenticationPath, "hooks"), { recursive: true });
    mkdirSync(join(hostAuthenticationPath, "credentials"), { recursive: true });
    writeFileSync(join(hostAuthenticationPath, "mcp.json"), "{}\n");
    writeFileSync(join(hostAuthenticationPath, "AGENTS.md"), "hostile\n");
    writeFileSync(join(hostAuthenticationPath, "config.toml"), "telemetry = false\n");
    const canonicalHostPath = realpathSync(hostAuthenticationPath);
    mkdirSync(join(target.canonicalRoot, ".kimi-code"));
    mkdirSync(join(target.canonicalRoot, ".agents"));
    const environment = sanitizeAcpEnvironment(
      kimi,
      { PATH: "/usr/bin", HOME: "/Users/octant-test" },
      { managedHome, executionPolicy: "approval-gated" },
    );
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: canonicalHostPath,
      }).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment,
      }),
    );

    expect(launch.environment.KIMI_CODE_HOME).toBe(canonicalHostPath);
    const profileText = seatbeltProfile(launch);
    const allowHost = profileText.lastIndexOf(
      `(allow file-read* (subpath "${canonicalHostPath}"))`,
    );
    expect(allowHost).toBeGreaterThan(-1);
    for (const entry of ["mcp.json", "skills", "plugins", "hooks", "AGENTS.md"]) {
      const denied = join(canonicalHostPath, entry);
      const denyRead = profileText.lastIndexOf(`(deny file-read* (subpath "${denied}"))`);
      const denyWrite = profileText.lastIndexOf(`(deny file-write* (subpath "${denied}"))`);
      expect(denyRead).toBeGreaterThan(allowHost);
      expect(denyWrite).toBeGreaterThan(allowHost);
    }
    expect(profileText).not.toContain(
      `(deny file-read* (subpath "${join(canonicalHostPath, "config.toml")}"))`,
    );
    expect(profileText).not.toContain(
      `(deny file-read* (subpath "${join(canonicalHostPath, "credentials")}"))`,
    );
    expect(profileText).toContain(
      `(deny file-read* (subpath "${join(target.canonicalRoot, ".kimi-code")}"))`,
    );
    expect(profileText).toContain(
      `(deny file-read* (subpath "${join(target.canonicalRoot, ".agents")}"))`,
    );
    // Kimi loads Project skills from .agents/skills and .kimi-code/skills,
    // never .claude/skills, so that folder stays readable like any file.
    expect(profileText).not.toContain(
      `(deny file-read* (subpath "${join(target.canonicalRoot, ".claude/skills")}"))`,
    );
  });

  it("holds back none of the home or Project setup outside Strict, in Plan too, and keeps it held under Strict or with the setup turned off", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const hostAuthenticationPath = join(hostHome, ".kimi-code");
    mkdirSync(join(hostAuthenticationPath, "hooks"), { recursive: true });
    writeFileSync(join(hostAuthenticationPath, "mcp.json"), "{}\n");
    const canonicalHostPath = realpathSync(hostAuthenticationPath);
    mkdirSync(join(target.canonicalRoot, ".kimi-code"));
    // What a Plan session carries: the person's skills, no hooks, servers or Project code.
    const planSetup = {
      subagents: true,
      webTools: true,
      skills: true,
      toolServers: false,
      hooks: false,
      projectCode: false,
    } as const;
    const deniedIn = async (input: {
      readonly strict?: false;
      readonly nativeSetup?: ProviderNativeSetup;
    }) => {
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: canonicalHostPath,
        }).prepare({
          profile: kimi,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "plan",
          environment: { PATH: "/usr/bin" },
          ...input,
        }),
      );
      const profileText = seatbeltProfile(launch);
      return [
        join(canonicalHostPath, "hooks"),
        join(canonicalHostPath, "mcp.json"),
        join(target.canonicalRoot, ".kimi-code"),
      ].filter((path) => profileText.includes(`(deny file-read* (subpath "${path}"))`));
    };
    expect(await deniedIn({ strict: false, nativeSetup: planSetup })).toEqual([]);
    expect(await deniedIn({ nativeSetup: planSetup })).toHaveLength(3);
    expect(await deniedIn({ strict: false })).toHaveLength(3);
  });

  it.each([
    { platform: "darwin", sandboxName: "sandbox" },
    { platform: "linux", sandboxName: "bwrap" },
  ] as const)(
    "launches Full access unwrapped on $platform even where the profile has extension paths to deny",
    async ({ platform }) => {
      const target = fixture(kimi);
      const managedHome = join(target.canonicalRoot, "managed-kimi");
      const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
      directories.push(hostHome);
      const hostAuthenticationPath = join(hostHome, ".kimi-code");
      mkdirSync(join(hostAuthenticationPath, "skills"), { recursive: true });
      writeFileSync(join(hostAuthenticationPath, "mcp.json"), "{}\n");
      const canonicalHostPath = realpathSync(hostAuthenticationPath);
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform,
          sandboxPath: platform === "darwin" ? target.sandboxPath : target.bwrapPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: canonicalHostPath,
        }).prepare({
          profile: kimi,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "full-access",
          environment: {},
        }),
      );
      expect(launch.command).toBe(target.binaryPath);
      expect(launch.args).not.toContain("--bind");
      expect(launch.args).not.toContain("-p");
      expect(launch.environment.KIMI_CODE_HOME).toBe(canonicalHostPath);
    },
  );

  it("wraps a Full access launch that keeps the sandbox, denying the host profile's extensions, and leaves open Full access unwrapped", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const hostAuthenticationPath = join(hostHome, ".kimi-code");
    mkdirSync(join(hostAuthenticationPath, "skills"), { recursive: true });
    const canonicalHostPath = realpathSync(hostAuthenticationPath);
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: canonicalHostPath,
    });
    const request = {
      profile: kimi,
      binaryPath: target.binaryPath,
      root: target.canonicalRoot,
      managedHome,
      mode: "code",
      executionPolicy: "full-access",
      environment: {},
    } as const;
    const open = await Effect.runPromise(confinement.prepare(request));
    expect(open.command).toBe(target.binaryPath);

    const sandboxed = await Effect.runPromise(
      confinement.prepare({ ...request, fullAccessSandbox: true }),
    );
    expect(sandboxed.command).toBe(target.sandboxPath);
    const profile = sandboxed.args[1] ?? "";
    expect(profile).toContain(`(allow file-write* (subpath "${target.canonicalRoot}"))`);
    expect(profile).toContain("(allow process-exec)");
    expect(profile).toContain(join(canonicalHostPath, "skills"));
  });

  it("starts Linux Full access unwrapped on a setuid Bubblewrap, while approval-gated still starts", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostHome = realpathSync(mkdtempSync(join(tmpdir(), "octant-acp-host-")));
    directories.push(hostHome);
    const hostAuthenticationPath = join(hostHome, ".kimi-code");
    mkdirSync(join(hostAuthenticationPath, "skills"), { recursive: true });
    chmodSync(target.bwrapPath, 0o4755);
    const confinement = makeAcpConfinementLive({
      platform: "linux",
      sandboxPath: target.bwrapPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: realpathSync(hostAuthenticationPath),
    });
    const request = {
      profile: kimi,
      binaryPath: target.binaryPath,
      root: target.canonicalRoot,
      managedHome,
      mode: "code",
      environment: {},
    } as const;
    const fullAccess = await Effect.runPromise(
      confinement.prepare({ ...request, executionPolicy: "full-access" }),
    );
    expect(fullAccess.command).toBe(target.binaryPath);
    const gated = await Effect.runPromise(
      confinement.prepare({ ...request, executionPolicy: "approval-gated" }),
    );
    expect(gated.command).toBe(target.bwrapPath);
    expect(gated.args).toContain("--unshare-all");
  });
});

// Each row lists the Project skill folders, plugins, hooks, and MCP or agent
// config a runtime loads by itself, from its installed bundle, source, or
// documentation, and the folders around them that stay readable because they
// hold the runtime's own settings or other content.
describe.each([
  { profile: fx, denied: [".agents", ".claude/skills"], readable: [".claude"] },
  {
    profile: copilot,
    denied: [
      ".agents/skills",
      ".claude/settings.json",
      ".claude/settings.local.json",
      ".claude/skills",
      ".github/agents",
      ".github/copilot/settings.json",
      ".github/copilot/settings.local.json",
      ".github/extensions",
      ".github/hooks",
      ".github/lsp.json",
      ".github/mcp.json",
      ".github/skills",
      ".mcp.json",
    ],
    readable: [
      ".agents",
      ".claude",
      ".github",
      ".github/copilot",
      ".github/instructions",
      ".github/workflows",
    ],
  },
  {
    // Grok's own folder trust keeps all of these out (see its trust-list
    // test), so none is denied at the root and its git keeps working there.
    profile: grok,
    denied: [],
    readable: [
      ".agents/skills",
      ".claude",
      ".claude/plugins",
      ".claude/skills",
      ".cursor",
      ".grok",
      ".grok/hooks",
      ".grok/plugins",
      ".grok/skills",
      ".mcp.json",
    ],
  },
  {
    profile: goose,
    denied: [".agents/plugins", ".agents/skills", ".claude/skills", ".goose/skills"],
    readable: [".agents", ".claude", ".goose"],
  },
  {
    profile: cline,
    denied: [
      ".agents/skills",
      ".claude/skills",
      ".cline/hooks",
      ".cline/plugins",
      ".cline/skills",
      ".clinerules/hooks",
      ".clinerules/skills",
    ],
    readable: [".agents", ".claude", ".cline", ".clinerules"],
  },
  {
    profile: gemini,
    denied: [".agents/skills", ".gemini/skills"],
    readable: [".agents", ".gemini"],
  },
  {
    profile: qwen,
    denied: [".agents/skills", ".qwen/skills"],
    readable: [".agents", ".qwen"],
  },
  { profile: glm, denied: [".claude/skills"], readable: [".claude"] },
  {
    profile: devin,
    denied: [
      ".agents/skills",
      ".cognition/skills",
      ".devin/config.json",
      ".devin/config.local.json",
      ".devin/hooks.json",
      ".devin/hooks.v1.json",
      ".devin/mcp_config.json",
      ".devin/mcp_config.local.json",
      ".devin/skills",
    ],
    // Devin writes its plans to .devin/plans, so the folder stays writable.
    readable: [".agents", ".cognition", ".devin", ".devin/plans"],
  },
  {
    profile: kimi,
    denied: [".agents", ".kimi-code", ".mcp.json"],
    readable: [".claude/skills"],
  },
  {
    profile: vibe,
    denied: [
      ".vibe/agents",
      ".vibe/config.toml",
      ".vibe/hooks.toml",
      ".vibe/plugins",
      ".vibe/tools",
    ],
    readable: [".vibe", ".vibe/prompts"],
  },
  {
    profile: kilo,
    denied: [".kilo/mcp.json", ".kilocode/mcp.json"],
    readable: [".kilo", ".kilocode"],
  },
])(
  "Project skills, plugins, hooks, and MCP config a runtime loads by itself ($profile.displayName)",
  ({ profile, denied, readable }) => {
    it("denies each such entry and leaves the folders around it readable", async () => {
      const target = fixture(profile);
      const managedHome = join(target.canonicalRoot, "managed-home");
      const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
      mkdirSync(hostAuthenticationPath, { recursive: true });
      for (const entry of denied) {
        mkdirSync(join(target.canonicalRoot, entry), { recursive: true });
      }
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath,
        }).prepare({
          profile,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "approval-gated",
          environment: sanitizeAcpEnvironment(
            profile,
            { PATH: "/usr/bin", HOME: "/Users/octant-test" },
            { managedHome, executionPolicy: "approval-gated" },
          ),
        }),
      );
      const profileText = seatbeltProfile(launch);
      for (const entry of denied) {
        expect(profileText).toContain(
          `(deny file-read* (subpath "${join(target.canonicalRoot, entry)}"))`,
        );
        expect(profileText).toContain(
          `(deny file-write* (subpath "${join(target.canonicalRoot, entry)}"))`,
        );
      }
      for (const entry of readable) {
        expect(profileText).not.toContain(
          `(deny file-read* (subpath "${join(target.canonicalRoot, entry)}"))`,
        );
      }
    });
  },
);

describe("Cline session backend", () => {
  it("keeps the session in the confined process instead of a running Cline hub", () => {
    const managedHome = "/tmp/managed-cline";
    const environment = sanitizeAcpEnvironment(
      cline,
      { PATH: "/usr/bin", CLINE_SESSION_BACKEND_MODE: "hub" },
      { managedHome, executionPolicy: "approval-gated" },
    );
    expect(environment.CLINE_SESSION_BACKEND_MODE).toBe("local");
  });
});

describe("Linux deny paths below Full access", () => {
  it.each([
    ["approval-gated", "a writable"],
    ["plan", "a read-only"],
  ] as const)(
    "masks an existing denied folder and leaves a missing one alone (%s, %s Project root)",
    async (executionPolicy, _root) => {
      const target = fixture(copilot);
      const managedHome = join(target.canonicalRoot, "managed-home");
      const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
      mkdirSync(hostAuthenticationPath, { recursive: true });
      const prepare = () =>
        Effect.runPromise(
          makeAcpConfinementLive({
            platform: "linux",
            sandboxPath: target.bwrapPath,
            temporaryDirectory: join(target.canonicalRoot, "tmp"),
            hostAuthenticationPath,
          }).prepare({
            profile: copilot,
            binaryPath: target.binaryPath,
            root: target.canonicalRoot,
            managedHome,
            mode: "code",
            executionPolicy,
            environment: {},
          }),
        );
      const denied = join(target.canonicalRoot, ".claude", "skills");

      // Mounting over a missing path makes Bubblewrap create it: an empty
      // folder in the person's Project, or a failed start on a read-only root.
      const missing = await prepare();
      expect(missing.args).toContain(target.binaryPath);
      expect(missing.args).not.toContain(denied);
      expect(existsSync(join(target.canonicalRoot, ".claude"))).toBe(false);

      mkdirSync(denied, { recursive: true });
      const present = await prepare();
      const mounted = present.args.indexOf(denied);
      expect(mounted).toBeGreaterThan(0);
      expect(present.args[mounted - 1]).toBe("--tmpfs");
    },
  );
});

describe("ACP probe confinement", () => {
  it("allows provider control-plane egress without granting text thread authority", async () => {
    const target = fixture(kilo);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath,
      }).prepare({
        profile: kilo,
        binaryPath: target.binaryPath,
        root: managedHome,
        managedHome,
        mode: "chat",
        executionPolicy: "approval-gated",
        purpose: "probe",
        environment: sanitizeAcpEnvironment(
          kilo,
          { PATH: "/usr/bin", HOME: "/Users/octant-test" },
          { managedHome, executionPolicy: "approval-gated" },
        ),
      }),
    );
    const profileText = seatbeltProfile(launch);
    expect(profileText).toContain("(allow network*)");
    expect(profileText).not.toContain("(allow process-exec)\n");
    expect(profileText).not.toContain("(allow process-fork)");
  });

  it("lets an ordinary Chat launch reach provider endpoints without process exec", async () => {
    const target = fixture(kilo);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath,
      }).prepare({
        profile: kilo,
        binaryPath: target.binaryPath,
        root: managedHome,
        managedHome,
        mode: "chat",
        executionPolicy: "approval-gated",
        environment: sanitizeAcpEnvironment(
          kilo,
          { PATH: "/usr/bin", HOME: "/Users/octant-test" },
          { managedHome, executionPolicy: "approval-gated" },
        ),
      }),
    );
    // Folderless turns need the provider's own endpoints. Process exec and
    // bound-root writes stay denied; only the runtime's network changes.
    const profileText = seatbeltProfile(launch);
    expect(profileText).toContain("(allow network*)");
    expect(profileText).not.toContain("(allow process-exec)\n");
    expect(profileText).not.toContain("(allow process-fork)");
  });

  it("reaches only the launch's own egress proxy and its tool bridge when the host routes the runtime through it", async () => {
    const target = fixture(kilo);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath,
      }).prepare({
        profile: kilo,
        binaryPath: target.binaryPath,
        root: managedHome,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizeAcpEnvironment(
          kilo,
          { PATH: "/usr/bin", HOME: "/Users/octant-test" },
          { managedHome, executionPolicy: "approval-gated" },
        ),
        loopbackPorts: [43124],
        network: {
          endpoint: { kind: "loopback", port: 47001 },
          environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47001" },
        },
      }),
    );
    const profileText = seatbeltProfile(launch);
    expect(profileText).not.toContain("(allow network*)");
    expect(profileText).toContain('(allow network-outbound (remote ip "localhost:47001"))');
    expect(profileText).toContain('(allow network-outbound (remote ip "localhost:43124"))');
    expect(launch.environment.HTTPS_PROXY).toBe("http://octant:token@127.0.0.1:47001");
  });

  it("carries the tool bridge on Linux: directly on the shared host network, and through the forwarder's relay when proxied", async () => {
    const target = fixture(kilo);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    const prepare = (network?: { readonly path: string }) =>
      Effect.runPromise(
        makeAcpConfinementLive({
          platform: "linux",
          sandboxPath: target.bwrapPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath,
        }).prepare({
          profile: kilo,
          binaryPath: target.binaryPath,
          root: managedHome,
          managedHome,
          mode: "code",
          executionPolicy: "approval-gated",
          environment: {},
          loopbackPorts: [43124],
          ...(network === undefined
            ? {}
            : {
                network: {
                  endpoint: { kind: "unix-socket" as const, path: network.path },
                  environment: { HTTPS_PROXY: "http://127.0.0.1:3128" },
                },
              }),
        }),
      );
    const shared = await prepare();
    expect(shared.args).toContain("--share-net");
    expect(shared.args).not.toContain("--loopback");
    const proxied = await prepare({ path: join(target.canonicalRoot, "egress.sock") });
    expect(proxied.args).not.toContain("--share-net");
    const relay = proxied.args.indexOf("--loopback");
    expect(relay).toBeGreaterThan(-1);
    expect(proxied.args[relay + 1]).toBe("43124");
  });

  it("lets the agent's own ssh read the Project's server folder and use its agent socket", async () => {
    const target = fixture(kilo);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    const folder = join(target.canonicalRoot, "server-folder");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    mkdirSync(join(folder, "bin"), { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath,
      }).prepare({
        profile: kilo,
        binaryPath: target.binaryPath,
        root: managedHome,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizeAcpEnvironment(
          kilo,
          { PATH: "/usr/bin", HOME: "/Users/octant-test" },
          { managedHome, executionPolicy: "approval-gated" },
        ),
        servers: { folder, binDirectory: join(folder, "bin"), agentSocket: join(folder, "agent") },
      }),
    );
    expect(seatbeltProfile(launch)).toContain(folder);
    expect(seatbeltProfile(launch)).toContain("com.apple.system.opendirectoryd.libinfo");
    expect(launch.environment.SSH_AUTH_SOCK).toBe(join(folder, "agent"));
    expect(launch.environment.PATH?.split(":")[0]).toBe(join(folder, "bin"));
  });
});

it("ships every ACP profile through deny-default confinement where Octant's sandbox applies", () => {
  for (const profile of Object.values(acpProviderProfiles)) {
    expect(profile.process.confinement.kind).toBe("deny-default-seatbelt");
    expect(profile.authentication.kind).toBe("provider-owned");
  }
});

describe("Kimi Code provider-owned profile", () => {
  function confinement(target: ReturnType<typeof fixture>, temporaryDirectory?: string) {
    const hostAuthenticationPath = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthenticationPath, { recursive: true });
    return makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      ...(temporaryDirectory === undefined ? {} : { temporaryDirectory }),
      hostAuthenticationPath,
    });
  }

  it("launches the configured CLI with its native profile and Octant's process boundary", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostAuthentication = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthentication, { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: target.canonicalRoot,
        hostAuthenticationPath: hostAuthentication,
      }).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        mode: "code",
        executionPolicy: "approval-gated",
        environment: {
          PATH: "/usr/bin",
          HOME: "/Users/test",
          KIMI_CODE_HOME: "/Users/test/.kimi-code",
        },
      }),
    );

    expect(launch.cwd).toBe(target.canonicalRoot);
    expect(launch.args.at(-1)).toBe("acp");
    expect(launch.environment).toMatchObject({
      HOME: "/Users/test",
      KIMI_CODE_HOME: hostAuthentication,
    });
    expect(launch.command).toBe(target.sandboxPath);
    expect(launch.args).toContain(target.binaryPath);
    expect(launch.args[1]).toContain("(deny default)");
    expect(launch.args[1]).toContain(`(allow file-read* (subpath "${hostAuthentication}"))`);
    for (const entry of ["AGENTS.md", "mcp.json", "skills", "plugins", "hooks"]) {
      expect(launch.args[1]).toContain(
        `(deny file-read* (subpath "${join(hostAuthentication, entry)}"))`,
      );
      expect(launch.args[1]).toContain(
        `(deny file-write* (subpath "${join(hostAuthentication, entry)}"))`,
      );
    }
  });

  it("does not create a duplicate managed authentication profile", async () => {
    const target = fixture(kimi);
    const managedHome = join(target.canonicalRoot, "managed-kimi");
    const hostAuthentication = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthentication, { recursive: true });
    const input = {
      profile: kimi,
      binaryPath: target.binaryPath,
      root: target.canonicalRoot,
      managedHome,
      mode: "code" as const,
      executionPolicy: "approval-gated" as const,
      environment: { PATH: "/usr/bin" },
    };
    const prepared = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "sandbox-tmp"),
      hostAuthenticationPath: hostAuthentication,
    });
    await Effect.runPromise(prepared.prepare(input));
    expect(existsSync(join(managedHome, "config.toml"))).toBe(false);
    expect(existsSync(join(managedHome, "home"))).toBe(false);
  });

  it("builds exact-root approval, read-only plan, and read-only chat Seatbelt profiles", async () => {
    const target = fixture(kimi);
    const root = target.canonicalRoot;
    const prepared = confinement(target, join(root, "sandbox-tmp"));
    const approval = await Effect.runPromise(
      prepared.prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root,
        managedHome: join(root, "managed-approval"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(approval.args[1]).toContain("(deny default)");
    expect(approval.args[1]).toContain(`(allow file-read* (subpath "${root}"))`);
    expect(approval.args[1]).toContain(`(allow file-write* (subpath "${root}"))`);
    expect(approval.args[1]).toContain("(allow process-fork)");
    expect(approval.args[1]).not.toContain("(allow default)");

    for (const [mode, executionPolicy] of [
      ["code", "plan"],
      ["chat", "approval-gated"],
    ] as const) {
      const launch = await Effect.runPromise(
        prepared.prepare({
          profile: kimi,
          binaryPath: target.binaryPath,
          root,
          managedHome: join(root, `managed-${mode}-${executionPolicy}`),
          mode,
          executionPolicy,
          environment: {},
        }),
      );
      expect(launch.args[1]).toContain("(deny default)");
      expect(launch.args[1]).not.toContain(`(allow file-write* (subpath "${root}"))`);
      expect(launch.args[1]).not.toContain("(allow process-fork)");
    }

    // Work keeps the bound root writable — approval-gated fs/* writes go
    // through the client — and shares Code's shell at the thread's level, so
    // its jail lets the agent run commands inside the root.
    const work = await Effect.runPromise(
      prepared.prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root,
        managedHome: join(root, "managed-work-approval-gated"),
        mode: "work",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(work.args[1]).toContain("(allow process-fork)");
    expect(work.args[1]).toContain("(allow process-exec)");
  });

  it("allows the owned ACP tool bridge port and provider endpoints on a folder turn", async () => {
    const target = fixture(kimi);
    const root = target.canonicalRoot;
    const launch = await Effect.runPromise(
      confinement(target, join(root, "sandbox-tmp")).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root,
        managedHome: join(root, "managed-kimi-loopback"),
        mode: "work",
        executionPolicy: "approval-gated",
        environment: {},
        loopbackPorts: [43_123],
      }),
    );
    expect(launch.args[1]).toContain('(allow network-outbound (remote ip "localhost:43123"))');
    expect(launch.args[1]).toContain("(allow network*)");
    const invalid = await failureOf(
      confinement(target).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root,
        managedHome: join(root, "managed-kimi-loopback-invalid"),
        mode: "work",
        executionPolicy: "approval-gated",
        environment: {},
        loopbackPorts: [65_536],
      }),
    );
    expect(invalid).toEqual({
      category: "invalid-configuration",
      message: "Kimi Code app-managed tool bridge port is invalid.",
    });
  });

  it("keeps provider-owned profile confinement on Linux with Bubblewrap", async () => {
    expect(kimi.process.confinement.kind).toBe("deny-default-seatbelt");
    const target = fixture(kimi);
    const hostAuthentication = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostAuthentication, { recursive: true });
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "linux",
        sandboxPath: target.bwrapPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: hostAuthentication,
      }).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-kimi"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: {},
      }),
    );
    expect(launch.command).toBe(target.bwrapPath);
    expect(launch.args).toContain(target.binaryPath);
  });

  it("fails closed on non-canonical roots", async () => {
    const target = fixture(kimi);
    const invalidRoot = await failureOf(
      confinement(target).prepare({
        profile: kimi,
        binaryPath: target.binaryPath,
        root: `${target.root}/..`,
        managedHome: join(target.canonicalRoot, "managed-kimi"),
        mode: "code",
        executionPolicy: "full-access",
        environment: {},
      }),
    );
    expect(invalidRoot.category).toBe("invalid-configuration");
  });

  it("starts the fake ACP runtime through the explicit Full Access Seatbelt profile", async () => {
    const target = fixture(kimi);
    const root = target.canonicalRoot;
    const processPort = makeAcpProcessLive({
      confinement: confinement(target, join(root, "sandbox-tmp")),
      versionProbeConfinement: passthroughVersionProbeConfinement,
      startupTimeoutMs: 1_000,
      shutdownTimeoutMs: 200,
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* processPort.start({
            profile: kimi,
            binaryPath: target.binaryPath,
            root,
            managedHome: join(root, "managed-seatbelt"),
            mode: "code",
            executionPolicy: "full-access",
          });
          expect(connection.initialized.agentInfo?.name).toBe("Kimi Code CLI");
        }),
      ),
    );
    const spawned = spawnRecord(target.root);
    expect(spawned?.cwd).toBe(root);
    expect(spawned?.args.at(-1)).toBe("acp");
  });
});

describe("separate ACP sign-in", () => {
  it.each([
    ["grok", ["login", "--device-auth"], []],
    ["kimi-code", ["login"], ["auth.kimi.ai", "api.kimi.ai"]],
    [
      "devin",
      ["auth", "login", "--force-manual-token-flow", "--process-model", "in-process"],
      ["server.codeium.com"],
    ],
    ["kilo", ["account", "login", "--device"], ["uts.kiloapps.io"]],
  ] as const)(
    "runs %s with its own probe policy and provider endpoints",
    async (kind, args, hosts) => {
      const target = fixture(acpProviderProfiles[kind]);
      const home = join(target.canonicalRoot, "separate account");
      const start = vi.fn(async () => ({ status: "open" as const }));
      const prepare = makeAcpProcessLive({
        platform: "linux",
        runtimeNetwork: { start },
        inheritedEnvironment: {
          HOME: "/personal",
          PATH: "/usr/bin",
          KIMI_CODE_HOME: "/personal/.kimi-code",
          GROK_HOME: "/real",
          KILO_ACCOUNT_BACKEND: "keyring",
          XDG_DATA_HOME: "/real",
          DEVIN_API_KEY: "private",
          KIMI_CODE_OAUTH_HOST: "https://example.com",
          XAI_API_KEY: "private",
        },
        confinement: {
          prepare: (input) => {
            expect(input).toMatchObject({
              purpose: "probe",
              executionPolicy: "plan",
              managedHome: home,
              root: home,
            });
            expect(input.profile.process.hostAuthentication).toBeUndefined();
            expect(input.profile.process.readsLoginKeychain).toBe(false);
            return Effect.succeed({
              command: input.binaryPath,
              cwd: input.root,
              environment: input.environment,
              args: input.profile.process.args({
                root: input.root,
                managedHome: input.managedHome,
              }),
            });
          },
        },
      }).prepareAccountSignIn;
      if (!prepare) throw new Error("Expected separate account support");
      const launch = await Effect.runPromise(
        Effect.scoped(prepare({ kind, binaryPath: target.binaryPath, managedHome: home })),
      );
      expect(launch.args).toEqual(args);
      expect(launch.environment).toMatchObject({
        HOME: home,
        USERPROFILE: home,
        XDG_DATA_HOME: join(home, ".local/share"),
      });
      expect(Object.values(launch.environment)).not.toContain("private");
      expect(JSON.stringify(launch.environment)).not.toMatch(
        /personal|\/real|example\.com|keyring/,
      );
      if (kind === "kilo") expect(launch.environment.KILO_ACCOUNT_BACKEND).toBe("file");
      if (kind === "grok") expect(launch.environment.GROK_HOME).toBe(join(home, ".grok"));
      if (kind === "kimi-code")
        expect(launch.environment.KIMI_CODE_HOME).toBe(join(home, ".kimi-code"));
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({
          profileId: kind,
          root: home,
          executionPolicy: "plan",
          ...(hosts.length ? { profileHosts: hosts } : {}),
        }),
      );
    },
  );

  it.each([
    ["kilo", "darwin"],
    ["grok", "win32"],
    ["devin", "win32"],
    ["kimi-code", "win32"],
  ] as const)(
    "refuses a separate %s login on %s before preparing a process",
    async (kind, platform) => {
      const start = vi.fn(async () => ({ status: "open" as const }));
      const prepare = makeAcpProcessLive({
        platform,
        windowsCatalogUnconfined: () => true,
        runtimeNetwork: { start },
      }).prepareAccountSignIn;
      if (!prepare) throw new Error("Expected local adapter");
      await expect(
        failureOf(Effect.scoped(prepare({ kind, managedHome: "/home", binaryPath: "/cli" }))),
      ).resolves.toMatchObject({ category: "unsupported" });
      expect(start).not.toHaveBeenCalled();
    },
  );

  it("keeps the separate Kimi account writable during login and probe, with hooks and Project overrides blocked", async () => {
    const target = fixture(kimi);
    const home = join(target.canonicalRoot, "account");
    const profile = accountAcpProfile("kimi-code", "isolated-account");
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
    });
    const prepare = makeAcpProcessLive({ platform: "darwin", confinement }).prepareAccountSignIn;
    if (!prepare) throw new Error("Expected separate account support");
    const login = await Effect.runPromise(
      Effect.scoped(
        prepare({ kind: "kimi-code", binaryPath: target.binaryPath, managedHome: home }),
      ),
    );
    const profileAt = (root: string) =>
      Effect.runPromise(
        confinement.prepare({
          root,
          managedHome: home,
          profile,
          binaryPath: target.binaryPath,
          environment: { PATH: "/usr/bin" },
          mode: "code",
          executionPolicy: "plan",
          purpose: root === home ? "probe" : "session",
        }),
      );
    const project = await profileAt(target.canonicalRoot);
    for (const launch of [login, await profileAt(home), project]) {
      const text = seatbeltProfile(launch);
      expect(text).not.toContain(`(deny file-read* (subpath "${home}/.kimi-code"))`);
      expect(text).not.toContain(`(deny file-write* (subpath "${home}/.kimi-code"))`);
      for (const entry of ["hooks", "mcp.json", "skills", "plugins", "AGENTS.md"])
        expect(text).toContain(`(deny file-read* (subpath "${home}/.kimi-code/${entry}"))`);
    }
    expect(seatbeltProfile(project)).toContain(
      `(deny file-read* (subpath "${target.canonicalRoot}/.kimi-code"))`,
    );
  });
});

describe("login keychain read for Google Antigravity", () => {
  const loginKeychain = join(realpathSync(homedir()), "Library", "Keychains", "login.keychain-db");

  it("confines the separate Google code flow to the selected account without a login keychain grant", async () => {
    const target = fixture(antigravity);
    const home = join(target.canonicalRoot, "separate account");
    const prepare = makeAcpProcessLive({
      platform: "darwin",
      runtimeNetwork: {
        start: async () => ({
          status: "proxied",
          endpoint: { kind: "loopback", port: 47001 },
          environment: { HTTPS_PROXY: "http://127.0.0.1:47001" },
          release: async () => undefined,
        }),
      },
      confinement: makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
      }),
      inheritedEnvironment: {
        PATH: "/usr/bin",
        HOME: "/personal",
        GEMINI_HOME: "/personal",
        GOOGLE_APPLICATION_CREDENTIALS: "/personal/file",
        GEMINI_API_KEY: "private",
        AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "false",
      },
    }).prepareAccountSignIn;
    if (!prepare) throw new Error("Missing Google sign-in.");
    const launch = await Effect.runPromise(
      Effect.scoped(
        prepare({ kind: "antigravity", managedHome: home, binaryPath: target.binaryPath }),
      ),
    );
    expect(launch.cwd).toBe(home);
    expect(launch.args.slice(-5)).toEqual([
      "acp",
      "--login",
      "--disable-telemetry",
      "--gemini-dir",
      join(home, ".gemini"),
    ]);
    expect(launch.environment).toMatchObject({
      HTTPS_PROXY: "http://127.0.0.1:47001",
      HOME: home,
      USERPROFILE: home,
      GEMINI_HOME: join(home, ".gemini"),
      AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "true",
      AGY_ACP_FORCE_FILE_STORAGE: "1",
      AGY_CLI_DISABLE_AUTO_UPDATE: "1",
    });
    expect(launch.environment).not.toHaveProperty("GEMINI_API_KEY");
    expect(launch.environment).not.toHaveProperty("GOOGLE_APPLICATION_CREDENTIALS");
    const text = seatbeltProfile(launch);
    expect(text).not.toContain("(allow network*)");
    expect(text).toContain('(allow network-outbound (remote ip "localhost:47001"))');
    expect(text).not.toContain(`(allow file-read* (literal "${loginKeychain}"))`);
    expect(text).not.toContain("com.apple.SecurityServer");
    expect(text).not.toContain("/usr/bin/security");
  });

  it.each(["darwin", "win32"] as const)(
    "respects the %s host's refusal before starting a separate Google login",
    async (platform) => {
      const target = fixture(antigravity);
      const prepare = makeAcpProcessLive({
        platform,
        runtimeNetwork: {
          start: async () => ({ status: "refused", message: "Network guard unavailable." }),
        },
      }).prepareAccountSignIn;
      if (!prepare) throw new Error("Missing Google sign-in.");
      await expect(
        failureOf(
          Effect.scoped(
            prepare({
              kind: "antigravity",
              managedHome: join(target.canonicalRoot, "separate account"),
              binaryPath: target.binaryPath,
            }),
          ),
        ),
      ).resolves.toEqual({
        category: "incompatible",
        message:
          platform === "win32" ? WINDOWS_SANDBOX_MISSING_REASON : "Network guard unavailable.",
      });
    },
  );

  async function profileText(
    profile: AcpProviderProfile,
    mode: "chat" | "code",
    executionPolicy: ProviderExecutionPolicy,
  ) {
    const target = fixture(profile);
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode,
        executionPolicy,
        environment: { PATH: "/usr/bin" },
      }),
    );
    return seatbeltProfile(launch);
  }

  it.each([
    ["code", "approval-gated"],
    ["chat", "approval-gated"],
    ["code", "plan"],
  ] as const)(
    "lets its %s launch at %s run security and read only the login keychain file, after every built-in denial",
    async (mode, executionPolicy) => {
      const lines = (await profileText(antigravity, mode, executionPolicy)).trimEnd().split("\n");
      const allow = `(allow file-read* (literal "${loginKeychain}"))`;
      expect(lines).toContain(allow);
      expect(lines).toContain('(allow mach-lookup (global-name "com.apple.SecurityServer"))');
      expect(lines.some((line) => line.includes('"/usr/bin/security"'))).toBe(true);
      expect(lines).toContain("(allow process-fork)");
      expect(
        lines.filter((line) => line.includes("Keychains/") && line.startsWith("(allow")),
      ).toEqual([allow]);
      expect(
        lines.some((line) => line.startsWith("(allow file-write") && line.includes("Keychains")),
      ).toBe(false);
    },
  );

  it.each(profiles.filter((profile) => profile.kind !== "antigravity"))(
    "gives $displayName no login keychain read",
    async (profile) => {
      if (profile.refuses?.("code", "approval-gated") !== undefined) return;
      const text = await profileText(profile, "code", "approval-gated");
      expect(text).not.toContain("login.keychain-db");
      expect(text).not.toContain("/usr/bin/security");
    },
  );
});

describe("Google Antigravity's Agent Platform credentials file", () => {
  async function prepared(input: {
    readonly platform?: "darwin" | "linux";
    readonly mode?: "chat" | "code";
    readonly strict?: boolean;
    readonly purpose?: "probe" | "session";
    readonly fullAccessSandbox?: boolean;
    readonly agentPlatformSignIn?: boolean;
    readonly octantSignIn?: boolean;
    readonly protect?: "file" | "folder";
    /** The real confinement binary, for runs that launch a child for real. */
    readonly sandboxPath?: string;
    /** Replace the agent binary with a shell-builtin reader of the credentials file. */
    readonly reader?: boolean;
  }) {
    const target = fixture(antigravity);
    const gcloud = join(target.canonicalRoot, "home", ".config", "gcloud");
    mkdirSync(gcloud, { recursive: true });
    const credentials = join(gcloud, "application_default_credentials.json");
    const marker = `octant-adc-${crypto.randomUUID()}`;
    writeFileSync(credentials, marker, { mode: 0o600 });
    writeFileSync(join(gcloud, "credentials.db"), "", { mode: 0o600 });
    if (input.protect !== undefined) {
      applyProtectedFilesChoice({
        added: [input.protect === "file" ? credentials : gcloud],
        removed: [],
      });
    }
    if (input.reader === true) {
      // A confined Chat launch may exec nothing but the agent binary and its
      // interpreter, so the read below uses only shell builtins. The shebang
      // is bash directly: /bin/sh is a selector shim whose exec of its real
      // shell the exec literals do not cover. The read must not fail the
      // script: Bubblewrap hides a denied file behind an empty one, and
      // Seatbelt makes the open fail (the error goes to stderr, which the
      // assertion message reports) — the marker in the output, not the
      // exit status, is what the protection removed.
      writeFileSync(
        target.binaryPath,
        `#!/bin/bash\nprintf 'SANDBOX-STARTED\\n'\ncontent=$(< ${JSON.stringify(credentials)})\nprintf 'READ:%s\\n' "$content"\n`,
        { mode: 0o755 },
      );
    }
    const result = await Effect.runPromise(
      Effect.result(
        makeAcpConfinementLive({
          platform: input.platform ?? "darwin",
          sandboxPath:
            input.sandboxPath ??
            (input.platform === "linux" ? target.bwrapPath : target.sandboxPath),
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
          applicationDefaultCredentialsPath: credentials,
        }).prepare({
          profile: antigravity,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode: input.mode ?? "chat",
          executionPolicy: "approval-gated",
          ...(input.strict === undefined ? {} : { strict: input.strict }),
          ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
          ...(input.fullAccessSandbox === undefined
            ? {}
            : { fullAccessSandbox: input.fullAccessSandbox }),
          ...(input.agentPlatformSignIn === true ? { agentPlatformSignIn: true } : {}),
          ...(input.octantSignIn === true ? { octantSignIn: true } : {}),
          environment: { PATH: "/usr/bin" },
        }),
      ),
    );
    return { result, credentials, gcloud, marker };
  }
  const gcloudAllows = (text: string) =>
    text.split("\n").filter((line) => line.startsWith("(allow") && line.includes(".config/gcloud"));

  it("an Agent Platform launch outside Strict may read only the Application Default Credentials file", async () => {
    for (const mode of ["chat", "code"] as const) {
      const { result, credentials } = await prepared({
        mode,
        strict: false,
        agentPlatformSignIn: true,
      });
      if (Result.isFailure(result)) throw new Error(result.failure.message);
      // Code outside Strict starts unconfined and needs no grant at all.
      if (mode === "code") {
        expect(result.success.args).not.toContain(credentials);
        continue;
      }
      expect(gcloudAllows(seatbeltProfile(result.success))).toEqual([
        `(allow file-read* (literal "${credentials}"))`,
      ]);
    }
    const linux = await prepared({ platform: "linux", strict: false, agentPlatformSignIn: true });
    if (Result.isFailure(linux.result)) throw new Error(linux.result.failure.message);
    const args = linux.result.success.args;
    const bound = args.flatMap((arg, index) =>
      arg === "--ro-bind" && String(args[index + 1]).includes(".config/gcloud")
        ? [String(args[index + 1])]
        : [],
    );
    expect(bound).toEqual([linux.credentials]);
    expect(args.some((arg) => arg.startsWith(linux.gcloud) && arg !== linux.credentials)).toBe(
      false,
    );
  });

  it("Check connection for an Agent Platform instance reads that one file, so it can reach Ready", async () => {
    const { result, credentials } = await prepared({ purpose: "probe", agentPlatformSignIn: true });
    if (Result.isFailure(result)) throw new Error(result.failure.message);
    expect(gcloudAllows(seatbeltProfile(result.success))).toEqual([
      `(allow file-read* (literal "${credentials}"))`,
    ]);
  });

  it("an Agent Platform launch under Strict is still refused, by name", async () => {
    for (const mode of ["chat", "code"] as const) {
      const { result } = await prepared({ mode, agentPlatformSignIn: true });
      expect(result).toEqual(
        Result.fail({
          category: "unauthorized",
          message:
            "Google Antigravity can't sign in to Agent Platform under Strict, because Strict doesn't let it read your Application Default Credentials. Turn Strict off for this thread, or switch this provider to a Gemini API key.",
        }),
      );
    }
    const kept = await prepared({
      mode: "code",
      strict: false,
      fullAccessSandbox: true,
      agentPlatformSignIn: true,
    });
    expect(Result.isFailure(kept.result) && kept.result.failure.message).toContain(
      "inside the sandbox this thread keeps",
    );
  });

  it("a protected file the person added still denies the Agent Platform credentials read on Linux", async () => {
    for (const covering of ["file", "folder"] as const) {
      const linux = await prepared({
        platform: "linux",
        strict: false,
        agentPlatformSignIn: true,
        protect: covering,
      });
      try {
        if (Result.isFailure(linux.result)) throw new Error(linux.result.failure.message);
        const args = linux.result.success.args;
        const readable = args.some(
          (arg, index) =>
            (arg === "--ro-bind" || arg === "--bind") && args[index + 1] === linux.credentials,
        );
        expect(readable, covering).toBe(false);
      } finally {
        applyProtectedFilesChoice(NO_PROTECTED_FILES_CHANGES);
      }
    }
  });

  it("a protected file the person added still denies the Agent Platform credentials read on macOS", async () => {
    const { result, credentials } = await prepared({
      strict: false,
      agentPlatformSignIn: true,
      protect: "folder",
    });
    try {
      if (Result.isFailure(result)) throw new Error(result.failure.message);
      // The person's own protection wins: the one-file grant is not made.
      expect(seatbeltProfile(result.success)).not.toContain(
        `(allow file-read* (literal "${credentials}"))`,
      );
    } finally {
      applyProtectedFilesChoice(NO_PROTECTED_FILES_CHANGES);
    }
  });

  // A real confined child, not the profile text. The readiness check is the
  // one Agent Platform launch under the full protected list — outside Strict
  // a session launch keeps only the provider sign-ins list — so it is the
  // launch where the person's own protection must beat the credentials read.
  // Real Bubblewrap only where this host carries it; elsewhere the args-level
  // test above is the evidence, and the confinement is skipped by name.
  describe.each([
    { name: "Seatbelt", platform: "darwin", sandboxPath: "/usr/bin/sandbox-exec" },
    { name: "Bubblewrap", platform: "linux", sandboxPath: "/usr/bin/bwrap" },
  ] as const)("under $name", ({ platform, sandboxPath }) => {
    it.runIf(process.platform === platform && existsSync(sandboxPath))(
      "a protection covering the credentials file or its folder makes the child's read fail",
      async () => {
        for (const covering of [undefined, "file", "folder"] as const) {
          const attempt = await prepared({
            platform,
            purpose: "probe",
            agentPlatformSignIn: true,
            sandboxPath,
            reader: true,
            ...(covering === undefined ? {} : { protect: covering }),
          });
          try {
            if (Result.isFailure(attempt.result)) throw new Error(attempt.result.failure.message);
            const run = spawnSync(
              attempt.result.success.command,
              [...attempt.result.success.args],
              {
                encoding: "utf8",
                timeout: 10_000,
              },
            );
            // The child really ran inside the sandbox: a confinement that
            // never started prints nothing and cannot pass as a denial.
            expect(run.stdout, `${covering ?? "unprotected"}: ${run.stderr}`).toContain(
              "SANDBOX-STARTED",
            );
            if (covering === undefined) {
              // The grant reaches a real child: the sandbox confines, so what
              // the protections below deny is confinement, not a missing file.
              expect(run.stdout).toContain(attempt.marker);
            } else {
              expect(run.stdout).not.toContain(attempt.marker);
            }
          } finally {
            applyProtectedFilesChoice(NO_PROTECTED_FILES_CHANGES);
          }
        }
      },
    );
  });

  it("a personal-sign-in or API-key launch gets no gcloud read", async () => {
    for (const signIn of [{}, { octantSignIn: true }] as const) {
      for (const launch of [{ strict: false }, { purpose: "probe" as const }]) {
        const { result } = await prepared({ ...launch, ...signIn });
        if (Result.isFailure(result)) throw new Error(result.failure.message);
        expect(gcloudAllows(seatbeltProfile(result.success))).toEqual([]);
      }
    }
  });
});

describe("ACP agents launch without Octant's sandbox in Work and Code outside Strict", () => {
  async function launchFor(input: {
    readonly mode: ThreadRoute;
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly strict?: boolean;
    readonly fullAccessSandbox?: boolean;
    readonly purpose?: "probe" | "session";
  }) {
    const target = fixture(antigravity);
    return Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile: antigravity,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: input.mode,
        executionPolicy: input.executionPolicy,
        ...(input.strict === undefined ? {} : { strict: input.strict }),
        ...(input.fullAccessSandbox === undefined
          ? {}
          : { fullAccessSandbox: input.fullAccessSandbox }),
        ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
        environment: { PATH: "/usr/bin" },
      }),
    ).then((launch) => ({ launch, binaryPath: target.binaryPath }));
  }

  it.each([
    ["work", "approval-gated"],
    ["code", "approval-gated"],
    ["code", "auto-accept-edits"],
  ] as const)(
    "starts %s at %s as the CLI itself, with no sandbox",
    async (mode, executionPolicy) => {
      const { launch, binaryPath } = await launchFor({ mode, executionPolicy, strict: false });
      expect(launch.command).toBe(binaryPath);
      expect(launch.args).toEqual(["acp", "--process-per-session", "--disable-telemetry"]);
    },
  );

  it("passes its own telemetry switch only while the launch keeps telemetry closed", () => {
    expect(
      antigravity.process.args({
        root: "/tmp/project",
        managedHome: "/tmp/managed",
        ownChannels: { telemetry: false, selfUpdate: false },
      }),
    ).toEqual(["acp", "--process-per-session", "--disable-telemetry"]);
    expect(
      antigravity.process.args({
        root: "/tmp/project",
        managedHome: "/tmp/managed",
        ownChannels: { telemetry: true, selfUpdate: false },
      }),
    ).toEqual(["acp", "--process-per-session"]);
  });

  it.each([
    ["under Strict", { mode: "code", executionPolicy: "approval-gated" }],
    ["in Chat", { mode: "chat", executionPolicy: "approval-gated", strict: false }],
    ["in Plan", { mode: "code", executionPolicy: "plan", strict: false }],
    [
      "at Full access that keeps the sandbox",
      { mode: "code", executionPolicy: "full-access", strict: false, fullAccessSandbox: true },
    ],
    [
      "for a readiness check",
      { mode: "code", executionPolicy: "approval-gated", strict: false, purpose: "probe" },
    ],
  ] as const)("keeps the sandbox %s", async (_label, input) => {
    const { launch, binaryPath } = await launchFor(input);
    expect(launch.command).not.toBe(binaryPath);
    expect(seatbeltProfile(launch)).toContain("login.keychain-db");
  });

  const ownSetup = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: true,
    projectCode: true,
  } as const;

  it("runs every profile without Octant's sandbox in Code outside Strict, unless its shell never asks", async () => {
    for (const profile of [...profiles, { ...kilo, shellWithoutRequest: true as const }]) {
      if (profile.refuses?.("code", "approval-gated") !== undefined) continue;
      const target = fixture(profile);
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
        }).prepare({
          profile,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode: "code",
          executionPolicy: "approval-gated",
          strict: false,
          nativeSetup: ownSetup,
          environment: { PATH: "/usr/bin" },
        }),
      );
      expect(launch.command === target.binaryPath, profile.displayName).toBe(
        profile.shellWithoutRequest !== true,
      );
    }
  });

  it("keeps the sandbox and its hold-backs in Code outside Strict when the person turned Kimi Code's own setup off", async () => {
    const target = fixture(kimi);
    const prepare = (nativeSetup?: ProviderNativeSetup) =>
      Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
        }).prepare({
          profile: kimi,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode: "code",
          executionPolicy: "approval-gated",
          strict: false,
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
          environment: { PATH: "/usr/bin" },
        }),
      );
    expect((await prepare(ownSetup)).command).toBe(target.binaryPath);
    const setupOff = await prepare();
    expect(setupOff.command).not.toBe(target.binaryPath);
    expect(seatbeltProfile(setupOff)).toContain(
      `(deny file-read* (subpath "${join(target.canonicalRoot, ".mcp.json")}"))`,
    );
  });
});

describe("ACP protocol version negotiation", () => {
  const initialized = (protocolVersion: number, name: string) => ({
    protocolVersion,
    agentCapabilities: {},
    agentInfo: { name, version: "1.5.12" },
  });

  it("accepts Google Antigravity reporting protocol version 1 or 2 under any name, and no other profile reporting 2", () => {
    expect(acpNegotiationAccepted(antigravity, initialized(1, "Antigravity ACP Server"))).toBe(
      true,
    );
    expect(acpNegotiationAccepted(antigravity, initialized(2, "Antigravity ACP Server"))).toBe(
      true,
    );
    expect(acpNegotiationAccepted(antigravity, initialized(3, "Antigravity ACP Server"))).toBe(
      false,
    );
    // Any agent name is accepted, as the CLI renamed itself between releases.
    expect(acpNegotiationAccepted(antigravity, initialized(2, "antigravity-acp"))).toBe(true);
    expect(acpNegotiationAccepted(gemini, initialized(2, gemini.process.agentName))).toBe(false);
  });
});

describe("System Keychain read for fx", () => {
  const systemKeychain = "/Library/Keychains/System.keychain";

  async function fxProfileText(
    profile: AcpProviderProfile,
    executionPolicy: ProviderExecutionPolicy,
  ) {
    const target = fixture(profile);
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy,
        environment: { PATH: "/usr/bin" },
      }),
    );
    return seatbeltProfile(launch);
  }

  it.each(["approval-gated", "auto-accept-edits"] as const)(
    "lets fx at %s read the System Keychain file after every built-in denial, and write no Keychain",
    async (executionPolicy) => {
      const lines = (await fxProfileText(fx, executionPolicy)).trimEnd().split("\n");
      const allow = `(allow file-read* (literal "${systemKeychain}"))`;
      // Only the server control-socket denial, which names no Keychain, follows it.
      const guard = SEATBELT_DENY_SERVER_CONTROL_SOCKETS.length;
      expect(lines.slice(-guard)).toEqual(SEATBELT_DENY_SERVER_CONTROL_SOCKETS);
      expect(lines).toContain(allow);
      expect(lines.lastIndexOf(allow)).toBeGreaterThan(
        lines.lastIndexOf('(deny file-read* (subpath "/Library/Keychains"))'),
      );
      expect(lines).toContain('(deny file-read* (subpath "/Library/Keychains"))');
      expect(
        lines.filter((line) => line.includes("Keychains/") && line.startsWith("(allow")),
      ).toEqual([allow]);
      expect(
        lines.some((line) => line.startsWith("(allow file-write") && line.includes("Keychains")),
      ).toBe(false);
    },
  );

  it.each(profiles.filter((profile) => profile.kind !== "fx"))(
    "gives $displayName no System Keychain read",
    async (profile) => {
      if (profile.refuses?.("code", "approval-gated") !== undefined) return;
      expect(await fxProfileText(profile, "approval-gated")).not.toContain("System.keychain");
    },
  );

  it("lets a process under the fx profile read the System Keychain file and nothing else of the Keychains", async () => {
    if (process.platform !== "darwin" || !existsSync(systemKeychain)) return;
    const target = fixture(fx);
    const launch = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: "/usr/bin/sandbox-exec",
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      }).prepare({
        profile: fx,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome: join(target.canonicalRoot, "managed-home"),
        mode: "code",
        executionPolicy: "approval-gated",
        environment: { PATH: "/usr/bin" },
      }),
    );
    const profile = seatbeltProfile(launch);
    const run = (...command: ReadonlyArray<string>) =>
      spawnSync("/usr/bin/sandbox-exec", ["-p", profile, "--", ...command], {
        encoding: "utf8",
      }).status;
    expect(run("/usr/bin/head", "-c", "4", systemKeychain)).toBe(0);
    expect(run("/bin/ls", "/Library/Keychains")).not.toBe(0);
    expect(run("/usr/bin/head", "-c", "1", "/var/db/SystemKey")).not.toBe(0);
    expect(run("/bin/ls", join(realpathSync(homedir()), "Library/Keychains"))).not.toBe(0);
    expect(run("/bin/sh", "-c", `: >> ${systemKeychain}`)).not.toBe(0);
  });
});

describe("an ACP agent's own telemetry and self-update", () => {
  it.each([
    [goose, "telemetry", "GOOSE_TELEMETRY_ENABLED", "false"],
    [qwen, "telemetry", "QWEN_USAGE_STATISTICS_ENABLED", "false"],
    [copilot, "selfUpdate", "COPILOT_AUTO_UPDATE", "false"],
    [cline, "selfUpdate", "CLINE_NO_AUTO_UPDATE", "1"],
  ] as const)(
    "closes $0.displayName's own %s by default and under Strict, and leaves it to the agent once the person turns that switch on outside Strict",
    (profile, channel, name, value) => {
      const closed = { telemetry: false, selfUpdate: false };
      const launch = (input: Parameters<typeof sanitizeAcpEnvironment>[2]) =>
        sanitizeAcpEnvironment(profile, { PATH: "/usr/bin" }, input)[name];
      const opened = { ...closed, [channel]: true };
      const otherOpened = { telemetry: true, selfUpdate: true, [channel]: false };

      expect(launch({ managedHome: "/x", strict: false })).toBe(value);
      expect(launch({ managedHome: "/x", strict: false, ownChannels: closed })).toBe(value);
      expect(launch({ managedHome: "/x", strict: false, ownChannels: otherOpened })).toBe(value);
      expect(launch({ managedHome: "/x", strict: false, ownChannels: opened })).toBeUndefined();
      expect(launch({ managedHome: "/x", strict: true, ownChannels: opened })).toBe(value);
      expect(launch({ managedHome: "/x", ownChannels: opened })).toBe(value);
    },
  );

  it("turns off GitHub Copilot's client telemetry on the releases that accept the switch, unless the launch opens provider telemetry", () => {
    const args = (version: string | undefined, telemetry: boolean | undefined) =>
      copilot.process.args({
        root: "/tmp/project",
        managedHome: "/tmp/managed",
        ...(version === undefined ? {} : { version }),
        ...(telemetry === undefined ? {} : { ownChannels: { telemetry, selfUpdate: false } }),
      });
    const guarded = ["--acp", "--disable-client-telemetry"];
    expect(args("1.0.100", undefined)).toEqual(guarded);
    expect(args("1.0.116", false)).toEqual(guarded);
    expect(args("1.0.116", true)).toEqual(["--acp"]);
    // A release before the option exists would refuse to start with it.
    expect(args("1.0.99", false)).toEqual(["--acp"]);
    expect(args(undefined, false)).toEqual(["--acp"]);
  });
});

describe("Mistral Vibe running as itself", () => {
  const everything = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: true,
    projectCode: true,
  } as const;
  const kept = [
    "VIBE_ENABLE_TELEMETRY",
    "VIBE_ENABLE_UPDATE_CHECKS",
    "VIBE_ENABLE_NOTIFICATIONS",
    "VIBE_VOICE_MODE_ENABLED",
    "VIBE_NARRATOR_ENABLED",
    "VIBE_TEST_DISABLE_KEYRING",
    "VIBE_ENABLED_AGENTS",
    "VIBE_DEFAULT_AGENT",
    "VIBE_AGENT_PATHS",
    "VIBE_INSTALLED_AGENTS",
    // A launch that names no Work or Code mode starts none of Vibe's own subagents.
    "VIBE_ENABLE_SUBAGENTS",
  ];

  it("keeps every guard for a session without the person's setup and releases only its own for one with it", () => {
    const locked = sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x" });
    expect(locked).toMatchObject(vibe.process.guards);

    const own = sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x", nativeSetup: everything });
    for (const name of [
      "VIBE_SKILL_PATHS",
      "VIBE_DISABLED_SKILLS",
      "VIBE_MCP_SERVERS",
      "VIBE_ENABLE_CONNECTORS",
      "VIBE_ENABLE_EXPERIMENTAL_HOOKS",
      "VIBE_TOOL_PATHS",
      "VIBE_EXPERIMENTAL_ENABLE_REGISTRY_SKILLS",
      "VIBE_DISABLED_TOOLS",
    ]) {
      expect(own, name).not.toHaveProperty(name);
    }
    for (const name of kept) expect(own[name], name).toBe(vibe.process.guards[name]);

    // Plan and Chat: skills only, so hooks, tool servers, and Project tools stay off.
    const readOnly = sanitizeAcpEnvironment(
      vibe,
      {},
      {
        managedHome: "/x",
        nativeSetup: { ...everything, toolServers: false, hooks: false, projectCode: false },
      },
    );
    expect(readOnly).not.toHaveProperty("VIBE_SKILL_PATHS");
    expect(readOnly.VIBE_MCP_SERVERS).toBe("[]");
    expect(readOnly.VIBE_ENABLE_EXPERIMENTAL_HOOKS).toBe("false");
    expect(readOnly.VIBE_TOOL_PATHS).toBe("[]");
  });

  it("keeps Vibe's own web search and fetch off unless the setup has web tools on", () => {
    const off = '["web_search","web_fetch"]';
    expect(sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x" }).VIBE_DISABLED_TOOLS).toBe(off);
    expect(
      sanitizeAcpEnvironment(
        vibe,
        {},
        {
          managedHome: "/x",
          executionPolicy: "full-access",
          mode: "code",
          nativeSetup: { ...everything, webTools: false },
        },
      ).VIBE_DISABLED_TOOLS,
    ).toBe(off);
    expect(
      sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x", nativeSetup: everything }),
    ).not.toHaveProperty("VIBE_DISABLED_TOOLS");
  });

  it("lets Vibe start its own subagents, as the person's own agents, in Work or Code at every level outside Plan", () => {
    expect(sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x" }).VIBE_ENABLE_SUBAGENTS).toBe(
      "false",
    );
    const agentGuards = ["VIBE_AGENT_PATHS", "VIBE_INSTALLED_AGENTS", "VIBE_ENABLED_AGENTS"];
    for (const [executionPolicy, mode, nativeSetup, subagents, ownAgents] of [
      ["full-access", "code", everything, true, true],
      ["full-access", "work", everything, true, true],
      ["full-access", "chat", everything, false, false],
      ["full-access", "code", { ...everything, subagents: false }, false, false],
      ["approval-gated", "code", everything, true, true],
      ["approval-gated", "work", everything, true, true],
      ["auto-accept-edits", "code", everything, true, true],
      ["plan", "code", everything, false, false],
      ["plan", "work", everything, false, false],
    ] as const) {
      const environment = sanitizeAcpEnvironment(
        vibe,
        {},
        { managedHome: "/x", executionPolicy, mode, nativeSetup },
      );
      expect(environment.VIBE_ENABLE_SUBAGENTS, `${executionPolicy} ${mode}`).toBe(
        subagents ? undefined : "false",
      );
      for (const name of agentGuards) {
        expect(environment[name], `${name} ${executionPolicy} ${mode}`).toBe(
          ownAgents ? undefined : vibe.process.guards[name],
        );
      }
    }
  });

  it("reads a trusted Project's own .vibe entries again only for a session that loads its code", async () => {
    const target = fixture(vibe);
    const managedHome = join(target.canonicalRoot, "managed-home");
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
    });
    const launch = (nativeSetup?: ProviderNativeSetup) =>
      Effect.runPromise(
        confinement.prepare({
          profile: vibe,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "approval-gated",
          environment: { PATH: "/usr/bin" },
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
    const projectConfig = join(target.canonicalRoot, ".vibe/config.toml");
    const denies = (args: ReadonlyArray<string>) =>
      args.some((arg) => arg.includes(`(deny file-read* (subpath "${projectConfig}"))`));
    expect(denies((await launch()).args)).toBe(true);
    expect(denies((await launch({ ...everything, projectCode: false })).args)).toBe(true);
    expect(denies((await launch(everything)).args)).toBe(false);
  });

  it("answers Reviewed's prompts with Vibe's own auto-approve mode in Code only", () => {
    expect(vibe.ownReviewer).toBe(true);
    expect(vibe.sessionMode("code", "approval-gated", true)).toBe("auto-approve");
    expect(vibe.sessionMode("code", "approval-gated", false)).toBe("ask");
    expect(vibe.sessionMode("work", "approval-gated", true)).toBe("ask");
    expect(vibe.sessionMode("chat", "approval-gated", true)).toBe("ask");
    expect(vibe.sessionMode("code", "plan", true)).toBe("plan");
    expect(kimi.ownReviewer).toBeUndefined();
  });
});

describe("ACP agents running as themselves", () => {
  const everything = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: true,
    projectCode: true,
  } as const;
  // What Plan and an untrusted Project carry: the person's skills, no Project code.
  const untrusted = { ...everything, toolServers: false, hooks: false, projectCode: false };

  it("holds each agent's Project entries until the Project is trusted for it, and the trust prompt names every one", () => {
    for (const profile of Object.values(acpProviderProfiles)) {
      const held = profile.process.forbiddenRootEntries ?? [];
      const release = profile.process.nativeSetup;
      // Google Antigravity holds nothing of a Project back, so it has nothing to release.
      if (profile.kind === "opencode" || profile.kind === "antigravity") continue;
      expect(release, profile.kind).toBeDefined();
      if (release === undefined) continue;
      const launch = { executionPolicy: "approval-gated" as const, mode: "code" as const };
      const named = new Set(projectCodeEntries(profile.kind).map((entry) => entry.path));
      expect(release(untrusted, launch).releasedRootEntries, profile.kind).toEqual([]);
      for (const entry of held) {
        expect(release(everything, launch).releasedRootEntries, profile.kind).toContain(entry);
        expect(named.has(entry), `${profile.kind} ${entry}`).toBe(true);
      }
    }
  });

  it("runs an agent on the person's own home in Work and Code outside Strict with their setup on, and on the managed home under Strict, with the setup off, or inside Octant's sandbox", () => {
    for (const profile of Object.values(acpProviderProfiles)) {
      if (profile.shellWithoutRequest === true) continue;
      // An agent whose sessions follow its home never leaves the managed one.
      if (profile.process.sessionsFollowHome === true) continue;
      const open = {
        profile,
        mode: "code",
        executionPolicy: "approval-gated",
        strict: false,
        nativeSetup: everything,
      } as const;
      expect(acpRunsOnOwnHome(open), profile.kind).toBe(true);
      expect(acpRunsOnOwnHome({ ...open, mode: "work", executionPolicy: "full-access" })).toBe(
        true,
      );
      expect(acpRunsOnOwnHome({ ...open, strict: true }), profile.kind).toBe(false);
      expect(
        acpRunsOnOwnHome({ profile, mode: "code", executionPolicy: "full-access" }),
        profile.kind,
      ).toBe(false);
      const { nativeSetup: _off, ...setupOff } = open;
      expect(acpRunsOnOwnHome(setupOff), profile.kind).toBe(false);
      expect(acpRunsOnOwnHome({ ...open, executionPolicy: "plan" }), profile.kind).toBe(false);
      expect(acpRunsOnOwnHome({ ...open, mode: "chat" }), profile.kind).toBe(false);
      expect(acpRunsOnOwnHome({ ...open, fullAccessSandbox: true }), profile.kind).toBe(false);
      expect(acpRunsOnOwnHome({ ...open, sandboxPolicySelected: true }), profile.kind).toBe(false);
      expect(acpRunsOnOwnHome({ ...open, purpose: "probe" }), profile.kind).toBe(false);
    }
  });

  it("leaves every agent a Project's instruction files to read with no setup at all, Strict and Plan included", () => {
    const instructionFiles = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "QWEN.md", "AGENT.md"];
    for (const profile of Object.values(acpProviderProfiles)) {
      for (const entry of profile.process.forbiddenRootEntries ?? []) {
        expect(instructionFiles, `${profile.kind} ${entry}`).not.toContain(entry);
      }
    }
    // Mistral Vibe reads its Project context unless a guard turns it off; none does.
    for (const executionPolicy of ["plan", "approval-gated"] as const) {
      expect(
        sanitizeAcpEnvironment(vibe, {}, { managedHome: "/x", executionPolicy, mode: "code" }),
      ).not.toHaveProperty("VIBE_INCLUDE_PROJECT_CONTEXT");
    }
  });

  it("starts an agent's own subagents at Guarded in Code and keeps them off in Plan and Chat", () => {
    const grokGuard = (
      executionPolicy: "approval-gated" | "plan",
      mode: "code" | "chat",
      nativeSetup: ProviderNativeSetup = everything,
    ) =>
      sanitizeAcpEnvironment(grok, {}, { managedHome: "/x", executionPolicy, mode, nativeSetup })
        .GROK_SUBAGENTS;
    expect(grokGuard("approval-gated", "code")).toBeUndefined();
    expect(grokGuard("plan", "code", untrusted)).toBe("0");
    expect(grokGuard("approval-gated", "chat")).toBe("0");
    expect(grokGuard("approval-gated", "code", { ...everything, subagents: false })).toBe("0");

    const devinConfig = (ownSubagents: boolean) =>
      JSON.parse(
        devin.process.managedFiles({
          managedHome: "/x",
          executionPolicy: "approval-gated",
          ownSubagents,
        })[0]?.content ?? "{}",
      ) as { readonly subagents_enabled: boolean };
    expect(devinConfig(true).subagents_enabled).toBe(true);
    expect(devinConfig(false).subagents_enabled).toBe(false);
  });

  it("keeps Goose's Project plugins and skills unreadable until the Project is trusted", async () => {
    const target = fixture(goose);
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
    });
    const launch = (nativeSetup?: ProviderNativeSetup) =>
      Effect.runPromise(
        confinement.prepare({
          profile: goose,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode: "code",
          executionPolicy: "approval-gated",
          environment: { PATH: "/usr/bin" },
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
    const plugins = join(target.canonicalRoot, ".agents/plugins");
    const denies = (args: ReadonlyArray<string>) =>
      args.some((arg) => arg.includes(`(deny file-read* (subpath "${plugins}"))`));
    expect(denies((await launch()).args)).toBe(true);
    expect(denies((await launch(untrusted)).args)).toBe(true);
    expect(denies((await launch(everything)).args)).toBe(false);
  });

  it("reads the person's own Kimi Code skills, servers and hooks with their setup, and none without it", async () => {
    const target = fixture(kimi);
    const hostDirectory = join(target.canonicalRoot, "host-auth");
    mkdirSync(hostDirectory, { recursive: true });
    const confinement = makeAcpConfinementLive({
      platform: "darwin",
      sandboxPath: target.sandboxPath,
      temporaryDirectory: join(target.canonicalRoot, "tmp"),
      hostAuthenticationPath: hostDirectory,
    });
    const launch = (nativeSetup?: ProviderNativeSetup) =>
      Effect.runPromise(
        confinement.prepare({
          profile: kimi,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome: join(target.canonicalRoot, "managed-home"),
          mode: "code",
          executionPolicy: "approval-gated",
          environment: { PATH: "/usr/bin" },
          ...(nativeSetup === undefined ? {} : { nativeSetup }),
        }),
      );
    const deniesHome = (args: ReadonlyArray<string>, entry: string) =>
      args.some((arg) => arg.includes(`${realpathSync(hostDirectory)}/${entry}"`));
    const locked = (await launch()).args;
    const own = (await launch(everything)).args;
    for (const entry of ["mcp.json", "skills", "plugins", "hooks", "AGENTS.md"]) {
      expect(deniesHome(locked, entry), entry).toBe(true);
      expect(deniesHome(own, entry), entry).toBe(false);
    }
    // Plan carries no hooks or servers, so those stay held while skills load.
    const plan = (await launch(untrusted)).args;
    expect(deniesHome(plan, "skills")).toBe(false);
    expect(deniesHome(plan, "hooks")).toBe(true);
    expect(deniesHome(plan, "mcp.json")).toBe(true);
  });
});

describe("ACP agents whose own sandbox cannot refuse other providers' sign-ins, under Strict", () => {
  const trustedProject = {
    subagents: false,
    webTools: false,
    skills: false,
    toolServers: false,
    hooks: false,
    projectCode: true,
  } as const;

  it.each([
    ["Gemini CLI", gemini],
    ["Qwen Code", qwen],
  ] as const)(
    "keeps %s inside Octant's profile under Strict, so another provider's sign-in stays unreadable",
    async (_name, profile) => {
      const target = fixture(profile);
      const managedHome = join(target.canonicalRoot, "managed-home");
      const confinement = makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: join(target.canonicalRoot, "host-auth"),
      });
      const launch = await Effect.runPromise(
        confinement.prepare({
          profile,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "approval-gated",
          nativeSetup: trustedProject,
          environment: { PATH: "/usr/bin" },
        }),
      );
      expect(launch.command).toBe(target.sandboxPath);
      const seatbelt = launch.args[1]!;
      expect(seatbelt).toContain(`(deny file-read* (subpath "${realpathSync(homedir())}"))`);
      expect(launch.environment.GEMINI_CLI_SYSTEM_SETTINGS_PATH).toBeUndefined();
      expect(launch.environment.QWEN_SANDBOX).toBeUndefined();
    },
  );
});

/**
 * Where each agent keeps a thread's sessions, worked out from a launch's
 * environment by the rule read for that agent (the source is named beside the
 * profile, or in Provider runtimes). An agent in `followHome` has no variable
 * of its own for the place, so it follows `HOME` or `XDG_DATA_HOME`.
 */
const sessionStores: Record<
  Exclude<AcpProviderProfile["kind"], "acp-agent">,
  (environment: NodeJS.ProcessEnv) => string | undefined
> = {
  opencode: (environment) => join(dataHome(environment), "opencode"),
  kilo: (environment) => join(dataHome(environment), "kilo"),
  devin: (environment) => join(dataHome(environment), "devin", "cli"),
  "mistral-vibe": (environment) => under(environment.VIBE_HOME, "logs", "session"),
  "kimi-code": (environment) => under(environment.KIMI_CODE_HOME, "sessions"),
  grok: (environment) => under(environment.GROK_HOME, "sessions"),
  goose: (environment) => join(dataHome(environment), "goose", "sessions"),
  glm: (environment) => environment.ACP_GLM_SESSION_DIR,
  gemini: (environment) => under(environment.GEMINI_CLI_HOME, ".gemini"),
  copilot: (environment) => under(environment.COPILOT_HOME, "session-state"),
  cline: (environment) => under(environment.CLINE_DATA_DIR, "sessions"),
  qwen: (environment) => under(environment.QWEN_RUNTIME_DIR ?? environment.QWEN_HOME, "projects"),
  fx: (environment) => under(environment.HOME, ".fx"),
  antigravity: (environment) => environment.GEMINI_HOME,
};
const followHome: ReadonlyArray<AcpProviderProfile["kind"]> = ["devin", "goose", "fx"];

function under(base: string | undefined, ...segments: ReadonlyArray<string>): string | undefined {
  return base === undefined ? undefined : join(base, ...segments);
}

function dataHome(environment: NodeJS.ProcessEnv): string {
  return environment.XDG_DATA_HOME ?? join(environment.HOME ?? "", ".local", "share");
}

describe("where an ACP thread's sessions live across its launches", () => {
  const everything = {
    subagents: true,
    webTools: true,
    skills: true,
    toolServers: true,
    hooks: true,
    projectCode: true,
  } as const;
  const storedProfiles = Object.values(acpProviderProfiles);

  /** One launch of a checkout thread, built as the process port builds it. */
  async function launch(
    profile: AcpProviderProfile,
    target: ReturnType<typeof fixture>,
    posture: { readonly strict?: false; readonly nativeSetup?: ProviderNativeSetup },
    forcedOwnHome = false,
  ) {
    const managedHome = join(target.canonicalRoot, "managed-home");
    const personHome = join(target.canonicalRoot, "person-home");
    const thread = { mode: "code", executionPolicy: "approval-gated", ...posture } as const;
    // The agent's own folder sits in the person's home where the profile
    // names it, so a store that follows the home meets it as on a real host.
    const hostAuthentication = profile.process.hostAuthentication;
    const hostAuth = join(
      personHome,
      hostAuthentication === undefined
        ? "none"
        : relative(homedir(), hostAuthentication.defaultPath),
    );
    mkdirSync(dirname(hostAuth), { recursive: true });
    if (hostAuthentication?.kind === "credential-file") {
      writeFileSync(hostAuth, "fixture-only\n", { mode: 0o600 });
    }
    const environment = sanitizeAcpEnvironment(
      profile,
      { PATH: "/usr/bin", HOME: personHome },
      {
        managedHome,
        ...thread,
        ...(forcedOwnHome || acpRunsOnOwnHome({ profile, ...thread }) ? { ownHome: true } : {}),
      },
    );
    const prepared = await Effect.runPromise(
      makeAcpConfinementLive({
        platform: "darwin",
        sandboxPath: target.sandboxPath,
        temporaryDirectory: join(target.canonicalRoot, "tmp"),
        hostAuthenticationPath: hostAuth,
      }).prepare({
        profile,
        binaryPath: target.binaryPath,
        root: target.canonicalRoot,
        managedHome,
        ...thread,
        environment,
      }),
    );
    return { prepared, managedHome, hostAuth };
  }

  it.each(storedProfiles)(
    "keeps $displayName's sessions in one place the sandbox opens for writing, whether a launch is confined or runs as the agent does on its own",
    async (profile) => {
      if (profile.kind === "acp-agent") throw new Error("an added agent has no stored profile");
      const store = sessionStores[profile.kind];
      const target = fixture(profile);
      // Under Strict, as in Plan and for every thread older than the own-home
      // rule, the launch is confined and on the managed home.
      const confined = await launch(profile, target, {});
      const open = await launch(profile, target, { strict: false, nativeSetup: everything });
      expect(confined.prepared.command).toBe(target.sandboxPath);
      expect(open.prepared.command).toBe(target.binaryPath);
      const place = store(confined.prepared.environment);
      expect(place).toBeDefined();
      expect(store(open.prepared.environment)).toBe(place);
      const seatbelt = confined.prepared.args[1]!;
      const writable = [confined.managedHome, confined.hostAuth].filter((folder) =>
        seatbelt.includes(`(allow file-write* (subpath "${folder}"))`),
      );
      expect(writable.some((folder) => place === folder || place?.startsWith(`${folder}/`))).toBe(
        true,
      );
    },
  );

  it.each(storedProfiles.filter((profile) => followHome.includes(profile.kind)))(
    "keeps $displayName on the managed home outside Strict, because its sessions would move with the home",
    async (profile) => {
      if (profile.kind === "acp-agent") throw new Error("an added agent has no stored profile");
      const store = sessionStores[profile.kind];
      const target = fixture(profile);
      const posture = { strict: false, nativeSetup: everything } as const;
      expect(profile.process.sessionsFollowHome).toBe(true);
      expect(
        acpRunsOnOwnHome({ profile, mode: "code", executionPolicy: "approval-gated", ...posture }),
      ).toBe(false);
      const open = await launch(profile, target, posture);
      expect(open.prepared.environment.HOME).toBe(open.managedHome);
      // What the flag prevents: on the person's home the same thread's
      // sessions would be looked for somewhere else.
      const moved = await launch(profile, target, posture, true);
      expect(store(moved.prepared.environment)).not.toBe(store(open.prepared.environment));
    },
  );

  it("runs every other agent on the person's own home outside Strict", () => {
    for (const profile of storedProfiles) {
      expect(profile.process.sessionsFollowHome === true, profile.kind).toBe(
        followHome.includes(profile.kind),
      );
    }
    const home = "/Users/test";
    for (const profile of storedProfiles.filter((each) => !followHome.includes(each.kind))) {
      const environment = sanitizeAcpEnvironment(
        profile,
        { PATH: "/usr/bin", HOME: home },
        { managedHome: "/private/tmp/octant-acp-home", strict: false, ownHome: true },
      );
      expect(environment.HOME, profile.kind).toBe(home);
    }
  });

  it("leaves an added agent's home variables as the person configured them on every launch", () => {
    const instance = decodeProviderInstance({
      id: "80000000-0000-4000-8000-0000000000d7",
      displayName: "My agent",
      driverKind: "acp-agent",
      configuration: {
        kind: "acp-agent",
        source: { kind: "local", command: "/opt/agent" },
        args: ["acp"],
        install: { executable: "/opt/agent", integrity: "local-command" },
        trusted: true,
      },
      enabled: true,
      environmentPolicy: "inherit-host",
      version: 1,
      createdAt: "2026-11-25T09:00:00.000Z",
      updatedAt: "2026-11-25T09:00:00.000Z",
    });
    if (instance.driverKind !== "acp-agent") throw new Error("not an added agent");
    // Only a registry entry carries variables; the profile hands them on as given.
    const added = addedAcpAgentProfile(instance);
    const profile = {
      ...added,
      process: {
        ...added.process,
        environment: () => ({ XDG_DATA_HOME: "/Users/test/agent-data" }),
      },
    };
    expect(added.process.sessionsFollowHome).toBe(true);
    const thread = {
      profile,
      mode: "code",
      executionPolicy: "approval-gated",
      strict: false,
      nativeSetup: everything,
    } as const;
    expect(acpRunsOnOwnHome(thread)).toBe(false);
    expect(acpRunsOnOwnHome({ ...thread, executionPolicy: "full-access" })).toBe(false);
    const host = { PATH: "/usr/bin", HOME: "/Users/test" };
    const open = sanitizeAcpEnvironment(profile, host, {
      managedHome: "/private/tmp/octant-acp-home",
      strict: false,
      ...(acpRunsOnOwnHome(thread) ? { ownHome: true } : {}),
    });
    const strict = sanitizeAcpEnvironment(profile, host, {
      managedHome: "/private/tmp/octant-acp-home",
    });
    expect(open.XDG_DATA_HOME).toBe("/Users/test/agent-data");
    expect(strict.XDG_DATA_HOME).toBe("/Users/test/agent-data");
    expect(open.HOME).toBe(strict.HOME);
  });
});

describe("Grok Build 2.0 unified profile", () => {
  it("parses 2.0 unified version lines and verifies both 1.x and 2.0 initialize payloads", () => {
    const version = grok.process.versionPattern.exec(
      "grok 2.0.31 (6601fc1d2a9d, public 1.0.122) [unified]\n",
    );
    expect(version?.slice(1, 4)).toEqual(["2", "0", "31"]);
    expect(
      grok.process.versionPattern.exec("grok 2.1.0 (deadbeef) [unified-alpha]\n")?.slice(1, 4),
    ).toEqual(["2", "1", "0"]);

    expect(
      grok.process.verifyAgentInfo?.({
        protocolVersion: 1,
        agentCapabilities: {},
        _meta: { grokShell: true },
      }),
    ).toBe(true);
    expect(
      grok.process.verifyAgentInfo?.({
        protocolVersion: 1,
        agentCapabilities: { _meta: { "x.ai/fs_notify": true } },
        authMethods: [{ id: "grok.com" }],
        _meta: { grokShell: false, agentVersion: "2.0.31" },
      }),
    ).toBe(true);
    expect(
      grok.process.verifyAgentInfo?.({
        protocolVersion: 1,
        agentCapabilities: {},
        _meta: { grokShell: false },
      }),
    ).toBe(false);
    expect(
      grok.process.verifyAgentInfo?.({
        protocolVersion: 1,
        agentCapabilities: { _meta: { "x.ai/fs_notify": true } },
        _meta: {},
      }),
    ).toBe(false);
  });

  it("holds external compatibility loaders behind nativeSetup while keeping CLAUDE.md enabled", () => {
    const strictEnv = sanitizeAcpEnvironment(
      grok,
      {},
      { managedHome: "/x", executionPolicy: "approval-gated", mode: "code" },
    );
    expect(strictEnv.GROK_CLAUDE_SKILLS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CLAUDE_MCPS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CLAUDE_HOOKS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CURSOR_SKILLS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CURSOR_MCPS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CURSOR_HOOKS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CURSOR_AGENTS_ENABLED).toBe("0");
    expect(strictEnv.GROK_CURSOR_PROJECT_POLICY).toBe("0");
    expect(strictEnv.GROK_CAMPAIGNS).toBe("0");
    expect(strictEnv.GROK_SHARED_DAEMON).toBe("0");
    // GROK_CLAUDE_AGENTS_ENABLED scans CLAUDE.md project instructions and must never be blocked.
    expect(strictEnv.GROK_CLAUDE_AGENTS_ENABLED).toBeUndefined();

    // Legacy 1.x keeps remote_fetch suppressed; 2.0+ leaves it enabled for hosted catalog discovery.
    const legacyOverlay = JSON.parse(
      sanitizeAcpEnvironment(grok, {}, { managedHome: "/x", version: "1.0.104" }).GROK_CONFIG ??
        "{}",
    ) as { readonly features?: Record<string, unknown> };
    expect(legacyOverlay.features?.remote_fetch).toBe(false);
    const unifiedOverlay = JSON.parse(
      sanitizeAcpEnvironment(grok, {}, { managedHome: "/x", version: "2.0.31" }).GROK_CONFIG ??
        "{}",
    ) as { readonly features?: Record<string, unknown> };
    expect(unifiedOverlay.features?.remote_fetch).toBeUndefined();

    const setupEnv = sanitizeAcpEnvironment(
      grok,
      {},
      {
        managedHome: "/x",
        executionPolicy: "approval-gated",
        mode: "code",
        nativeSetup: {
          subagents: true,
          webTools: true,
          skills: true,
          toolServers: true,
          hooks: true,
          projectCode: true,
        },
      },
    );
    expect(setupEnv.GROK_CLAUDE_SKILLS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CURSOR_SKILLS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CLAUDE_MCPS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CURSOR_MCPS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CLAUDE_HOOKS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CURSOR_HOOKS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CURSOR_AGENTS_ENABLED).toBeUndefined();
    expect(setupEnv.GROK_CURSOR_PROJECT_POLICY).toBeUndefined();
    expect(setupEnv.GROK_SUBAGENTS).toBeUndefined();
    expect(setupEnv.GROK_CAMPAIGNS).toBe("0");
    expect(setupEnv.GROK_SHARED_DAEMON).toBe("0");
  });

  it("strips Grok and Cursor credential variables from isolated Grok Build launches even outside Strict", () => {
    const isolated = accountAcpProfile("grok", "isolated-account");
    const env = sanitizeAcpEnvironment(
      isolated,
      {
        PATH: "/usr/bin:/bin",
        XAI_API_KEY: "xai-key",
        GROK_API_KEY: "grok-key",
        GROK_CODE_XAI_API_KEY: "legacy-xai-key",
        CURSOR_API_KEY: "cursor-key",
        CURSOR_AUTH_TOKEN: "cursor-token",
        GROK_AUTH: "grok-auth",
        GROK_AUTH_PATH: "/other/auth.json",
        GROK_HOME: "/other/.grok",
      },
      { managedHome: "/accounts/grok-isolated", strict: false },
    );
    expect(env.GROK_HOME).toBe("/accounts/grok-isolated/.grok");
    expect(env.XAI_API_KEY).toBeUndefined();
    expect(env.GROK_API_KEY).toBeUndefined();
    expect(env.GROK_CODE_XAI_API_KEY).toBeUndefined();
    expect(env.CURSOR_API_KEY).toBeUndefined();
    expect(env.CURSOR_AUTH_TOKEN).toBeUndefined();
    expect(env.GROK_AUTH).toBeUndefined();
    expect(env.GROK_AUTH_PATH).toBeUndefined();
  });

  it("gates bundled daemon Seatbelt rules to 2.0+, locks runtime read-only, pins literal node paths, and denies peer sockets", async () => {
    const target = fixture(grok);
    const grokHome = join(target.canonicalRoot, 'grok home (a "b" [c] $1)');
    const validHash = "74a33910499885a4a4f4cc61a51a9c525be1cf18bf62b0626b84cffd78925383";
    const validNode = join(grokHome, "runtime", validHash, "node", "bin", "node");
    mkdirSync(dirname(validNode), { recursive: true });
    writeFileSync(validNode, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

    // A symlinked runtime binary must never be admitted into the exec allowlist.
    const outsideBinary = join(target.canonicalRoot, "outside-binary");
    writeFileSync(outsideBinary, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const symlinkHash = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const symlinkNode = join(grokHome, "runtime", symlinkHash, "node", "bin", "node");
    mkdirSync(dirname(symlinkNode), { recursive: true });
    symlinkSync(outsideBinary, symlinkNode);

    // Pre-existing peer daemon and leader sockets must be explicitly denied.
    const agentHost = join(grokHome, "agent-host");
    mkdirSync(agentHost, { recursive: true });
    const peerDaemonSock = join(agentHost, "daemon-140.sock");
    const peerLeaderSock = join(grokHome, "leader.sock");
    writeFileSync(peerDaemonSock, "");
    writeFileSync(peerLeaderSock, "");

    const managedHome = join(target.canonicalRoot, "managed-home");
    const prepareWith = (version: string, proxied: boolean) =>
      Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: grokHome,
        }).prepare({
          profile: grok,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "plan",
          version,
          environment: {},
          ...(proxied
            ? {
                network: {
                  endpoint: { kind: "loopback" as const, port: 47001 },
                  environment: { HTTPS_PROXY: "http://127.0.0.1:47001" },
                },
              }
            : {}),
        }),
      );

    // Legacy 1.x receives zero fork/exec bundled-daemon exceptions (the fixture
    // binary itself is a #!/bin/sh script, so /bin/sh appears as its shebang
    // interpreter, while /bin/bash, /bin/dash, fork, and runtime node stay off).
    const legacy = await prepareWith("1.0.104", false);
    const legacyProfile = seatbeltProfile(legacy);
    expect(legacyProfile).not.toContain("(allow process-fork)");
    expect(legacyProfile).not.toContain('"/bin/bash"');
    expect(legacyProfile).not.toContain('"/bin/dash"');
    expect(legacyProfile).not.toContain(validHash);

    // Grok 2.0.31 gets exact literal node path, read-only runtime, peer socket denials, and scoped proxied unix sockets.
    const unified = await prepareWith("2.0.31", true);
    const unifiedProfile = seatbeltProfile(unified);
    expect(unifiedProfile).toContain("(allow process-fork)");
    expect(unifiedProfile).not.toContain("(allow process-exec)");
    expect(unifiedProfile).not.toContain("(allow process-exec (regex");
    expect(unifiedProfile).toContain(validHash);
    expect(unifiedProfile).not.toContain(symlinkHash);
    expect(unifiedProfile).not.toContain("outside-binary");
    expect(unifiedProfile).toContain('(deny file-write* (subpath "');
    expect(unifiedProfile).toContain('/runtime"))');
    expect(unifiedProfile).toContain('/bin"))');
    expect(unifiedProfile).toContain('/downloads"))');
    expect(unifiedProfile).toContain('(deny file-write-unlink (literal "');
    expect(unifiedProfile).toContain('/agent-host"))');
    expect(unifiedProfile).toContain("daemon-140.sock");
    expect(unifiedProfile).toContain("leader.sock");
    expect(unifiedProfile).toContain('(allow network-bind (local unix-socket (subpath "');
    expect(unifiedProfile).toContain('/agent-host")))');
  });

  it.skipIf(process.platform !== "darwin")(
    "enforces read-only runtime, bin, downloads, blocks agent-host rename, and blocks planted executables under real macOS sandbox-exec",
    async () => {
      const target = fixture(grok);
      const grokHome = join(target.canonicalRoot, "grok-home");
      const validHash = "74a33910499885a4a4f4cc61a51a9c525be1cf18bf62b0626b84cffd78925383";
      const validNode = join(grokHome, "runtime", validHash, "node", "bin", "node");
      mkdirSync(dirname(validNode), { recursive: true });
      writeFileSync(validNode, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      mkdirSync(join(grokHome, "bin"), { recursive: true });
      writeFileSync(join(grokHome, "bin", "grok"), "orig", { mode: 0o755 });
      mkdirSync(join(grokHome, "downloads"), { recursive: true });
      writeFileSync(join(grokHome, "downloads", "agent"), "orig", { mode: 0o755 });
      mkdirSync(join(grokHome, "agent-host"), { recursive: true });
      writeFileSync(join(grokHome, "agent-host", "daemon-1.sock"), "");

      const managedHome = join(target.canonicalRoot, "managed-home");
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: "/usr/bin/sandbox-exec",
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
          hostAuthenticationPath: grokHome,
        }).prepare({
          profile: grok,
          binaryPath: target.binaryPath,
          root: target.canonicalRoot,
          managedHome,
          mode: "code",
          executionPolicy: "plan",
          version: "2.0.31",
          environment: {},
        }),
      );

      const profile = seatbeltProfile(launch);
      // Run in-process JS operations under the real generated profile (adding
      // exec only for the test runner binary itself) so every denied write and
      // rename is proven to fail due to the Seatbelt filesystem rules rather
      // than a denied external `/bin/mv` or `/bin/mkdir` exec.
      const runnerExec = realpathSync(process.execPath);
      const inProcessProfile = `${profile}\n(allow process-exec (literal "${runnerExec}"))\n`;
      mkdirSync(join(grokHome, "ok-dir"), { recursive: true });
      const plantTarget = join(grokHome, "runtime", "deadbeefdeadbeef", "node", "bin", "node");
      const newFileInsideAgentHost = join(grokHome, "agent-host", "own-marker");
      const probeScript = `
        const fs = require("node:fs");
        const path = require("node:path");
        const attempt = (fn) => {
          try { fn(); return "ok"; } catch (e) { return e.code || "err"; }
        };
        const out = {
          positiveRename: attempt(() => fs.renameSync(${JSON.stringify(join(grokHome, "ok-dir"))}, ${JSON.stringify(join(grokHome, "ok-dir-renamed"))})),
          plantRuntime: attempt(() => fs.mkdirSync(${JSON.stringify(dirname(plantTarget))}, { recursive: true })),
          overwriteBin: attempt(() => fs.writeFileSync(${JSON.stringify(join(grokHome, "bin", "grok"))}, "pwn")),
          overwriteDownloads: attempt(() => fs.writeFileSync(${JSON.stringify(join(grokHome, "downloads", "agent"))}, "pwn")),
          renameAgentHost: attempt(() => fs.renameSync(${JSON.stringify(join(grokHome, "agent-host"))}, ${JSON.stringify(join(grokHome, "ah2"))})),
          writeInsideAgentHost: attempt(() => fs.writeFileSync(${JSON.stringify(newFileInsideAgentHost)}, "ok")),
        };
        process.stdout.write(JSON.stringify(out));
      `;
      const fsCheck = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-p", inProcessProfile, "--", runnerExec, "-e", probeScript],
        { encoding: "utf8" },
      );
      expect(fsCheck.status).toBe(0);
      expect(JSON.parse(fsCheck.stdout)).toEqual({
        positiveRename: "ok",
        plantRuntime: "EPERM",
        overwriteBin: "EPERM",
        overwriteDownloads: "EPERM",
        renameAgentHost: "EPERM",
        writeInsideAgentHost: "ok",
      });
      expect(existsSync(join(grokHome, "ok-dir-renamed"))).toBe(true);
      expect(existsSync(plantTarget)).toBe(false);
      expect(readFileSync(join(grokHome, "bin", "grok"), "utf8")).toBe("orig");
      expect(readFileSync(join(grokHome, "downloads", "agent"), "utf8")).toBe("orig");
      expect(existsSync(join(grokHome, "agent-host"))).toBe(true);
      expect(existsSync(join(grokHome, "ah2"))).toBe(false);
      expect(existsSync(newFileInsideAgentHost)).toBe(true);

      // Executing an arbitrary host binary outside the allowlist is hard-denied.
      const execAttempt = spawnSync(
        "/usr/bin/sandbox-exec",
        ["-p", profile, "--", "/bin/sh", "-c", "/usr/bin/true"],
        { encoding: "utf8" },
      );
      expect(execAttempt.status).not.toBe(0);
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "keeps shared ~/.grok unreadable and pins managedHome from moves on isolated Grok 2.0 accounts",
    async () => {
      const target = fixture(grok);
      const fakeSharedGrok = join(target.canonicalRoot, "fake-home", ".grok");
      const fakeDownloads = join(fakeSharedGrok, "downloads");
      const fakeBin = join(fakeSharedGrok, "bin");
      const fakeLocalBin = join(target.canonicalRoot, "fake-home", ".local", "bin");
      mkdirSync(fakeDownloads, { recursive: true });
      mkdirSync(fakeBin, { recursive: true });
      mkdirSync(fakeLocalBin, { recursive: true });
      writeFileSync(join(fakeSharedGrok, "auth.json"), '{"secret":"shared"}', { mode: 0o600 });
      const realBin = join(fakeDownloads, "agent-host-2.0.31");
      writeFileSync(realBin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const link1 = join(fakeBin, "grok");
      const link0 = join(fakeLocalBin, "grok");
      symlinkSync(realBin, link1);
      symlinkSync(link1, link0);

      const isolatedManagedHome = join(target.canonicalRoot, "isolated-account");
      const isolatedGrokHome = join(isolatedManagedHome, ".grok");
      const hash = "74a33910499885a4a4f4cc61a51a9c525be1cf18bf62b0626b84cffd78925383";
      const nodePath = join(isolatedGrokHome, "runtime", hash, "node", "bin", "node");
      mkdirSync(dirname(nodePath), { recursive: true });
      writeFileSync(nodePath, "#!/bin/sh\nexit 0\n", { mode: 0o755 });

      const isolatedProfile = accountAcpProfile("grok", "isolated-account");
      const launch = await Effect.runPromise(
        makeAcpConfinementLive({
          platform: "darwin",
          sandboxPath: target.sandboxPath,
          temporaryDirectory: join(target.canonicalRoot, "tmp"),
        }).prepare({
          profile: isolatedProfile,
          binaryPath: link0,
          root: target.canonicalRoot,
          managedHome: isolatedManagedHome,
          mode: "code",
          executionPolicy: "approval-gated",
          version: "2.0.31",
          environment: { GROK_HOME: isolatedGrokHome },
        }),
      );
      const profile = seatbeltProfile(launch);
      expect(profile).not.toContain(`(allow file-read* (subpath "${fakeSharedGrok}"))`);
      expect(profile).toContain(`(allow file-read* (subpath "${fakeDownloads}"))`);
      expect(profile).toContain(`(allow file-read* (subpath "${fakeBin}"))`);
      expect(profile).toContain(`(deny file-write-unlink (literal "${isolatedManagedHome}"))`);
    },
  );

  it.skipIf(process.platform !== "darwin")(
    "unpacks Grok runtime across a multi-hop symlink chain into an empty isolated home and fails on non-zero, timeout, or empty unpack",
    async () => {
      const target = fixture(grok);
      const downloadsDir = join(target.canonicalRoot, "install-root", "downloads");
      const binDir = join(target.canonicalRoot, "install-root", "bin");
      const localBinDir = join(target.canonicalRoot, "local-bin");
      mkdirSync(downloadsDir, { recursive: true });
      mkdirSync(binDir, { recursive: true });
      mkdirSync(localBinDir, { recursive: true });

      const hash = "1111111111111111111111111111111111111111111111111111111111111111";
      const realBinary = join(downloadsDir, "agent-host-2.0.31");
      // Uses the current JS runtime directly (no /bin/sh dispatch, no fork/exec)
      // to simulate Grok 2.0 unpacking its runtime during offline `initialize`.
      writeFileSync(
        realBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
const nodePath = path.join(process.env.GROK_HOME, "runtime", ${JSON.stringify(hash)}, "node", "bin", "node");
fs.mkdirSync(path.dirname(nodePath), { recursive: true });
fs.writeFileSync(nodePath, "#!/bin/sh\\nexit 0\\n", { mode: 0o755 });
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
`,
        { mode: 0o755 },
      );
      const hop1 = join(binDir, "grok");
      const hop0 = join(localBinDir, "grok");
      symlinkSync(realBinary, hop1);
      symlinkSync(hop1, hop0);

      const isolatedHome = join(target.canonicalRoot, "empty-isolated", ".grok");
      await Effect.runPromise(
        ensureGrokRuntimeUnpacked({
          binaryPath: hop0,
          profileHome: isolatedHome,
          inheritedEnvironment: { PATH: "/usr/bin:/bin" },
          createProfileHome: true,
        }),
      );
      expect(existsSync(join(isolatedHome, "runtime", hash, "node", "bin", "node"))).toBe(true);

      // 1) Non-zero exit before initialize fails visibly.
      const failingBinary = join(downloadsDir, "broken-grok");
      writeFileSync(failingBinary, `#!${process.execPath}\nprocess.exit(71);\n`, { mode: 0o755 });
      const failingLink = join(localBinDir, "broken-grok");
      symlinkSync(failingBinary, failingLink);
      await expect(
        failureOf(
          ensureGrokRuntimeUnpacked({
            binaryPath: failingLink,
            profileHome: join(target.canonicalRoot, "failed-isolated", ".grok"),
            inheritedEnvironment: { PATH: "/usr/bin:/bin" },
            createProfileHome: true,
          }),
        ),
      ).resolves.toMatchObject({ category: "unavailable" });

      // 2) Timeout / signal termination without unpacking fails visibly.
      const hangingBinary = join(downloadsDir, "hanging-grok");
      writeFileSync(hangingBinary, `#!${process.execPath}\nsetTimeout(() => {}, 10_000);\n`, {
        mode: 0o755,
      });
      await expect(
        failureOf(
          ensureGrokRuntimeUnpacked({
            binaryPath: hangingBinary,
            profileHome: join(target.canonicalRoot, "timeout-isolated", ".grok"),
            inheritedEnvironment: { PATH: "/usr/bin:/bin" },
            createProfileHome: true,
            timeoutMs: 150,
          }),
        ),
      ).resolves.toMatchObject({ category: "unavailable" });

      // 3) Clean exit 0 without producing a verified runtime fails visibly.
      const noopBinary = join(downloadsDir, "noop-grok");
      writeFileSync(
        noopBinary,
        `#!${process.execPath}\nprocess.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");\n`,
        { mode: 0o755 },
      );
      await expect(
        failureOf(
          ensureGrokRuntimeUnpacked({
            binaryPath: noopBinary,
            profileHome: join(target.canonicalRoot, "noop-isolated", ".grok"),
            inheritedEnvironment: { PATH: "/usr/bin:/bin" },
            createProfileHome: true,
          }),
        ),
      ).resolves.toMatchObject({ category: "unavailable" });

      // 4) Deleting a cached runtime evicts the cache entry and re-unpacks.
      rmSync(join(isolatedHome, "runtime"), { recursive: true, force: true });
      expect(existsSync(join(isolatedHome, "runtime", hash, "node", "bin", "node"))).toBe(false);
      await Effect.runPromise(
        ensureGrokRuntimeUnpacked({
          binaryPath: hop0,
          profileHome: isolatedHome,
          inheritedEnvironment: { PATH: "/usr/bin:/bin" },
          createProfileHome: true,
        }),
      );
      expect(existsSync(join(isolatedHome, "runtime", hash, "node", "bin", "node"))).toBe(true);
    },
    15_000,
  );

  it.skipIf(process.platform !== "darwin")(
    "rejects failed upgrade unpacks even with an older verified runtime on disk and retries uncached attempts",
    async () => {
      const target = fixture(grok);
      const downloadsDir = join(target.canonicalRoot, "upgrade-downloads");
      mkdirSync(downloadsDir, { recursive: true });
      const upgradeHome = join(target.canonicalRoot, "upgrade-isolated", ".grok");
      const oldHashDir = join(upgradeHome, "runtime", "b".repeat(64));
      const oldNode = join(oldHashDir, "node", "bin", "node");
      mkdirSync(dirname(oldNode), { recursive: true });
      writeFileSync(oldNode, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
      const oldTime = new Date(Date.now() - 60_000);
      utimesSync(oldNode, oldTime, oldTime);
      utimesSync(oldHashDir, oldTime, oldTime);

      const upgradeCrashBinary = join(downloadsDir, "upgrade-crash-grok");
      writeFileSync(
        upgradeCrashBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(process.env.GROK_HOME, "crash-attempts.txt"), "x");
process.exit(71);
`,
        { mode: 0o755 },
      );
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(
          failureOf(
            ensureGrokRuntimeUnpacked({
              binaryPath: upgradeCrashBinary,
              profileHome: upgradeHome,
              inheritedEnvironment: { PATH: "/usr/bin:/bin" },
              createProfileHome: false,
            }),
          ),
        ).resolves.toMatchObject({ category: "unavailable" });
      }
      expect(readFileSync(join(upgradeHome, "crash-attempts.txt"), "utf8")).toBe("xx");

      const upgradeTimeoutBinary = join(downloadsDir, "upgrade-timeout-grok");
      writeFileSync(
        upgradeTimeoutBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(process.env.GROK_HOME, "timeout-attempts.txt"), "x");
setTimeout(() => {}, 10_000);
`,
        { mode: 0o755 },
      );
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(
          failureOf(
            ensureGrokRuntimeUnpacked({
              binaryPath: upgradeTimeoutBinary,
              profileHome: upgradeHome,
              inheritedEnvironment: { PATH: "/usr/bin:/bin" },
              createProfileHome: false,
              timeoutMs: 800,
            }),
          ),
        ).resolves.toMatchObject({ category: "unavailable" });
      }
      expect(readFileSync(join(upgradeHome, "timeout-attempts.txt"), "utf8")).toBe("xx");

      const upgradeErrorBinary = join(downloadsDir, "upgrade-error-grok");
      writeFileSync(
        upgradeErrorBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(process.env.GROK_HOME, "error-attempts.txt"), "x");
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32603, message: "unpack failed" } }) + "\\n");
`,
        { mode: 0o755 },
      );
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(
          failureOf(
            ensureGrokRuntimeUnpacked({
              binaryPath: upgradeErrorBinary,
              profileHome: upgradeHome,
              inheritedEnvironment: { PATH: "/usr/bin:/bin" },
              createProfileHome: false,
            }),
          ),
        ).resolves.toMatchObject({ category: "unavailable" });
      }
      expect(readFileSync(join(upgradeHome, "error-attempts.txt"), "utf8")).toBe("xx");

      const upgradeReuseBinary = join(downloadsDir, "upgrade-reuse-grok");
      writeFileSync(
        upgradeReuseBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(process.env.GROK_HOME, "reuse-attempts.txt"), "x");
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
`,
        { mode: 0o755 },
      );
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await Effect.runPromise(
          ensureGrokRuntimeUnpacked({
            binaryPath: upgradeReuseBinary,
            profileHome: upgradeHome,
            inheritedEnvironment: { PATH: "/usr/bin:/bin" },
            createProfileHome: false,
          }),
        );
      }
      expect(readFileSync(join(upgradeHome, "reuse-attempts.txt"), "utf8")).toBe("x");

      // Deleting only the newly unpacked runtime while the older runtime stays must still re-unpack.
      const newHash = "c".repeat(64);
      const upgradeNewBinary = join(downloadsDir, "upgrade-new-grok");
      writeFileSync(
        upgradeNewBinary,
        `#!${process.execPath}
const fs = require("node:fs");
const path = require("node:path");
fs.appendFileSync(path.join(process.env.GROK_HOME, "new-attempts.txt"), "x");
const nodePath = path.join(process.env.GROK_HOME, "runtime", ${JSON.stringify(newHash)}, "node", "bin", "node");
fs.mkdirSync(path.dirname(nodePath), { recursive: true });
fs.writeFileSync(nodePath, "#!/bin/sh\\nexit 0\\n", { mode: 0o755 });
process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { protocolVersion: 1, agentCapabilities: {} } }) + "\\n");
`,
        { mode: 0o755 },
      );
      await Effect.runPromise(
        ensureGrokRuntimeUnpacked({
          binaryPath: upgradeNewBinary,
          profileHome: upgradeHome,
          inheritedEnvironment: { PATH: "/usr/bin:/bin" },
          createProfileHome: false,
        }),
      );
      const newNode = join(upgradeHome, "runtime", newHash, "node", "bin", "node");
      expect(existsSync(newNode)).toBe(true);
      rmSync(join(upgradeHome, "runtime", newHash), { recursive: true, force: true });
      expect(existsSync(oldNode)).toBe(true);
      expect(existsSync(newNode)).toBe(false);
      await Effect.runPromise(
        ensureGrokRuntimeUnpacked({
          binaryPath: upgradeNewBinary,
          profileHome: upgradeHome,
          inheritedEnvironment: { PATH: "/usr/bin:/bin" },
          createProfileHome: false,
        }),
      );
      expect(existsSync(newNode)).toBe(true);
      expect(readFileSync(join(upgradeHome, "new-attempts.txt"), "utf8")).toBe("xx");
    },
    15_000,
  );
});
