import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Effect, Exit } from "effect";
import {
  makePiProcessLive,
  piProcessEnvironment,
  sanitizePiEnvironment,
  type PiProcessPort,
} from "./piProcess";
import { ohMyPiLaunch, checkOhMyPiVersion } from "./ohMyPiLaunch";
import type { ProcessConfinementPort } from "../process/seatbeltProfile";

/**
 * These cases assert the probe's version check and lifecycle, not the profile.
 * The live builder refuses on a host with no sandbox runtime — Linux CI has no
 * bubblewrap — so the version launch is prepared with the confinement passed
 * straight through and the refusal never stands in for the version mismatch
 * under test.
 */
const passthroughConfinement: ProcessConfinementPort = {
  prepare: (input) => ({ command: input.executable, args: input.args }),
};

function port(overrides: Parameters<typeof makePiProcessLive>[0] = {}) {
  return makePiProcessLive({
    versionProbeConfinement: passthroughConfinement,
    confinement: {
      prepare: (input) =>
        Effect.succeed({
          command: input.binaryPath,
          args: [],
          cwd: input.root,
          environment: input.environment,
        }),
    },
    ...overrides,
  });
}

function probe(binaryPath: string, root: string): Parameters<PiProcessPort["start"]>[0] {
  return {
    binaryPath,
    root,
    piHome: root,
    sessionDirectory: join(root, "sessions"),
    sessionId: "probe",
    mode: "chat",
    executionPolicy: "approval-gated",
    ohMyPi: { supportedVersion: "17.2.1", probe: true },
  };
}

