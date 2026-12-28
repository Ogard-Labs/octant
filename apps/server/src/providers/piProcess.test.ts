import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { ProviderExecutionPolicy, ProviderToolDefinition } from "@octant/contracts";
import { Effect } from "effect";
import { openSqlite } from "../persistence/sqlitePort";
import {
  WINDOWS_KEPT_SANDBOX_REFUSAL,
  WINDOWS_STRICT_FOLDERLESS_REFUSAL,
  WINDOWS_STRICT_REFUSAL,
  windowsStrictRuntimeRefusal,
} from "@octant/domain/guardrail-policy";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PREPARED_COMPACTION_HANDOFF,
  READ_ROOTS_CHECK,
  makePiConfinementLive,
  makePiProcessLive,
  piArguments,
  piManagedRelease,
  piRunsOnOwnHome,
  piExtensionSource,
  piProcessEnvironment,
  sanitizePiEnvironment,
  type PiConfinementPort,
} from "./piProcess";
import {
  seatbeltAllowRule,
  seatbeltDenyRule,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import { configureSecretGuardLocations } from "../process/secretGuard";

/**
 * These cases assert credential wiring and lifecycle, not the profile. The live
 * builder refuses on a host with no sandbox runtime — Linux CI has no
 * bubblewrap — so the version launch is prepared with confinement passed
 * straight through.
 */
const passthroughVersionProbeConfinement: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

const roots: string[] = [];

function fixture() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-pi-")));
  roots.push(base);
  const root = join(base, "project");
  const home = join(base, "managed");
  const binary = join(base, "pi");
  const auth = join(base, "auth.json");
  const models = join(base, "models.json");
  const sandbox = join(base, "sandbox-exec");
  const bwrap = join(base, "bwrap");
  mkdirSync(root);
  writeFileSync(binary, "#!/bin/sh\n", { mode: 0o700 });
  writeFileSync(sandbox, "#!/bin/sh\n", { mode: 0o700 });
  writeFileSync(bwrap, '#!/bin/sh\nexec "$@"\n', { mode: 0o700 });
  writeFileSync(auth, "private", { mode: 0o600 });
  writeFileSync(models, '{"providers":[]}', { mode: 0o600 });
  chmodSync(binary, 0o700);
  return { base, root, home, binary, auth, models, sandbox, bwrap };
}

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(roots.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

describe("Pi process boundary", () => {
  it("prepends the binary directory and approved home bins so env-shebang runtimes resolve", () => {
    const environment = piProcessEnvironment(
      "/Users/test/lib/node_modules/pkg/dist/cli.js",
      { HOME: "/Users/test", PATH: ["/usr/bin", "/bin"].join(delimiter) },
      "/tmp/pi-home",
    );

    expect(environment.PATH).toBe(
      [
        "/Users/test/lib/node_modules/pkg/dist",
        "/Users/test/.local/bin",
        "/Users/test/.bun/bin",
        "/Users/test/.kimi-code/bin",
        "/Users/test/.grok/bin",
        "/usr/bin",
        "/bin",
      ].join(delimiter),
    );
  });

  it("keeps Plan on the selected tools and picks up a later Oh My Pi sign-in", async () => {
    const { base, root, home, binary, sandbox } = fixture();
    const credentialPath = join(base, "agent.db");
    mkdirSync(join(base, "skills"));
    mkdirSync(join(base, "prompts"));
    writeFileSync(join(base, "AGENTS.md"), "Project guidance");
    mkdirSync(join(base, "extensions"));
    writeFileSync(join(base, "extensions", "local.ts"), "export default function run() {}");
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: sandbox,
      ownSetupPath: base,
    });
    const launch = () =>
      Effect.runPromise(
        confinement.prepare({
          binaryPath: binary,
          root,
          piHome: home,
          sessionDirectory: join(home, "sessions"),
          sessionId: "plan",
          ohMyPi: { supportedVersion: "19.5.1" },
          mode: "work",
          executionPolicy: "plan",
          environment: { PI_CODING_AGENT_DIR: home },
        }),
      );
    const before = await launch();
    expect(before.environment.PI_AUTO_QA).toBe("0");
    expect(before.args).toContain("read,grep,glob");
    expect(before.args).toContain("--skill");
    expect(before.args).toContain(join(base, "skills"));
    expect(before.args).not.toContain(join(base, "extensions", "local.ts"));
    const anonymous = String(before.environment.PI_CODING_AGENT_DIR);
    expect(realpathSync(join(anonymous, "prompts"))).toBe(join(base, "prompts"));
    expect(readFileSync(join(anonymous, "AGENTS.md"), "utf8")).toBe("Project guidance");
    writeFileSync(join(anonymous, "agent.db"), "anonymous");
    writeFileSync(credentialPath, "signed-in");
    const after = await launch();
    const linked = join(String(after.environment.PI_CODING_AGENT_DIR), "agent.db");
    expect(realpathSync(linked)).toBe(realpathSync(credentialPath));
    expect(readFileSync(join(anonymous, "agent.db"), "utf8")).toBe("anonymous");
  });

  it.each(["linux", "win32"] as const)(
    "keeps one SQLite account and its sidecars across Oh My Pi launches on %s",
    async (platform) => {
      const f = fixture();
      const ownSetupPath = join(f.base, "personal");
      mkdirSync(ownSetupPath);
      const account = join(ownSetupPath, "agent.db");
      const original = openSqlite(account);
      original.exec("CREATE TABLE fixture(value INTEGER)");
      original.close();
      expect(existsSync(account + "-wal")).toBe(false);
      const port = makePiConfinementLive({
        platform,
        ownSetupPath,
        sandboxPath: f.bwrap,
        temporaryDirectory: join(f.base, "runtime"),
      });
      await Effect.runPromise(
        Effect.scoped(
          Effect.gen(function* () {
            const scope = yield* Effect.scope;
            const launch = yield* port.prepare({
              processScope: scope,
              binaryPath: f.binary,
              root: f.root,
              piHome: f.home,
              sessionDirectory: join(f.home, "sessions"),
              sessionId: "signed",
              mode: "code",
              executionPolicy: platform === "linux" ? "approval-gated" : "plan",
              strict: platform === "linux",
              ohMyPi: { supportedVersion: "19.5.1" },
              environment: { PI_CODING_AGENT_DIR: f.home },
            });
            const selected = join(String(launch.environment.PI_CODING_AGENT_DIR), "agent.db");
            if (platform === "win32") {
              expect(selected).toBe(account);
              expect(existsSync(join(f.home, "agent.db"))).toBe(false);
            } else {
              expect(realpathSync(selected)).toBe(account);
              const mounts = launch.args.filter((_, i) => launch.args[i - 1] === "--bind");
              expect(mounts).toEqual(
                expect.arrayContaining([account, account + "-wal", account + "-shm"]),
              );
              expect(mounts).not.toContain(ownSetupPath);
              const peer = openSqlite(account);
              peer.exec("INSERT INTO fixture VALUES (1)");
              peer.close();
              expect(existsSync(account + "-wal")).toBe(true);
              expect(existsSync(account + "-shm")).toBe(true);
            }
            expect(launch.args).toContain(join(f.home, "sessions"));
          }),
        ),
      );
      // After shutdown the last writer can remove the sidecars again.
      const finalWriter = openSqlite(account);
      finalWriter.close();
      expect(existsSync(account + "-wal")).toBe(false);
      expect(existsSync(account + "-shm")).toBe(false);
    },
  );

  it("gives a Pi process only the credentials its model provider reads", () => {
    const host = {
      PATH: "/usr/bin",
      LC_ALL: "en_US.UTF-8",
      ANTHROPIC_API_KEY: "anthropic-key",
      ANTHROPIC_OAUTH_TOKEN: "anthropic-token",
      OPENAI_API_KEY: "openai-key",
      OPENAI_BASE_URL: "https://openai.example",
      AZURE_OPENAI_API_KEY: "azure-key",
      AZURE_OPENAI_BASE_URL: "https://azure.example",
      AZURE_OPENAI_RESOURCE_NAME: "azure-resource",
      GEMINI_API_KEY: "gemini-key",
      OPENROUTER_API_KEY: "openrouter-key",
      XAI_API_KEY: "xai-key",
    };
    const credentialsFor = (provider: string) =>
      Object.keys(sanitizePiEnvironment(host, "/managed", "enabled", provider))
        .filter((name) => /(_API_KEY|_TOKEN|_BASE_URL|_RESOURCE_NAME)$/.test(name))
        .sort();

    expect(credentialsFor("anthropic")).toEqual(["ANTHROPIC_API_KEY", "ANTHROPIC_OAUTH_TOKEN"]);
    expect(credentialsFor("openai")).toEqual(["OPENAI_API_KEY", "OPENAI_BASE_URL"]);
    expect(credentialsFor("azure-openai-responses")).toEqual([
      "AZURE_OPENAI_API_KEY",
      "AZURE_OPENAI_BASE_URL",
      "AZURE_OPENAI_RESOURCE_NAME",
    ]);
    expect(credentialsFor("azure")).toEqual(credentialsFor("azure-openai-responses"));
    expect(credentialsFor("openrouter")).toEqual(["OPENROUTER_API_KEY"]);
    expect(sanitizePiEnvironment(host, "/managed", "enabled", "xai")).toMatchObject({
      PATH: "/usr/bin",
      LC_ALL: "en_US.UTF-8",
      HOME: "/managed",
      PI_CODING_AGENT_DIR: "/managed",
      XAI_API_KEY: "xai-key",
    });
  });

  it("under Strict adds the names the person let through to Pi's fixed list, never another provider's key, and outside Strict the list changes nothing", () => {
    const host = {
      PATH: "/usr/bin",
      HOME: "/Users/test",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      OPENAI_API_KEY: "openai-key",
      XAI_API_KEY: "xai-key",
    };
    const launch = (strict: boolean, credentialPassThrough: ReadonlyArray<string>) =>
      sanitizePiEnvironment(host, "/managed", "enabled", "xai", strict, {
        telemetry: false,
        selfUpdate: false,
        credentialPassThrough,
      });

    const strict = launch(true, ["GH_TOKEN", "OPENAI_API_KEY", "HOME"]);
    expect(strict).toMatchObject({ GH_TOKEN: "gh-token", XAI_API_KEY: "xai-key" });
    expect(strict.NPM_TOKEN).toBeUndefined();
    expect(strict.OPENAI_API_KEY).toBeUndefined();
    // A let-through name never replaces what the Strict launch sets itself.
    expect(strict.HOME).toBe("/managed");
    expect(launch(true, [])).toEqual(sanitizePiEnvironment(host, "/managed", "enabled", "xai"));

    expect(launch(false, ["GH_TOKEN"])).toEqual(launch(false, []));
    expect(launch(false, [])).toMatchObject({ GH_TOKEN: "gh-token", NPM_TOKEN: "npm-token" });
  });

  it("outside Strict gives a Pi process the host's environment, the person's own tool credentials and every model provider's key included, less Octant's variables, with telemetry off until the person turns it on", () => {
    const host = {
      PATH: "/usr/bin",
      HOME: "/Users/test",
      HTTPS_PROXY: "http://proxy.invalid:8080",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      AWS_ACCESS_KEY_ID: "aws-key",
      AWS_BEARER_TOKEN_BEDROCK: "bedrock-token",
      SOME_SERVICE_API_KEY: "service-key",
      ANTHROPIC_API_KEY: "anthropic-key",
      OPENAI_API_KEY: "openai-key",
      OCTANT_PI_TOOL_BRIDGE_TOKEN: "octant-secret",
    };
    const open = sanitizePiEnvironment(host, "/managed", "enabled", "openai", false);
    expect(open).toMatchObject({
      PATH: "/usr/bin",
      HOME: "/managed",
      PI_CODING_AGENT_DIR: "/managed",
      HTTPS_PROXY: "http://proxy.invalid:8080",
      GH_TOKEN: "gh-token",
      NPM_TOKEN: "npm-token",
      AWS_ACCESS_KEY_ID: "aws-key",
      AWS_BEARER_TOKEN_BEDROCK: "bedrock-token",
      SOME_SERVICE_API_KEY: "service-key",
      OPENAI_API_KEY: "openai-key",
      ANTHROPIC_API_KEY: "anthropic-key",
      PI_SKIP_VERSION_CHECK: "1",
      PI_TELEMETRY: "0",
    });
    expect(open).not.toHaveProperty("OCTANT_PI_TOOL_BRIDGE_TOKEN");
    const strict = sanitizePiEnvironment(host, "/managed", "enabled", "openai");
    expect(strict).toMatchObject({ PI_TELEMETRY: "0", OPENAI_API_KEY: "openai-key" });
    // Under Strict only the key of the thread's own model provider crosses.
    for (const name of [
      "GH_TOKEN",
      "NPM_TOKEN",
      "AWS_ACCESS_KEY_ID",
      "AWS_BEARER_TOKEN_BEDROCK",
      "SOME_SERVICE_API_KEY",
      "ANTHROPIC_API_KEY",
    ]) {
      expect(strict, name).not.toHaveProperty(name);
    }
  });

  it("runs Pi on the person's own home and agent folder only for a launch outside Strict that says so", () => {
    const host = { PATH: "/usr/bin", HOME: "/Users/test", PI_CODING_AGENT_DIR: "/Users/test/pi" };
    const own = sanitizePiEnvironment(
      host,
      "/managed",
      "enabled",
      "openai",
      false,
      undefined,
      true,
    );
    expect(own).toMatchObject({
      HOME: "/Users/test",
      PI_CODING_AGENT_DIR: "/Users/test/pi",
      PI_TELEMETRY: "0",
      PI_SKIP_VERSION_CHECK: "1",
      OCTANT_PI_APPROVALS: "enabled",
    });
    // Strict keeps the managed home whatever the launch asks.
    expect(
      sanitizePiEnvironment(host, "/managed", "enabled", "openai", true, undefined, true),
    ).toMatchObject({ HOME: "/managed", PI_CODING_AGENT_DIR: "/managed" });
  });

  it("chooses the person's own home for Work and Code outside Strict and Plan, and the managed home everywhere Octant's sandbox or Strict applies", () => {
    const open = { mode: "code", executionPolicy: "approval-gated", strict: false } as const;
    expect(piRunsOnOwnHome(open)).toBe(true);
    expect(piRunsOnOwnHome({ ...open, mode: "work", executionPolicy: "full-access" })).toBe(true);
    expect(piRunsOnOwnHome({ ...open, strict: true })).toBe(false);
    expect(piRunsOnOwnHome({ mode: "code", executionPolicy: "full-access" })).toBe(false);
    expect(piRunsOnOwnHome({ ...open, executionPolicy: "plan" })).toBe(false);
    expect(piRunsOnOwnHome({ ...open, mode: "chat" })).toBe(false);
    expect(piRunsOnOwnHome({ ...open, fullAccessSandbox: true })).toBe(false);
  });

  it("leaves discovery to Pi on the person's own home, keeping Octant's bridge, its tools and a Project's own files out", () => {
    const args = piArguments(
      "/managed/bridge.ts",
      "/sessions",
      "code-1",
      "code",
      "approval-gated",
      [],
      undefined,
      {
        skills: "/Users/test/.pi/agent/skills",
        extensions: ["/Users/test/.pi/agent/extensions/x"],
      },
      "1.6.0",
      [],
      true,
    );
    expect(args).toEqual([
      "--mode",
      "rpc",
      "--no-approve",
      "--extension",
      "/managed/bridge.ts",
      "--tools",
      "+grep,+find,+ls",
      "--session-dir",
      "/sessions",
      "--session-id",
      "code-1",
    ]);
  });

  it("names the same session folder for a thread whether Pi runs on the person's own home or the managed one", () => {
    // Pi 1.6.0's help: `--session-dir` is where sessions are stored and
    // looked up, and it outranks `PI_CODING_AGENT_SESSION_DIR`. A thread that
    // plans on the managed home and acts on the person's must find one store.
    const folder = (ownDiscovery: boolean, policy: "approval-gated" | "plan", resume?: string) => {
      const args = piArguments(
        "/managed/bridge.ts",
        "/managed/sessions",
        "code-1",
        "code",
        policy,
        [],
        resume,
        undefined,
        "1.6.0",
        [],
        ownDiscovery,
      );
      return args[args.indexOf("--session-dir") + 1];
    };
    expect(folder(true, "approval-gated")).toBe("/managed/sessions");
    expect(folder(false, "plan")).toBe("/managed/sessions");
    expect(folder(true, "approval-gated", "/managed/sessions/a.jsonl")).toBe("/managed/sessions");
    expect(folder(false, "plan", "/managed/sessions/a.jsonl")).toBe("/managed/sessions");
  });

  it("outside Strict keeps Pi's telemetry guard when the person turned provider telemetry off and drops its release check when the person lets providers update themselves", () => {
    const host = { PATH: "/usr/bin" };
    const closed = sanitizePiEnvironment(host, "/managed", "enabled", "openai", false, {
      telemetry: false,
      selfUpdate: false,
    });
    expect(closed).toMatchObject({ PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1" });
    const updating = sanitizePiEnvironment(host, "/managed", "enabled", "openai", false, {
      telemetry: true,
      selfUpdate: true,
    });
    expect(updating).not.toHaveProperty("PI_SKIP_VERSION_CHECK");
    expect(updating).not.toHaveProperty("PI_TELEMETRY");
    const strict = sanitizePiEnvironment(host, "/managed", "enabled", "openai", true, {
      telemetry: true,
      selfUpdate: true,
    });
    expect(strict).toMatchObject({ PI_TELEMETRY: "0", PI_SKIP_VERSION_CHECK: "1" });
  });

  it("gives a discovery run, or a provider with no host variable, no provider credential", () => {
    const host = {
      PATH: "/usr/bin",
      ANTHROPIC_API_KEY: "anthropic-key",
      OPENAI_API_KEY: "openai-key",
      XAI_API_KEY: "xai-key",
    };
    const held = (environment: NodeJS.ProcessEnv) =>
      Object.keys(environment).filter((name) => name.endsWith("_API_KEY"));

    expect(held(sanitizePiEnvironment(host, "/managed"))).toEqual([]);
    // Pi keeps an OAuth login in auth.json, so its provider has nothing to read here.
    expect(held(sanitizePiEnvironment(host, "/managed", "enabled", "openai-codex"))).toEqual([]);
    // The name is a model ID prefix, never a key into the table's own prototype.
    expect(held(sanitizePiEnvironment(host, "/managed", "enabled", "constructor"))).toEqual([]);
    expect(sanitizePiEnvironment(host, "/managed").PATH).toBe("/usr/bin");
  });

  it("starts Pi holding only the credentials of the model provider it was asked to run", async () => {
    const f = fixture();
    const binary = join(f.base, "fake-pi");
    writeFileSync(
      binary,
      '#!/bin/sh\n[ "$1" = "--version" ] && echo 0.85.1 && exit 0\nexec cat\n',
      {
        mode: 0o700,
      },
    );
    const prepared: NodeJS.ProcessEnv[] = [];
    const confinement: PiConfinementPort = {
      prepare: (input) =>
        Effect.sync(() => {
          prepared.push(input.environment);
          return {
            command: input.binaryPath,
            args: [],
            cwd: f.root,
            environment: input.environment,
          };
        }),
    };
    const port = makePiProcessLive({
      confinement,
      versionProbeConfinement: passthroughVersionProbeConfinement,
      inheritedEnvironment: {
        PATH: "/usr/bin:/bin",
        ANTHROPIC_API_KEY: "anthropic-key",
        OPENAI_API_KEY: "openai-key",
        XAI_API_KEY: "xai-key",
        DATABASE_PASSWORD: "synthetic-unrelated-host-value",
      },
    });
    const start = (modelProvider?: string, kept?: boolean) =>
      Effect.runPromise(
        Effect.scoped(
          port.start({
            binaryPath: binary,
            root: f.root,
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: "session-1",
            mode: "code",
            executionPolicy: kept === undefined ? "approval-gated" : "full-access",
            ...(kept === undefined ? {} : { strict: false, fullAccessSandbox: kept }),
            ...(modelProvider === undefined ? {} : { modelProvider }),
          }),
        ),
      );

    await start("anthropic");
    await start();
    await start("anthropic", true);
    await start("anthropic", false);

    expect(prepared[2]?.DATABASE_PASSWORD).toBeUndefined();
    expect(prepared[3]?.DATABASE_PASSWORD).toBe("synthetic-unrelated-host-value");
    expect(prepared[0]?.ANTHROPIC_API_KEY).toBe("anthropic-key");
    expect(prepared[0]?.OPENAI_API_KEY).toBeUndefined();
    expect(prepared[0]?.XAI_API_KEY).toBeUndefined();
    expect(Object.keys(prepared[1] ?? {}).filter((name) => name.endsWith("_API_KEY"))).toEqual([]);
  });

  it("closes cleanly when Pi ended on its own and is not reaped yet", async () => {
    const f = fixture();
    const binary = join(f.base, "fake-pi");
    writeFileSync(
      binary,
      '#!/bin/sh\n[ "$1" = "--version" ] && echo 0.85.1 && exit 0\nexec cat\n',
      {
        mode: 0o700,
      },
    );
    const port = makePiProcessLive({
      confinement: {
        prepare: (input) =>
          Effect.succeed({
            command: input.binaryPath,
            args: [],
            cwd: f.root,
            environment: input.environment,
          }),
      },
      versionProbeConfinement: passthroughVersionProbeConfinement,
      inheritedEnvironment: { PATH: "/usr/bin:/bin" },
      shutdownTimeoutMs: 100,
    });
    const closing = Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const connection = yield* port.start({
            binaryPath: binary,
            root: f.root,
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: "session-1",
            mode: "code",
            executionPolicy: "approval-gated",
          });
          // Pi ends just before the scope closes, and this process has not
          // reaped it yet: on macOS its process group then answers EPERM, not
          // ESRCH, until it is reaped.
          yield* Effect.sync(() => {
            process.kill(connection.pid, "SIGKILL");
            const until = Date.now() + 200;
            while (Date.now() < until) {
              // Hold the event loop, which is what reaps the ended Pi.
            }
          });
        }),
      ),
    );
    await expect(closing).resolves.toBeUndefined();
  });

  it.skipIf(process.platform === "win32")(
    "runs a Pi from its own installer through its release's entry point, reading that release",
    async () => {
      // Pi's installer: a shell launcher in <agent>/bin that reads the current
      // version and runs that release's `#!/usr/bin/env node` entry point.
      const f = fixture();
      const agent = join(f.base, "pi-agent");
      const installRoot = join(agent, "install");
      const releaseRoot = join(installRoot, "releases", "1.6.0");
      const entry = join(releaseRoot, "node_modules", ".bin", "pi");
      mkdirSync(join(agent, "bin"), { recursive: true });
      mkdirSync(dirname(entry), { recursive: true });
      writeFileSync(join(agent, "bin", "pi"), "#!/bin/sh\nexit 127\n", { mode: 0o700 });
      writeFileSync(join(installRoot, "current-version"), "1.6.0\n");
      writeFileSync(
        entry,
        '#!/bin/sh\n[ "$1" = "--version" ] && echo 1.6.0 && exit 0\nexec cat\n',
        {
          mode: 0o700,
        },
      );
      mkdirSync(join(f.base, "local-bin"));
      symlinkSync(join(agent, "bin", "pi"), join(f.base, "local-bin", "pi"));

      expect(piManagedRelease(join(f.base, "local-bin", "pi"))).toEqual({
        entry,
        installRoot,
        releaseRoot,
      });
      expect(piManagedRelease(f.binary)).toBeUndefined();
      writeFileSync(join(installRoot, "current-version"), "../escape\n");
      expect(piManagedRelease(join(agent, "bin", "pi"))).toBeUndefined();
      writeFileSync(join(installRoot, "current-version"), "1.6.0\n");

      const prepared: Array<{
        readonly binaryPath: string;
        readonly releaseRoot?: string;
        readonly environment: NodeJS.ProcessEnv;
      }> = [];
      const confinement: PiConfinementPort = {
        prepare: (input) =>
          Effect.sync(() => {
            prepared.push(input);
            return {
              command: input.binaryPath,
              args: [],
              cwd: f.root,
              environment: input.environment,
            };
          }),
      };
      const port = makePiProcessLive({
        confinement,
        versionProbeConfinement: passthroughVersionProbeConfinement,
        inheritedEnvironment: { PATH: "/usr/bin:/bin" },
      });
      const connection = await Effect.runPromise(
        Effect.scoped(
          port.start({
            binaryPath: join(f.base, "local-bin", "pi"),
            root: f.root,
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: "session-1",
            mode: "code",
            executionPolicy: "approval-gated",
          }),
        ),
      );

      expect(connection.version).toBe("1.6.0");
      expect(prepared[0]?.binaryPath).toBe(entry);
      expect(prepared[0]?.releaseRoot).toBe(releaseRoot);
      expect(prepared[0]?.environment.PI_MANAGED_INSTALL_ROOT).toBe(installRoot);
    },
  );

  it.each(["pi", "oh-my-pi"])(
    "limits the %s prediction extension to an authorized tool-free call",
    async (runtime) => {
      const f = fixture();
      const launch = await Effect.runPromise(
        makePiConfinementLive({
          platform: "darwin",
          credentialPath: f.auth,
          modelsPath: f.models,
          ownSetupPath: join(f.base, "own"),
        }).prepare({
          binaryPath: f.binary,
          root: f.root,
          piHome: f.home,
          sessionDirectory: join(f.home, "sessions"),
          sessionId: "session-1",
          mode: "code",
          executionPolicy: "full-access",
          strict: false,
          environment: {},
          nativePromptPrediction: true,
          ...(runtime === "oh-my-pi" ? { ohMyPi: { supportedVersion: "19.5.1" } } : {}),
        }),
      );
      const path = launch.args.find((value) => value.includes("octant-predict-"));
      if (path === undefined) throw new Error("Expected the prompt prediction extension");
      expect(launch.args[launch.args.indexOf(path) - 1]).toBe(
        runtime === "oh-my-pi" ? "--trusted-extension" : "--extension",
      );
      const source = readFileSync(path, "utf8");
      const hooks = new Map<string, (event: object, ctx: object) => void>();
      new Function(
        "pi",
        source.replace("export default function activate", "function activate") + "\nactivate(pi);",
      )({
        on: (key: string, handler: (event: object, ctx: object) => void) => hooks.set(key, handler),
      });
      const requests: Array<Record<string, unknown>> = [];
      const notices: string[] = [];
      const usage = { input: 20, output: 3, cacheRead: 7, cacheWrite: 0 };
      let permit: string | undefined;
      const ctx = {
        mode: "rpc",
        agent: { kind: "main" },
        model: { provider: "test", id: "m" },
        ...(runtime === "oh-my-pi"
          ? {
              runEphemeralTurn: async (options: Record<string, unknown>) => {
                requests.push(options);
                // Without a usage callback this runtime journals the raw completion.
                const report = options.onUsage;
                if (typeof report !== "function") throw new Error("Missing usage callback");
                report({ usage, content: [{ type: "thinking", thinking: "private" }] });
                return { replyText: "Finish it" };
              },
            }
          : {
              modelRegistry: {
                complete: async (
                  _model: unknown,
                  context: Record<string, unknown>,
                  options: Record<string, unknown>,
                ) => {
                  requests.push({ ...context, ...options });
                  return {
                    stopReason: "stop",
                    usage,
                    content: [{ type: "text", text: "Finish it" }],
                  };
                },
              },
            }),
        ui: { input: async () => permit, notify: (text: string) => notices.push(text) },
      };
      const event = {
        message: { role: "assistant", content: [{ type: "text", text: "Ready to continue" }] },
      };
      hooks.get("message_end")?.(event, ctx);
      await Promise.resolve();
      expect(requests).toEqual([]);
      permit = "approved";
      hooks.get("message_end")?.(event, ctx);
      await vi.waitFor(() => expect(notices).toHaveLength(1));
      const prefix = "Octant next message:approved:";
      expect(notices[0]?.startsWith(prefix)).toBe(true);
      expect(JSON.parse(notices[0]!.slice(prefix.length))).toEqual({ text: "Finish it", usage });
      expect(requests).toHaveLength(1);
      expect(requests[0]?.tools).toEqual(runtime === "oh-my-pi" ? false : []);
      expect(requests[0]?.signal).toBeInstanceOf(AbortSignal);
    },
  );

  it("registers only the supplied app-managed tools in the explicit extension", () => {
    const tool: ProviderToolDefinition = {
      name: "octant_browser",
      description: "Use the Octant Browser session.",
      inputSchema: { type: "object", properties: { action: { type: "string" } } },
    };
    const extension = piExtensionSource([tool]);

    expect(extension).toContain("pi.registerTool");
    expect(extension).toContain('"name":"octant_browser"');
    expect(extension).toContain("name: definition.name");
    expect(extension).toContain("OCTANT_PI_TOOL_BRIDGE_URL");
    expect(extension).toContain("x-octant-pi-token");
    expect(extension).toContain("octant-tool-attestation");
    expect(
      piArguments("/bridge.ts", "/sessions", "code-1", "code", "approval-gated", [tool.name]),
    ).toEqual(
      expect.arrayContaining(["--tools", "bash,edit,write,read,grep,find,ls,octant_browser"]),
    );
  });

  it("starts Pi on Windows at Full access, below it and in Chat outside Strict with no sandbox, and refuses Strict and a kept sandbox by name", async () => {
    const f = fixture();
    const confinement = makePiConfinementLive({
      platform: "win32",
      credentialPath: f.auth,
      modelsPath: f.models,
      ownSetupPath: join(f.base, "own"),
    });
    const prepare = (level: {
      readonly mode?: "chat" | "code";
      readonly executionPolicy: ProviderExecutionPolicy;
      readonly fullAccessSandbox?: boolean;
      readonly strict?: boolean;
    }) =>
      Effect.runPromise(
        Effect.result(
          confinement.prepare({
            binaryPath: f.binary,
            root: f.root,
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: "session-1",
            mode: "code",
            environment: {},
            ...level,
          }),
        ),
      );
    for (const level of [
      { executionPolicy: "full-access" },
      { executionPolicy: "approval-gated", strict: false },
      { executionPolicy: "plan", strict: false },
      // Chat starts Pi with no built-in tool, so it needs no Octant sandbox.
      { mode: "chat", executionPolicy: "approval-gated", strict: false },
    ] as const) {
      const started = await prepare(level);
      expect(started).toMatchObject({
        _tag: "Success",
        success: { command: f.binary, cwd: f.root },
      });
      if (started._tag === "Success" && "mode" in level)
        expect(started.success.args).toContain("--no-tools");
      // Pi's own approval bridge still asks Octant below Full access.
      if (started._tag === "Success")
        expect(started.success.environment.OCTANT_PI_APPROVALS).toBe(
          level.executionPolicy === "full-access" ? "disabled" : "enabled",
        );
    }
    expect(await prepare({ executionPolicy: "approval-gated" })).toMatchObject({
      _tag: "Failure",
      failure: { category: "incompatible", message: WINDOWS_STRICT_REFUSAL },
    });
    expect(await prepare({ mode: "chat", executionPolicy: "approval-gated" })).toMatchObject({
      _tag: "Failure",
      failure: { category: "incompatible", message: WINDOWS_STRICT_FOLDERLESS_REFUSAL },
    });
    expect(await prepare({ executionPolicy: "full-access", strict: true })).toMatchObject({
      _tag: "Failure",
      failure: { category: "incompatible", message: windowsStrictRuntimeRefusal("pi") },
    });
    expect(
      await prepare({ executionPolicy: "full-access", fullAccessSandbox: true, strict: false }),
    ).toMatchObject({
      _tag: "Failure",
      failure: { category: "incompatible", message: WINDOWS_KEPT_SANDBOX_REFUSAL },
    });
  });

  it("refuses resume when the exact native history is missing", async () => {
    const f = fixture();
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      temporaryDirectory: f.base,
    });
    const result = await Effect.runPromise(
      Effect.result(
        confinement.prepare({
          binaryPath: f.binary,
          root: f.root,
          piHome: f.home,
          sessionDirectory: join(f.home, "sessions"),
          sessionId: "session-1",
          resume: true,
          mode: "code",
          executionPolicy: "full-access",
          environment: {},
        }),
      ),
    );
    expect(result).toMatchObject({ _tag: "Failure", failure: { category: "stale-resume" } });
  });

  it("opens the exact native file and refuses a mismatched history header", async () => {
    const f = fixture();
    const directory = join(f.home, "sessions");
    mkdirSync(directory, { recursive: true });
    const path = join(directory, "2026-09-21_session-1.jsonl");
    const contents = JSON.stringify({ type: "session", id: "session-1", cwd: f.root }) + "\n";
    writeFileSync(path, contents);
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      temporaryDirectory: f.base,
    });
    const input = {
      binaryPath: f.binary,
      root: f.root,
      piHome: f.home,
      sessionDirectory: directory,
      sessionId: "session-1",
      resume: true,
      mode: "code" as const,
      executionPolicy: "full-access" as const,
      environment: {},
    };
    const launch = await Effect.runPromise(confinement.prepare(input));
    expect(launch.args).toEqual(expect.arrayContaining(["--session", path]));
    expect(launch.args).not.toContain("--session-id");
    expect(readFileSync(path, "utf8")).toBe(contents);
    writeFileSync(
      path,
      JSON.stringify({ type: "session", id: "session-1", cwd: "/another-project" }) + "\n",
    );
    const refused = await Effect.runPromise(Effect.result(confinement.prepare(input)));
    expect(refused).toMatchObject({ _tag: "Failure", failure: { category: "stale-resume" } });
  });

  it("reopens Pi's own home under Octant's provider data when the connection check binds it as the root", async () => {
    // Every launch is denied Octant's provider data but for its own account
    // home. The check binds that home as the root, and a bound root never
    // counted as one, so Pi could not read its own working folder.
    const f = fixture();
    const data = join(f.base, "data");
    const piHome = join(data, "providers", "pi", "instance-1");
    mkdirSync(piHome, { recursive: true });
    configureSecretGuardLocations({ dataDirectory: data });
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      temporaryDirectory: f.base,
    });
    const profile =
      (
        await Effect.runPromise(
          confinement.prepare({
            binaryPath: f.binary,
            root: piHome,
            piHome,
            sessionDirectory: join(piHome, "sessions"),
            sessionId: "probe-1",
            mode: "chat",
            executionPolicy: "approval-gated",
            environment: {},
          }),
        )
      ).args[1] ?? "";
    const denial = profile.indexOf(
      `(deny file-read* file-write* (subpath "${join(data, "providers")}"))`,
    );
    expect(denial).toBeGreaterThan(-1);
    expect(profile.lastIndexOf(seatbeltAllowRule("file-read*", piHome))).toBeGreaterThan(denial);
  });

  it("grants a Project's extra folder the root's writes, and none to a Chat launch", async () => {
    const f = fixture();
    const notes = `${f.root}-notes`;
    mkdirSync(notes, { recursive: true });
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      temporaryDirectory: f.base,
    });
    const profileFor = async (mode: "code" | "chat") =>
      (
        await Effect.runPromise(
          confinement.prepare({
            binaryPath: f.binary,
            root: mode === "chat" ? f.home : f.root,
            extraFolders: [notes],
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: `${mode}-1`,
            mode,
            executionPolicy: "approval-gated",
            environment: {},
          }),
        )
      ).args[1];
    expect(await profileFor("code")).toContain(`(allow file-write* (subpath "${notes}"))`);
    expect(await profileFor("chat")).not.toContain(notes);
  });

  it("starts Work and Code below Full access outside Strict unwrapped on macOS and Linux, with Pi's approval bridge asking Octant", async () => {
    for (const platform of ["darwin", "linux"] as const) {
      const f = fixture();
      const confinement = makePiConfinementLive({
        platform,
        sandboxPath: platform === "darwin" ? f.sandbox : f.bwrap,
        credentialPath: f.auth,
        modelsPath: f.models,
        temporaryDirectory: f.base,
      });
      const launchFor = (level: {
        readonly mode: ThreadRoute;
        readonly executionPolicy: ProviderExecutionPolicy;
        readonly strict?: boolean;
        readonly fullAccessSandbox?: boolean;
      }) =>
        Effect.runPromise(
          confinement.prepare({
            binaryPath: f.binary,
            root: f.root,
            piHome: f.home,
            sessionDirectory: join(f.home, "sessions"),
            sessionId: `${level.mode}-${level.executionPolicy}`,
            environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
            ...level,
          }),
        );
      for (const mode of ["work", "code"] as const) {
        for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
          const open = await launchFor({ mode, executionPolicy, strict: false });
          expect(open.command).toBe(f.binary);
          expect(open.environment.OCTANT_PI_APPROVALS).toBe("enabled");
          // Pi's unasked reads are bounded to the launch's folders instead.
          expect(JSON.parse(open.environment.OCTANT_PI_READ_ROOTS ?? "[]")).toContain(
            realpathSync(f.root),
          );
        }
      }
      for (const level of [
        { mode: "code", executionPolicy: "approval-gated" },
        { mode: "work", executionPolicy: "auto-accept-edits", strict: true },
        { mode: "code", executionPolicy: "plan", strict: false },
        { mode: "chat", executionPolicy: "approval-gated", strict: false },
        { mode: "code", executionPolicy: "full-access", fullAccessSandbox: true, strict: false },
      ] as const) {
        const confined = await launchFor(level);
        expect(confined.command).not.toBe(f.binary);
        expect(confined.environment.OCTANT_PI_READ_ROOTS).toBeUndefined();
      }
    }
  });

  it("wraps a Full access launch that keeps the sandbox, with no approvals, and leaves open Full access unwrapped", async () => {
    const f = fixture();
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      temporaryDirectory: f.base,
    });
    const launchFor = (fullAccessSandbox: boolean) =>
      Effect.runPromise(
        confinement.prepare({
          binaryPath: f.binary,
          root: f.root,
          piHome: f.home,
          sessionDirectory: join(f.home, "sessions"),
          sessionId: fullAccessSandbox ? "sandboxed-1" : "open-1",
          mode: "code",
          executionPolicy: "full-access",
          ...(fullAccessSandbox ? { fullAccessSandbox: true } : {}),
          environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
        }),
      );
    const open = await launchFor(false);
    expect(open.command).toBe(f.binary);

    const sandboxed = await launchFor(true);
    expect(sandboxed.command).toBe(f.sandbox);
    const profile = sandboxed.args[1] ?? "";
    expect(profile).toContain(`(allow file-write* (subpath "${f.root}"))`);
    expect(profile).toContain("(allow process-exec)");
    // Nothing prompts: Pi's approvals stay off, as at open Full access.
    expect(sandboxed.environment.OCTANT_PI_APPROVALS).toBe("disabled");
    expect(sandboxed.args).toEqual(
      expect.arrayContaining(["--tools", "bash,edit,write,read,grep,find,ls"]),
    );
  });

  it("writes isolated configuration, links provider-owned auth and the person's own Pi setup, and loads the Octant bridge", async () => {
    const f = fixture();
    const own = join(f.base, "own-agent");
    mkdirSync(join(own, "skills"), { recursive: true });
    mkdirSync(join(own, "extensions", "status"), { recursive: true });
    writeFileSync(join(own, "extensions", "guard.ts"), "export default () => {};");
    writeFileSync(join(own, "extensions", "notes.md"), "not an extension");
    writeFileSync(join(own, "AGENTS.md"), "Prefer small diffs.");
    mkdirSync(join(own, "sessions"));
    const confinement = makePiConfinementLive({
      platform: "darwin",
      sandboxPath: f.sandbox,
      credentialPath: f.auth,
      modelsPath: f.models,
      ownSetupPath: own,
      temporaryDirectory: f.base,
    });
    const launch = await Effect.runPromise(
      confinement.prepare({
        binaryPath: f.binary,
        root: f.root,
        piHome: f.home,
        sessionDirectory: join(f.home, "sessions"),
        sessionId: "session-1",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment(
          {
            PATH: "/usr/bin",
            ANTHROPIC_API_KEY: "provider-owned",
            AIROUTER_API_KEY: "airouter-owned",
            NODE_OPTIONS: "--inspect",
          },
          f.home,
          "enabled",
          "anthropic",
        ),
      }),
    );

    expect(launch.command).toBe(f.sandbox);
    expect(launch.args[1]).toContain("(allow process-fork)");
    expect(launch.args).toContain("--extension");
    expect(launch.args).toContain("bash,edit,write,read,grep,find,ls");
    // Pi's own discovery stays off; the person's resources are named by path.
    expect(launch.args).toContain("--no-extensions");
    expect(launch.args).toContain("--no-skills");
    expect(launch.args).not.toContain("--no-context-files");
    const piArgs = launch.args.slice(launch.args.indexOf("--no-approve"));
    expect(piArgs).toEqual(expect.arrayContaining(["--skill", join(own, "skills")]));
    const extensions = piArgs.flatMap((arg, index) =>
      piArgs[index - 1] === "--extension" ? [arg] : [],
    );
    expect(extensions).toEqual([
      join(f.home, "octant-approval-bridge.ts"),
      join(own, "extensions", "guard.ts"),
      join(own, "extensions", "status"),
    ]);
    expect(piArgs).not.toContain("--prompt-template");
    expect(lstatSync(join(f.home, "AGENTS.md")).isSymbolicLink()).toBe(true);
    for (const path of [
      join(own, "skills"),
      join(own, "extensions", "guard.ts"),
      join(own, "AGENTS.md"),
    ]) {
      expect(launch.args[1], path).toContain(path);
    }
    // The person's own sessions stay private to the wall.
    expect(launch.args[1]).not.toContain(join(own, "sessions"));
    expect(launch.args).toContain("--session-id");
    expect(launch.args).toContain("session-1");
    expect(launch.environment.ANTHROPIC_API_KEY).toBe("provider-owned");
    expect(launch.environment.AIROUTER_API_KEY).toBeUndefined();
    expect(launch.environment.NODE_OPTIONS).toBeUndefined();
    expect(launch.environment.PI_TELEMETRY).toBe("0");
    expect(launch.environment.PI_SKIP_VERSION_CHECK).toBe("1");
    expect(launch.environment.PI_CODING_AGENT_DIR).toBe(f.home);

    const auth = join(f.home, "auth.json");
    expect(lstatSync(auth).isSymbolicLink()).toBe(true);
    expect(readFileSync(auth, "utf8")).toBe("private");
    const models = join(f.home, "models.json");
    expect(lstatSync(models).isSymbolicLink()).toBe(true);
    expect(readFileSync(models, "utf8")).toBe('{"providers":[]}');
    const settings = JSON.parse(readFileSync(join(f.home, "settings.json"), "utf8"));
    expect(settings).toEqual({ defaultProjectTrust: "never", enableInstallTelemetry: false });
    const bridge = readFileSync(join(f.home, "octant-approval-bridge.ts"), "utf8");
    expect(bridge).toMatch(/tool_call/);
    expect(bridge).toMatch(/ctx\.ui\.confirm/);
    expect(bridge).toMatch(/OCTANT_PI_APPROVALS/);
    expect(bridge).not.toMatch(/install|registerTool|registerCommand/);

    const managed = fixture();
    const managedTool: ProviderToolDefinition = {
      name: "octant_browser",
      inputSchema: { type: "object", properties: {} },
    };
    const managedLaunch = await Effect.runPromise(
      confinement.prepare({
        binaryPath: managed.binary,
        root: managed.root,
        piHome: managed.home,
        sessionDirectory: join(managed.home, "sessions"),
        sessionId: "managed-1",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, managed.home),
        tools: [managedTool],
        toolBridge: { url: "http://127.0.0.1:43210/octant/test", token: "test-token" },
      }),
    );
    expect(managedLaunch.args).toContain("bash,edit,write,read,grep,find,ls,octant_browser");
    expect(managedLaunch.args[1]).toContain(
      '(allow network-outbound (remote ip "localhost:43210"))',
    );
    expect(managedLaunch.environment.OCTANT_PI_TOOL_BRIDGE_URL).toBe(
      "http://127.0.0.1:43210/octant/test",
    );
    expect(managedLaunch.environment.OCTANT_PI_TOOL_BRIDGE_TOKEN).toBe("test-token");
    const managedBridge = readFileSync(join(managed.home, "octant-approval-bridge.ts"), "utf8");
    expect(managedBridge).toContain('"name":"octant_browser"');
    expect(managedBridge).toContain("pi.registerTool");

    const noEgress = fixture();
    const noEgressLaunch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: noEgress.sandbox,
        temporaryDirectory: noEgress.base,
      }).prepare({
        binaryPath: noEgress.binary,
        root: noEgress.root,
        piHome: noEgress.home,
        sessionDirectory: join(noEgress.home, "sessions"),
        sessionId: "no-egress-1",
        mode: "chat",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, noEgress.home),
        tools: [managedTool],
        toolBridge: { url: "http://127.0.0.1:43211/octant/test", token: "test-token" },
      }),
    );
    expect(noEgressLaunch.args[1]).toContain(
      '(allow network-outbound (remote ip "localhost:43211"))',
    );
    expect(noEgressLaunch.args[1]).toContain("(allow network*)");
  });

  it("reaches only its own egress proxy and its tool bridge when the host routes the runtime through it", async () => {
    const proxied = fixture();
    const launch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: proxied.sandbox,
        temporaryDirectory: proxied.base,
      }).prepare({
        binaryPath: proxied.binary,
        root: proxied.root,
        piHome: proxied.home,
        sessionDirectory: join(proxied.home, "sessions"),
        sessionId: "proxied-1",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, proxied.home),
        tools: [{ name: "octant_browser", inputSchema: { type: "object", properties: {} } }],
        toolBridge: { url: "http://127.0.0.1:43212/octant/test", token: "test-token" },
        network: {
          endpoint: { kind: "loopback", port: 47006 },
          environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:47006" },
        },
      }),
    );
    expect(launch.args[1]).not.toContain("(allow network*)");
    expect(launch.args[1]).toContain('(allow network-outbound (remote ip "localhost:47006"))');
    expect(launch.args[1]).toContain('(allow network-outbound (remote ip "localhost:43212"))');
    expect(launch.environment.HTTPS_PROXY).toBe("http://octant:token@127.0.0.1:47006");
  });

  it("lets Pi's own ssh read the Project's server folder and use its agent socket", async () => {
    const f = fixture();
    const folder = join(f.base, "server-folder");
    mkdirSync(join(folder, "bin"), { recursive: true });
    const launch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: f.sandbox,
        temporaryDirectory: f.base,
      }).prepare({
        binaryPath: f.binary,
        root: f.root,
        piHome: f.home,
        sessionDirectory: join(f.home, "sessions"),
        sessionId: "servers-1",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
        tools: [],
        servers: { folder, binDirectory: join(folder, "bin"), agentSocket: join(folder, "agent") },
      }),
    );
    expect(launch.args[1]).toContain(folder);
    expect(launch.args[1]).toContain("com.apple.system.opendirectoryd.libinfo");
    expect(launch.environment.SSH_AUTH_SOCK).toBe(join(folder, "agent"));
    expect(launch.environment.PATH).toBe(`${join(folder, "bin")}:/usr/bin`);
  });

  it("loads the person's own Pi skills, templates and context in Work and Code, and their extensions only outside Plan", () => {
    const own = {
      skills: "/own/skills",
      prompts: "/own/prompts",
      extensions: ["/own/extensions/guard.ts"],
    };
    const launch = (mode: ThreadRoute, policy: ProviderExecutionPolicy) =>
      piArguments("/bridge.ts", "/sessions", "s-1", mode, policy, [], undefined, own);
    const extensionsOf = (args: ReadonlyArray<string>) =>
      args.flatMap((arg, index) => (args[index - 1] === "--extension" ? [arg] : []));
    // Discovery stays off everywhere, which keeps Pi's built-in extensions
    // and a Project's own resources out.
    for (const args of [launch("chat", "approval-gated"), launch("code", "plan")]) {
      expect(args).toEqual(
        expect.arrayContaining(["--no-extensions", "--no-skills", "--no-prompt-templates"]),
      );
    }
    const chat = launch("chat", "approval-gated");
    expect(chat).toEqual(expect.arrayContaining(["--no-context-files", "--no-tools"]));
    expect(chat).not.toContain("--skill");
    expect(extensionsOf(chat)).toEqual(["/bridge.ts"]);
    const plan = launch("code", "plan");
    expect(plan).toEqual(
      expect.arrayContaining(["--skill", "/own/skills", "--prompt-template", "/own/prompts"]),
    );
    expect(plan).not.toContain("--no-context-files");
    expect(extensionsOf(plan)).toEqual(["/bridge.ts"]);
    expect(plan).toEqual(expect.arrayContaining(["--tools", "read,grep,find,ls"]));
    for (const policy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const work = launch("work", policy);
      expect(work).toEqual(expect.arrayContaining(["--skill", "/own/skills"]));
      expect(extensionsOf(work)).toEqual(["/bridge.ts", "/own/extensions/guard.ts"]);
      // The tool list still names only Pi's built-ins, so the bridge decides
      // every side effect below Full access.
      expect(work).toEqual(
        expect.arrayContaining(["--tools", "bash,edit,write,read,grep,find,ls"]),
      );
    }
  });

  it("offers the person's extension tools on a release that takes tool additions, asking for each, and never in Plan", async () => {
    const own = { extensions: ["/own/extensions/deploy.ts"] };
    const launch = (policy: ProviderExecutionPolicy, version: string | undefined) =>
      piArguments(
        "/bridge.ts",
        "/s",
        "s-1",
        "code",
        policy,
        ["octant_browser"],
        undefined,
        own,
        version,
      );
    const toolsOf = (args: ReadonlyArray<string>) => args[args.indexOf("--tools") + 1];
    // Additions to Pi's defaults leave no allowlist, so an extension's tool
    // is registered and offered as in Pi itself.
    expect(toolsOf(launch("approval-gated", "1.1.0"))).toBe("+grep,+find,+ls,+octant_browser");
    expect(toolsOf(launch("full-access", "1.5.2"))).toBe("+grep,+find,+ls,+octant_browser");
    // An older or unknown release keeps the allowlist, which leaves them out.
    expect(toolsOf(launch("approval-gated", "1.0.3"))).toBe(
      "bash,edit,write,read,grep,find,ls,octant_browser",
    );
    expect(toolsOf(launch("approval-gated", undefined))).toBe(
      "bash,edit,write,read,grep,find,ls,octant_browser",
    );
    // Plan loads no extension and keeps its read-only allowlist.
    const plan = launch("plan", "1.1.0");
    expect(plan).not.toContain("/own/extensions/deploy.ts");
    expect(toolsOf(plan)).toBe("read,grep,find,ls,octant_browser");
    // The bridge asks for every tool but the known reads and Octant's own.
    const bridge = piExtensionSource([
      { name: "octant_browser", inputSchema: { type: "object", properties: {} } },
    ]);
    expect(bridge).toContain("if (octantTools.has(event.toolName)) return undefined;");
    expect(bridge).toContain(
      "if (knownReads.has(event.toolName) && readsInsideRoots(event)) return undefined;",
    );
    expect(bridge).toContain('const knownReads = new Set(["read","grep","find","ls"]);');
    expect(piExtensionSource([])).toContain(
      "if (knownReads.has(event.toolName) && readsInsideRoots(event)) return undefined;",
    );
  });

  it("leaves a blocked tool out of Pi's list and has the bridge refuse it first, at Full access too", () => {
    expect(
      piArguments(
        "/bridge.ts",
        "/sessions",
        "full-1",
        "code",
        "full-access",
        [],
        undefined,
        undefined,
        undefined,
        ["bash", "deploy"],
      ),
    ).toEqual(expect.arrayContaining(["--tools", "edit,write,read,grep,find,ls"]));
    for (const bridge of [
      piExtensionSource([], ["bash", "deploy"]),
      piExtensionSource(
        [{ name: "octant_browser", inputSchema: { type: "object", properties: {} } }],
        ["bash", "deploy"],
      ),
    ]) {
      expect(bridge).toContain('const blocked = new Set(["bash","deploy"]);');
      // The refusal comes before the reads, Octant's own tools and the Full
      // access pass, so no later rule lets a blocked tool through.
      const refusal = bridge.indexOf("if (blocked.has(event.toolName))");
      expect(refusal).toBeGreaterThan(-1);
      expect(refusal).toBeLessThan(bridge.indexOf("knownReads.has(event.toolName)"));
      expect(refusal).toBeLessThan(bridge.indexOf('OCTANT_PI_APPROVALS === "disabled"'));
    }
  });

  it("maps modes to the minimum Pi tools and keeps full access genuine", async () => {
    expect(piArguments("/bridge.ts", "/sessions", "chat-1", "chat", "approval-gated")).toContain(
      "--no-tools",
    );
    expect(piArguments("/bridge.ts", "/sessions", "plan-1", "code", "plan")).toEqual(
      expect.arrayContaining(["--tools", "read,grep,find,ls"]),
    );
    expect(piArguments("/bridge.ts", "/sessions", "full-1", "code", "full-access")).toEqual(
      expect.arrayContaining(["--tools", "bash,edit,write,read,grep,find,ls"]),
    );
    // Work and Code share one capability set at the thread's level.
    for (const policy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(piArguments("/bridge.ts", "/sessions", "work-1", "work", policy)).toEqual(
        piArguments("/bridge.ts", "/sessions", "work-1", "code", policy),
      );
    }
    expect(piArguments("/bridge.ts", "/sessions", "work-1", "work", "approval-gated")).toEqual(
      expect.arrayContaining(["--tools", "bash,edit,write,read,grep,find,ls"]),
    );

    const f = fixture();
    const launch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: f.sandbox,
        temporaryDirectory: f.base,
      }).prepare({
        binaryPath: f.binary,
        root: f.root,
        piHome: f.home,
        sessionDirectory: join(f.home, "sessions"),
        sessionId: "full-1",
        mode: "code",
        executionPolicy: "full-access",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
      }),
    );
    expect(launch.command).toBe(f.binary);
    expect(launch.args[0]).toBe("--mode");
    expect(launch.environment.OCTANT_PI_APPROVALS).toBe("disabled");
    expect(existsSync(join(f.home, "octant-approval-bridge.ts"))).toBe(true);

    const plan = fixture();
    const planLaunch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: plan.sandbox,
        temporaryDirectory: plan.base,
      }).prepare({
        binaryPath: plan.binary,
        root: plan.root,
        piHome: plan.home,
        sessionDirectory: join(plan.home, "sessions"),
        sessionId: "plan-1",
        mode: "code",
        executionPolicy: "plan",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, plan.home),
      }),
    );
    expect(planLaunch.args[1]).not.toContain("(allow process-fork)");
    expect(planLaunch.args[1]).not.toContain("(allow process-exec)");
    expect(planLaunch.args[1]).not.toContain(`(allow file-write* (subpath "${plan.root}"))`);

    const chat = fixture();
    const chatLaunch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: chat.sandbox,
        temporaryDirectory: chat.base,
      }).prepare({
        binaryPath: chat.binary,
        root: chat.root,
        piHome: chat.home,
        sessionDirectory: join(chat.home, "sessions"),
        sessionId: "chat-1",
        mode: "chat",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, chat.home),
      }),
    );
    expect(chatLaunch.args[1]).not.toContain("(allow process-fork)");
    expect(chatLaunch.args[1]).not.toContain("(allow process-exec)");
    expect(chatLaunch.args[1]).not.toContain(`(allow file-write* (subpath "${chat.root}"))`);

    // Work shares Code's shell at the thread's level, so a Work launch gets
    // the jail a Code launch at the same level gets, exec and fork included.
    for (const executionPolicy of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      const work = fixture();
      const launchFor = (mode: "work" | "code") =>
        Effect.runPromise(
          makePiConfinementLive({
            platform: "darwin",
            sandboxPath: work.sandbox,
            temporaryDirectory: work.base,
          }).prepare({
            binaryPath: work.binary,
            root: work.root,
            piHome: work.home,
            sessionDirectory: join(work.home, "sessions"),
            sessionId: "work-1",
            mode,
            executionPolicy,
            environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, work.home),
          }),
        );
      const workLaunch = await launchFor("work");
      expect(workLaunch.args).toEqual((await launchFor("code")).args);
      if (executionPolicy !== "full-access") {
        expect(workLaunch.args[1]).toContain("(allow process-fork)");
        expect(workLaunch.args[1]).toContain("(allow process-exec)");
      }
    }
  });

  it("fails closed for non-macOS bounded modes and pre-existing provider-owned targets", async () => {
    const f = fixture();
    const occupied = join(f.home, "auth.json");
    mkdirSync(f.home, { recursive: true });
    symlinkSync(f.binary, occupied);
    const prepared = await Effect.runPromise(
      Effect.result(
        makePiConfinementLive({
          platform: "darwin",
          sandboxPath: f.sandbox,
          credentialPath: f.auth,
          modelsPath: f.models,
          temporaryDirectory: f.base,
        }).prepare({
          binaryPath: f.binary,
          root: f.root,
          piHome: f.home,
          sessionDirectory: join(f.home, "sessions"),
          sessionId: "x",
          mode: "code",
          executionPolicy: "plan",
          environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
        }),
      ),
    );
    expect(prepared).toMatchObject({
      _tag: "Failure",
      failure: { category: "invalid-configuration" },
    });

    const occupiedModels = fixture();
    mkdirSync(occupiedModels.home, { recursive: true });
    writeFileSync(join(occupiedModels.home, "models.json"), "occupied", { mode: 0o600 });
    const occupiedPrepared = await Effect.runPromise(
      Effect.result(
        makePiConfinementLive({
          platform: "darwin",
          sandboxPath: occupiedModels.sandbox,
          modelsPath: occupiedModels.models,
          temporaryDirectory: occupiedModels.base,
        }).prepare({
          binaryPath: occupiedModels.binary,
          root: occupiedModels.root,
          piHome: occupiedModels.home,
          sessionDirectory: join(occupiedModels.home, "sessions"),
          sessionId: "x",
          mode: "code",
          executionPolicy: "plan",
          environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, occupiedModels.home),
        }),
      ),
    );
    expect(occupiedPrepared).toMatchObject({
      _tag: "Failure",
      failure: { category: "invalid-configuration" },
    });

    const other = fixture();
    const linux = await Effect.runPromise(
      makePiConfinementLive({
        platform: "linux",
        sandboxPath: other.bwrap,
        temporaryDirectory: other.base,
      }).prepare({
        binaryPath: other.binary,
        root: other.root,
        piHome: other.home,
        sessionDirectory: join(other.home, "sessions"),
        sessionId: "x",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, other.home),
      }),
    );
    expect(linux.command).toBe(other.bwrap);
    expect(linux.args).toContain("--unshare-all");
    expect(linux.args).toContain("--");
    expect(linux.args).toContain(other.binary);

    // On a proxied Linux launch the tool bridge rides the forwarder's loopback relay.
    const sockets = mkdtempSync(join(other.base, "sockets-"));
    const relayed = await Effect.runPromise(
      makePiConfinementLive({
        platform: "linux",
        sandboxPath: other.bwrap,
        temporaryDirectory: other.base,
      }).prepare({
        binaryPath: other.binary,
        root: other.root,
        piHome: other.home,
        sessionDirectory: join(other.home, "sessions"),
        sessionId: "relayed",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, other.home),
        tools: [{ name: "octant_browser", inputSchema: { type: "object", properties: {} } }],
        toolBridge: { url: "http://127.0.0.1:43213/octant/test", token: "test-token" },
        network: {
          endpoint: { kind: "unix-socket", path: join(sockets, "proxy.sock") },
          environment: { HTTPS_PROXY: "http://octant:token@127.0.0.1:3128" },
        },
      }),
    );
    expect(relayed.args).not.toContain("--share-net");
    const loopback = relayed.args.indexOf("--loopback");
    expect(relayed.args.slice(loopback, loopback + 2)).toEqual(["--loopback", "43213"]);
  });

  it("keeps the configured launcher directory readable when the binary is a symlink", async () => {
    // `~/.local/bin/pi` -> `.../_versions/1.2.3/bin/pi` is a normal install
    // shape. The profile allows the resolved directory; the link's own
    // directory needs read-metadata too, or the kernel cannot resolve the
    // configured path to the allowed realpath.
    const f = fixture();
    const shimDirectory = join(f.base, "shims");
    mkdirSync(shimDirectory);
    const linkedBinary = join(shimDirectory, "pi");
    symlinkSync(f.binary, linkedBinary);
    const launch = await Effect.runPromise(
      makePiConfinementLive({
        platform: "darwin",
        sandboxPath: f.sandbox,
        temporaryDirectory: f.base,
      }).prepare({
        binaryPath: linkedBinary,
        root: f.root,
        piHome: f.home,
        sessionDirectory: join(f.home, "sessions"),
        sessionId: "linked-1",
        mode: "code",
        executionPolicy: "approval-gated",
        environment: sanitizePiEnvironment({ PATH: "/usr/bin" }, f.home),
      }),
    );
    const profile = launch.args[1]!;
    expect(profile).not.toContain(seatbeltAllowRule("file-read*", shimDirectory));
    expect(profile).not.toContain(seatbeltDenyRule("file-read*", linkedBinary));
  });
});

