import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Effect, Exit } from "effect";
import {
  makeOhMyPiProcessLive,
  ohMyPiProbeArguments,
  ohMyPiProcessEnvironment,
  sanitizeOhMyPiEnvironment,
} from "./ohMyPiProcess";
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

function port(overrides: Parameters<typeof makeOhMyPiProcessLive>[0] = {}) {
  return makeOhMyPiProcessLive({
    versionProbeConfinement: passthroughConfinement,
    ...overrides,
  });
}

describe("Oh My Pi process probe", () => {
  it("prepends the binary directory and approved home bins so env-shebang runtimes resolve", () => {
    const environment = ohMyPiProcessEnvironment(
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
    expect(ohMyPiProbeArguments()).toEqual([
      "--mode",
      "rpc",
      "--no-session",
      "--no-extensions",
      "--no-skills",
      "--no-tools",
      "--no-lsp",
      "--profile",
      "octant-oh-my-pi-probe",
    ]);
  });

  it("sanitizes environment without leaking host secrets into the probe", () => {
    const env = sanitizeOhMyPiEnvironment(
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
    expect(env.OMP_HOME).toBe("/tmp/octant-omp-home");
    expect(env).not.toHaveProperty("OPENAI_API_KEY");
    expect(env).not.toHaveProperty("OCTANT_DESKTOP_BRIDGE_SECRET");
  });

  it("rejects relative binaries before spawn", async () => {
    const processPort = port();
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        processPort.startProbe({
          binaryPath: "omp",
          managedHome: "/tmp/octant-omp",
          supportedVersion: "17.2.1",
        }),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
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
        Effect.flip(
          Effect.scoped(
            port().startProbe({
              binaryPath,
              managedHome: root,
              supportedVersion: "17.2.1",
            }),
          ),
        ),
      );
      expect(failure).toMatchObject({
        category: "incompatible",
        diagnostic: {
          stage: "version-check",
          kind: "version-mismatch",
          detectedVersion: "18.0.10",
          supportedVersion: "17.2.1",
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("waits for ownership persistence before awaiting the ready frame", async () => {
    const root = mkdtempSync(join(tmpdir(), "octant-omp-"));
    const binaryPath = join(root, "omp");
    writeFileSync(
      binaryPath,
      '#!/bin/sh\nif [ "${1:-}" = "--version" ]; then printf "17.2.1\\n"; exit 0; fi\nprintf \'{"type":"ready","protocolVersion":1,"supportedProtocolVersions":[1]}\\n\'\ncat >/dev/null\n',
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
          readyTimeoutMs: 2_000,
          shutdownTimeoutMs: 100,
        }).startProbe({
          binaryPath,
          managedHome: root,
          supportedVersion: "17.2.1",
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
        protocolVersion: 1,
      });
    } finally {
      releaseOwnership();
      await connectionPromise.catch(() => undefined);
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
          'if [ "${1:-}" = "--version" ]; then printf "17.2.1\\n"; exit 0; fi',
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
            port({
              versionTimeoutMs: 2_000,
              readyTimeoutMs: 2_000,
              shutdownTimeoutMs: 100,
            }).startProbe({
              binaryPath,
              managedHome: root,
              supportedVersion: "17.2.1",
            }),
          ),
        );
        expect(connection.protocolVersion).toBe(1);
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