describe("Oh My Pi process probe", () => {
  it("prepends the binary directory and approved home bins so env-shebang runtimes resolve", () => {
    const environment = piProcessEnvironment(
      "/Users/test/.bun/bin/omp",
      { HOME: "/Users/test", PATH: ["/usr/bin", "/bin"].join(delimiter) },
      "/tmp/omp-home",
    );

    expect(environment.PATH).toBe(
      [
        "/Users/test/.bun/bin",
        "/Users/test/.local/bin",
        "/Users/test/.kimi-code/bin",
        "/Users/test/.grok/bin",
        "/usr/bin",
        "/bin",
      ].join(delimiter),
    );
  });

  it("keeps probe args fail-closed without tools/extensions/skills/session", () => {
    const launch = ohMyPiLaunch(probe("/tmp/omp", "/tmp/home"), "/tmp/sessions", undefined, "");
    expect(launch.args).toEqual(
      expect.arrayContaining([
        "--mode",
        "rpc",
        "--no-session",
        "--allow-home",
        "--no-extensions",
        "--no-skills",
        "--no-tools",
        "--no-lsp",
        "--no-context-files",
      ]),
    );
    expect(launch.extension).toBeUndefined();
  });

  it.each([
    ["plan", "read,grep,glob"],
    ["approval-gated", "read,grep,glob,edit,write,bash"],
  ] as const)(
    "limits native tools under %s and resumes the verified file",
    (executionPolicy, expected) => {
      const input = {
        ...probe("/tmp/omp", "/tmp/home"),
        mode: "work" as const,
        ohMyPi: { supportedVersion: "19.5.1", model: "a/b" },
        executionPolicy,
      };
      const launch = ohMyPiLaunch(input, "/tmp/sessions", "/tmp/existing.jsonl", "");
      expect(launch.args).toEqual(
        expect.arrayContaining([
          "--tools",
          expected,
          "--session",
          "/tmp/existing.jsonl",
          "--model",
          "a/b",
          "--trusted-extension",
          launch.extension?.path,
        ]),
      );
      expect(launch.extension?.source).toContain("ctx.ui.confirm");
      const blocked = ohMyPiLaunch(
        { ...input, blockedTools: expected.split(",") },
        "/tmp/sessions",
        undefined,
        "",
      );
      expect(blocked.args).toContain("--no-tools");
      expect(blocked.args).not.toContain("--trusted-extension");
    },
  );

  it("accepts legacy discovery pins only on turn-capable releases", () => {
    expect(checkOhMyPiVersion("19.5.1", "17.2.1")).toBeUndefined();
    expect(checkOhMyPiVersion("19.5.1", "19.6.0")?.category).toBe("incompatible");
    expect(checkOhMyPiVersion("19.5.1", "19")?.category).toBe("invalid-configuration");
  });

  it("sanitizes environment without leaking host secrets into the probe", () => {
    const env = sanitizePiEnvironment(
      {
        PATH: "/usr/bin",
        HOME: "/Users/someone",
        OPENAI_API_KEY: "secret",
        OCTANT_DESKTOP_BRIDGE_SECRET: "bridge",
        LANG: "en_US.UTF-8",
      },
      "/tmp/octant-omp-home",
    );
    expect(env.HOME).toBe("/tmp/octant-omp-home");
    expect(env.PI_CODING_AGENT_DIR).toBe("/tmp/octant-omp-home");
    expect(env).not.toHaveProperty("OPENAI_API_KEY");
    expect(env).not.toHaveProperty("OCTANT_DESKTOP_BRIDGE_SECRET");
  });

  it("rejects relative binaries before spawn", async () => {
    const processPort = port();
    const failure = await Effect.runPromise(
      Effect.flip(Effect.scoped(processPort.start(probe("omp", "/tmp/octant-omp")))),
    );
    expect(failure).toMatchObject({ category: "invalid-configuration" });
  });

  it("reports the installed and supported versions when the version pin is incompatible", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-omp-version-"));
    const binaryPath = join(root, "omp");
    writeFileSync(
      binaryPath,
      '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then printf "18.0.10\\n"; exit 0; fi\nexit 1\n',
    );
    chmodSync(binaryPath, 0o755);
    try {
      const failure = await Effect.runPromise(
        Effect.flip(Effect.scoped(port().start(probe(binaryPath, root)))),
      );
      expect(failure).toMatchObject({
        category: "incompatible",
        diagnostic: {
          stage: "version-check",
          kind: "version-mismatch",
          detectedVersion: "18.0.10",
          supportedVersion: "19.5.1",
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("waits for ownership persistence before handing back the process", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-omp-"));
    const binaryPath = join(root, "omp");
    writeFileSync(
      binaryPath,
      '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then printf "omp/19.5.1\\n"; exit 0; fi\nprintf \'{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}\\n\'\ncat >/dev/null\n',
    );
    chmodSync(binaryPath, 0o755);
    let releaseOwnership!: () => void;
    const ownershipReady = new Promise<void>((resolve) => {
      releaseOwnership = resolve;
    });
    const receipt = { ready: Promise.resolve(), remove: async () => undefined };
    let settled = false;
    let ownershipStarted = false;
    const connectionPromise = Effect.runPromise(
      Effect.scoped(
        port({
          versionTimeoutMs: 2_000,

          shutdownTimeoutMs: 100,
        }).start({
          ...probe(binaryPath, root),
          onProcessStarted: async () => {
            ownershipStarted = true;
            await ownershipReady;
            return receipt;
          },
        }),
      ),
    );
    void connectionPromise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    try {
      await vi.waitFor(() => expect(ownershipStarted).toBe(true), { timeout: 5_000 });
      expect(settled).toBe(false);
      releaseOwnership();
      await expect(connectionPromise).resolves.toMatchObject({
        version: "19.5.1",
      });
    } finally {
      releaseOwnership();
      await connectionPromise.catch(() => undefined);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports a runtime that could not be started without an uncaught error", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-omp-spawn-"));
    const binaryPath = join(root, "omp");
    writeFileSync(
      binaryPath,
      '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then printf "omp/19.5.1\\n"; exit 0; fi\ncat >/dev/null\n',
    );
    chmodSync(binaryPath, 0o755);
    const uncaught: Array<unknown> = [];
    const onUncaught = (error: unknown) => {
      uncaught.push(error);
    };
    process.on("uncaughtException", onUncaught);
    try {
      const exit = await Effect.runPromiseExit(
        Effect.scoped(
          port({
            versionTimeoutMs: 2_000,
            shutdownTimeoutMs: 100,
            confinement: {
              prepare: (input) =>
                Effect.succeed({
                  command: join(root, "missing", "omp"),
                  args: [],
                  cwd: input.root,
                  environment: input.environment,
                }),
            },
          }).start(probe(binaryPath, root)),
        ),
      );
      // The spawn error arrives on a later tick, so give it time to surface.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toContain("unavailable");
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "forces termination of a surviving process group when the probe leader exits on SIGTERM",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "octant-omp-group-"));
      const binaryPath = join(root, "omp");
      const leaderScriptPath = join(root, "leader.cjs");
      const descendantPidPath = join(root, "descendant.pid");
      const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
      writeFileSync(
        leaderScriptPath,
        [
          'const { spawn } = require("node:child_process");',
          'const { writeFileSync } = require("node:fs");',
          "const [descendantPidPath] = process.argv.slice(2);",
          "const descendant = spawn(",
          "  process.execPath,",
          "  [",
          '    "-e",',
          "    [",
          "      'process.on(\"SIGTERM\", () => {});',",
          "      'process.stdout.write(`${process.pid}\\n`);',",
          '      "setTimeout(() => process.exit(0), 15_000);",',
          '    ].join(" "),',
          "  ],",
          '  { stdio: ["ignore", "pipe", "ignore"] },',
          ");",
          'let output = "";',
          "let readySent = false;",
          'descendant.stdout.on("data", (chunk) => {',
          "  if (readySent) return;",
          '  output += chunk.toString("utf8");',
          '  const newline = output.indexOf("\\n");',
          "  if (newline === -1) return;",
          "  readySent = true;",
          '  writeFileSync(descendantPidPath, output.slice(0, newline).trim(), "utf8");',
          '  process.stdout.write(\'{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}\\n\');',
          "});",
          "setTimeout(() => process.exit(0), 15_000);",
          "",
        ].join("\n"),
      );
      writeFileSync(
        binaryPath,
        [
          "#!/bin/sh",
          'if [ "${1:-}" = "--version" ]; then printf "omp/19.5.1\\n"; exit 0; fi',
          `exec ${quote(process.execPath)} ${quote(leaderScriptPath)} ${quote(descendantPidPath)}`,
          "",
        ].join("\n"),
      );
      chmodSync(binaryPath, 0o755);

      const processExists = (pid: number): boolean => {
        try {
          process.kill(pid, 0);
          return true;
        } catch (error) {
          return !(
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "ESRCH"
          );
        }
      };

      let descendantPid: number | undefined;
      try {
        const connection = await Effect.runPromise(
          Effect.scoped(
            Effect.gen(function* () {
              const result = yield* port({
                versionTimeoutMs: 2_000,

                shutdownTimeoutMs: 100,
              }).start(probe(binaryPath, root));
              yield* Effect.promise(() =>
                vi.waitFor(() => expect(readFileSync(descendantPidPath, "utf8")).toMatch(/^\d+/), {
                  timeout: 5000,
                }),
              );
              return result;
            }),
          ),
        );
        expect(connection.version).toBe("19.5.1");
        descendantPid = Number(readFileSync(descendantPidPath, "utf8").trim());
        expect(Number.isInteger(descendantPid) && descendantPid > 0).toBe(true);
        const targetPid = descendantPid;
        await vi.waitFor(() => expect(processExists(targetPid)).toBe(false), { timeout: 2_000 });
      } finally {
        if (descendantPid !== undefined && Number.isInteger(descendantPid) && descendantPid > 0) {
          try {
            process.kill(descendantPid, "SIGKILL");
          } catch {
            // Already exited.
          }
          const targetPid = descendantPid;
          await vi
            .waitFor(() => expect(processExists(targetPid)).toBe(false), { timeout: 2_000 })
            .catch(() => undefined);
        }
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
});
