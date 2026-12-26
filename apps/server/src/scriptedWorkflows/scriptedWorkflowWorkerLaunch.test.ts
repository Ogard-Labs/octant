import type { spawn as nodeSpawn, SpawnOptions } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SCRIPTED_WORKFLOW_WORKER_ARGS,
  type ExtensionProcessPort,
  type ExtensionProcessStartInput,
} from "../extensions/extensionSupervisor";
import { createNodeExtensionProcessPort } from "../extensions/nodeExtensionProcessPort";
import {
  ScriptedWorkflowWorkerLauncher,
  resolveScriptedWorkflowRuntime,
  scriptedWorkflowScratchRefusal,
  sharedTemporaryRoots,
} from "./scriptedWorkflowWorkerLauncher";

const PACKAGED_RUNTIME =
  "/Applications/Octant.app/Contents/Frameworks/Octant Runtime.app/Contents/MacOS/Octant Runtime";
const DEVELOPMENT_ELECTRON =
  "/opt/octant/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";

const folders: string[] = [];

afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(prefix: string): string {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  folders.push(folder);
  return folder;
}

/** A port that records each start and never launches anything. */
function recordingPort(): {
  readonly port: ExtensionProcessPort;
  readonly starts: ExtensionProcessStartInput[];
} {
  const starts: ExtensionProcessStartInput[] = [];
  return {
    starts,
    port: {
      receipts: async () => [],
      start: async (input) => {
        starts.push(input);
        throw new Error("The recording port starts nothing.");
      },
    },
  };
}

function launcherFor(options: {
  readonly port: ExtensionProcessPort;
  readonly platform?: NodeJS.Platform;
  readonly runtime?: ReturnType<typeof resolveScriptedWorkflowRuntime>;
  readonly temporaryRoot?: string;
  readonly protectedRoots?: ReadonlyArray<string>;
  readonly workerEntryPoint?: string;
}): ScriptedWorkflowWorkerLauncher {
  return new ScriptedWorkflowWorkerLauncher({
    processPort: options.port,
    platform: options.platform ?? "darwin",
    runtime: options.runtime ?? { status: "resolved", path: DEVELOPMENT_ELECTRON },
    workerEntryPoint: options.workerEntryPoint ?? "/nonexistent/scriptedWorkflowWorker.mjs",
    temporaryRoot: options.temporaryRoot ?? tmpdir(),
    protectedRoots: () => options.protectedRoots ?? [],
    sharedTemporaryRoots: sharedTemporaryRoots(tmpdir()),
  });
}