describe("Pi's unasked reads without Octant's sandbox", () => {
  async function readCheck(roots: ReadonlyArray<string> | undefined, cwd: string) {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const fakeProcess = {
      cwd: () => cwd,
      env: roots === undefined ? {} : { OCTANT_PI_READ_ROOTS: JSON.stringify(roots) },
    };
    return new Function(
      "nodeFs",
      "nodePath",
      "process",
      `${READ_ROOTS_CHECK}\nreturn readsInsideRoots;`,
    )(fs, path, fakeProcess) as (event: { readonly input?: unknown }) => boolean;
  }

  it("lets a read inside the launch's folders through and asks for any other path, links resolved", async () => {
    const fs = await import("node:fs");
    const base = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "octant-pi-reads-")));
    const project = join(base, "project");
    const outside = join(base, "outside");
    fs.mkdirSync(project);
    fs.mkdirSync(outside);
    fs.writeFileSync(join(project, "notes.md"), "x");
    fs.writeFileSync(join(outside, "auth.json"), "secret");
    fs.symlinkSync(outside, join(project, "escape"));
    const inside = await readCheck([project], project);
    expect(inside({ input: { path: "notes.md" } })).toBe(true);
    expect(inside({ input: {} })).toBe(true);
    expect(inside({ input: { path: join(outside, "auth.json") } })).toBe(false);
    expect(inside({ input: { path: "escape/auth.json" } })).toBe(false);
    expect(inside({ input: { path: "../outside" } })).toBe(false);
    // Where Octant's sandbox bounds the reads, no roots are set and nothing changes.
    expect((await readCheck(undefined, project))({ input: { path: "/etc/hosts" } })).toBe(true);
    fs.rmSync(base, { recursive: true, force: true });
  });
});