describe("the workflow worker's launch policy", () => {
  it("refuses Windows as unsupported-platform before any launch", async () => {
    expect(
      resolveScriptedWorkflowRuntime({
        platform: "win32",
        host: { versions: { electron: "40.0.0", node: "24.0.0" }, execPath: PACKAGED_RUNTIME },
        developmentElectron: DEVELOPMENT_ELECTRON,
      }),
    ).toEqual({ status: "refused", reason: "unsupported-platform" });

    const { port, starts } = recordingPort();
    const launched = await launcherFor({ port, platform: "win32" }).launch("instance-1");
    expect(launched).toMatchObject({ status: "refused", reason: "unsupported-platform" });
    expect(starts).toHaveLength(0);

    const spawn = vi.fn();
    const windows = createNodeExtensionProcessPort({
      platform: "win32",
      spawn: ((_command: string, _args?: ReadonlyArray<string> | SpawnOptions) => {
        spawn();
        throw new Error("A Windows worker may not start.");
      }) satisfies typeof nodeSpawn,
    });
    const scratch = temporaryFolder("octant-workflow-launch-");
    await expect(
      windows.start({
        extensionId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b20",
        packageId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b21",
        componentId: "scripted-workflow-worker",
        version: "1",
        digest: `sha256:${"a".repeat(64)}`,
        command: "C:\\Program Files\\Octant\\Octant.exe",
        args: [...SCRIPTED_WORKFLOW_WORKER_ARGS, "C:\\Octant\\scriptedWorkflowWorker.mjs"],
        cwd: "C:\\Octant\\root",
        env: {},
        maxOutputBytes: 1024,
        signal: new AbortController().signal,
        readiness: "spawn",
        sandbox: {
          kind: "scripted-workflow-worker",
          runtime: "electron-node",
          instanceId: "instance-1",
          packageRoot: "C:\\Octant\\root",
          temporaryDirectory: scratch,
          workerEntryPoint: "C:\\Octant\\scriptedWorkflowWorker.mjs",
        },
      }),
    ).rejects.toThrow("could not be started");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("uses the Octant Runtime on packaged macOS", async () => {
    const packaged = {
      versions: { electron: "40.0.0", node: "24.0.0" },
      execPath: PACKAGED_RUNTIME,
    };
    const runtime = resolveScriptedWorkflowRuntime({
      platform: "darwin",
      host: packaged,
      developmentElectron: DEVELOPMENT_ELECTRON,
    });
    expect(runtime).toEqual({ status: "resolved", path: PACKAGED_RUNTIME });

    const directory = temporaryFolder("octant-workflow-launch-");
    const entry = join(directory, "scriptedWorkflowWorker.mjs");
    writeFileSync(entry, "// worker\n");
    const temporaryRoot = join(directory, "temporary");
    mkdirSync(temporaryRoot);
    const { port, starts } = recordingPort();
    await launcherFor({ port, runtime, workerEntryPoint: entry, temporaryRoot }).launch("one");
    expect(starts).toHaveLength(1);
    expect(starts[0]?.command).toBe(PACKAGED_RUNTIME);
    expect(starts[0]?.args).toEqual([...SCRIPTED_WORKFLOW_WORKER_ARGS, entry]);

    // A server on Bun cannot strip types, so it takes the development Electron.
    expect(
      resolveScriptedWorkflowRuntime({
        platform: "darwin",
        host: { versions: { bun: "1.3.0" }, execPath: "/usr/local/bin/bun" },
        developmentElectron: DEVELOPMENT_ELECTRON,
      }),
    ).toEqual({ status: "resolved", path: DEVELOPMENT_ELECTRON });
    expect(
      resolveScriptedWorkflowRuntime({
        platform: "darwin",
        host: { versions: { bun: "1.3.0" }, execPath: "/usr/local/bin/bun" },
      }),
    ).toEqual({ status: "refused", reason: "runtime-unavailable" });
  });

  it("resolves only a host running Electron as Node for packaged Linux workers", () => {
    const host = {
      versions: { electron: "40.0.0", node: "24.0.0" },
      execPath: "/opt/octant/octant",
    };
    expect(resolveScriptedWorkflowRuntime({ platform: "linux", host })).toEqual({
      status: "resolved",
      path: host.execPath,
    });
    for (const invalid of [
      { ...host, type: "browser" },
      { ...host, execPath: "octant" },
      { ...host, versions: { node: "24.0.0" } },
    ]) {
      expect(resolveScriptedWorkflowRuntime({ platform: "linux", host: invalid })).toEqual({
        status: "refused",
        reason: "runtime-unavailable",
      });
    }
  });

  it("refuses a scratch folder that overlaps a protected root or is a shared temporary root", async () => {
    const roots = {
      protectedRoots: ["/Users/person/Projects/app", "/Users/person"],
      sharedTemporaryRoots: sharedTemporaryRoots("/var/folders/ab/T"),
    };
    const refusal = (folder: string) => scriptedWorkflowScratchRefusal(folder, roots);
    expect(refusal("/Users/person/Projects/app/.octant/scratch")).toContain("overlaps");
    expect(refusal("/Users")).toContain("overlaps");
    expect(refusal("/Users/person")).toContain("overlaps");
    expect(refusal("/tmp")).toContain("shared temporary");
    expect(
      scriptedWorkflowScratchRefusal("/", {
        protectedRoots: [],
        sharedTemporaryRoots: roots.sharedTemporaryRoots,
      }),
    ).toContain("shared temporary");
    expect(refusal("/var/folders/ab/T")).toContain("shared temporary");
    expect(refusal("/var/folders/ab/T/octant-scripted-workflow-x")).toBeUndefined();
    expect(refusal("relative/folder")).toContain("not an absolute path");

    const base = temporaryFolder("octant-workflow-launch-");
    const protectedRoot = join(base, "project");
    const temporaryRoot = join(protectedRoot, "inside");
    mkdirSync(temporaryRoot, { recursive: true });
    const { port, starts } = recordingPort();
    const launched = await launcherFor({
      port,
      temporaryRoot,
      protectedRoots: [protectedRoot],
    }).launch("instance-1");
    expect(launched).toMatchObject({ status: "refused", reason: "runtime-unavailable" });
    expect(starts).toHaveLength(0);
    expect(await readdir(temporaryRoot)).toEqual([]);
  });

  describe("through the real process port", () => {
    async function fixture() {
      const root = temporaryFolder("octant-workflow-args-");
      const home = join(root, "home");
      const packageRoot = join(root, "root");
      mkdirSync(home);
      mkdirSync(packageRoot);
      const entry = join(root, "scriptedWorkflowWorker.mjs");
      writeFileSync(entry, "// trusted worker\n");
      let observed: ReadonlyArray<string> | undefined;
      const spawnCalls = vi.fn();
      const spawn: typeof nodeSpawn = (
        _command: string,
        args?: ReadonlyArray<string> | SpawnOptions,
      ) => {
        spawnCalls();
        if (Array.isArray(args)) observed = args;
        throw new Error("Launch inspection only.");
      };
      const port = createNodeExtensionProcessPort({
        platform: "darwin",
        sandboxPath: process.execPath,
        homeDirectory: home,
        spawn,
      });
      let counter = 0;
      const start = (args: ReadonlyArray<string>) => {
        counter += 1;
        const scratch = join(root, `scratch-${counter}`);
        mkdirSync(scratch, { mode: 0o700 });
        return {
          scratch,
          started: port.start({
            extensionId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b20",
            packageId: "6f2c1a4e-0a57-4c1e-9d3b-5c0f0e7a1b21",
            componentId: "scripted-workflow-worker",
            version: "1",
            digest: `sha256:${"a".repeat(64)}`,
            command: PACKAGED_RUNTIME,
            args: [...args],
            cwd: packageRoot,
            env: {},
            maxOutputBytes: 1024,
            signal: new AbortController().signal,
            readiness: "spawn",
            sandbox: {
              kind: "scripted-workflow-worker",
              runtime: "electron-node",
              instanceId: "instance-1",
              packageRoot,
              temporaryDirectory: scratch,
              workerEntryPoint: entry,
            },
          }),
        };
      };
      return { entry, start, spawnCalls, observed: () => observed };
    }

    it("accepts only its fixed arguments, also after staging", async () => {
      const { entry, start, spawnCalls, observed } = await fixture();
      const flag = SCRIPTED_WORKFLOW_WORKER_ARGS[0] ?? "";
      expect(SCRIPTED_WORKFLOW_WORKER_ARGS).toEqual(["--max-old-space-size=256"]);

      const accepted = start([flag, entry]);
      await expect(accepted.started).rejects.toThrow("could not be started");
      expect(spawnCalls).toHaveBeenCalledTimes(1);
      const staged = join(accepted.scratch, "scripted-workflow-bootstrap.mjs");
      expect(observed()?.slice(-2)).toEqual([flag, staged]);
      expect(await readFile(staged, "utf8")).toBe("// trusted worker\n");
      expect(statSync(staged).mode & 0o777).toBe(0o400);

      const refused: ReadonlyArray<ReadonlyArray<string>> = [
        [flag, entry, "--inspect"],
        [entry],
        [entry, flag],
        [flag, join(tmpdir(), "another-entry.mjs")],
        ["--max-old-space-size=4096", entry],
        [flag, flag, entry],
        [],
      ];
      for (const args of refused) {
        const attempt = start(args);
        await expect(attempt.started).rejects.toThrow("could not be started");
        expect(await readdir(attempt.scratch)).toEqual([]);
      }
      expect(spawnCalls).toHaveBeenCalledTimes(1);
    });
  });
});