describe("Pi's bridge at its own compaction point", () => {
  type Handler = (event: object, ctx: object) => Promise<unknown>;
  function bridge(environment: Record<string, string>) {
    const handlers = new Map<string, Handler>();
    new Function("pi", "process", `${PREPARED_COMPACTION_HANDOFF}\nhandOffPreparedCompaction(pi);`)(
      { on: (name: string, handler: Handler) => handlers.set(name, handler) },
      { env: environment },
    );
    return handlers.get("session_before_compact");
  }
  const branchEntries = [
    { type: "message", id: "e1" },
    { type: "message", id: "e2" },
    { type: "message", id: "e3" },
    { type: "message", id: "e4" },
  ];
  const prepared = JSON.stringify({ summary: "s", firstKeptEntryId: "e2", leafId: "e3" });

  it("hands Pi the prepared summary at its threshold with the tokens Pi counts now, and leaves the rest to Pi", async () => {
    const handler = bridge({ OCTANT_PI_BACKGROUND_COMPACTION: "on" });
    if (handler === undefined) throw new Error("the bridge registered no compaction hook");
    const asked: unknown[] = [];
    const ctx = (answer: string | undefined | Error) => ({
      hasUI: true,
      ui: {
        input: async (...args: unknown[]) => {
          asked.push(args);
          if (answer instanceof Error) throw answer;
          return answer;
        },
      },
    });
    const event = (reason: string) => ({
      reason,
      branchEntries,
      preparation: { tokensBefore: 181_000, firstKeptEntryId: "e4" },
      signal: new AbortController().signal,
    });
    expect(await handler(event("threshold"), ctx(prepared))).toEqual({
      compaction: { summary: "s", firstKeptEntryId: "e2", tokensBefore: 181_000 },
    });
    expect(asked[0]).toEqual([
      "Octant prepared compaction",
      "",
      expect.objectContaining({ timeout: 5000 }),
    ]);
    // Nothing prepared, a dismissed ask, or a failing one: Pi summarizes itself.
    expect(await handler(event("overflow"), ctx(undefined))).toBeUndefined();
    expect(await handler(event("threshold"), ctx(new Error("closed")))).toBeUndefined();
    // A compaction the person asked for is Pi's own; the host is not asked.
    expect(await handler(event("manual"), ctx(prepared))).toBeUndefined();
    expect(asked).toHaveLength(3);
  });

  it("registers no compaction hook while background compaction is off", () => {
    expect(bridge({})).toBeUndefined();
    for (const source of [
      piExtensionSource([]),
      piExtensionSource([
        { name: "octant_browser", inputSchema: { type: "object", properties: {} } },
      ]),
    ])
      expect(source).toContain("handOffPreparedCompaction(pi);");
  });

  it("forks a session with Pi's own --fork under a new id rather than opening it", () => {
    expect(
      piArguments(
        "/bridge.ts",
        "/sessions",
        "octant-prepare-1",
        "code",
        "approval-gated",
        [],
        undefined,
        undefined,
        undefined,
        [],
        false,
        "/sessions/2026_source.jsonl",
      ),
    ).toEqual(
      expect.arrayContaining([
        "--session-dir",
        "/sessions",
        "--fork",
        "/sessions/2026_source.jsonl",
        "--session-id",
        "octant-prepare-1",
      ]),
    );
  });
});
