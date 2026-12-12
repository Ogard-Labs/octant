import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { afterEach, describe, expect, it } from "vitest";
import { ProcessConfinementError } from "../process/seatbeltProfile";
import { WindowsConfinementLeaseStore } from "../process/windowsConfinementRecovery";
import {
  approvedWindowsMcpHostDirectories,
  buildWindowsExtensionBaseEnvironment,
  buildWindowsMcpConfinementInput,
  buildWindowsMcpEnvironment,
  prepareWindowsMcpConfinedLaunch,
} from "./agentPluginMcpRuntime";
import {
  AgentPluginMcpSessionManager,
  approvedAgentPluginMcpBaseEnvironment,
} from "./agentPluginMcpSessionManager";
import type { ExtensionRuntimeStartInput } from "./extensionSupervisor";
import {
  buildWindowsCanvasExportConfinementInput,
  createNodeExtensionProcessPort,
  prepareWindowsCanvasExportConfinedLaunch,
} from "./nodeExtensionProcessPort";

const windowsConfineLauncher = process.env.OCTANT_WINDOWS_CONFINE_EXE;
const temporaryDirectories: string[] = [];

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    // Windows can retain a just-exited process's cwd handle briefly on CI runners.
    rmSync(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  }
});

function createConfinementOptions(
  overrides: {
    readonly launcherPath?: string;
    readonly homeDirectory?: string;
    readonly launchId?: string;
  } = {},
) {
  let launcherPath = overrides.launcherPath;
  if (launcherPath === undefined) {
    if (process.platform === "win32") {
      // On real Windows hosts `buildWindowsConfinedLaunch` checks `isFile(launcher)`.
      const dir = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-win-launcher-")));
      temporaryDirectories.push(dir);
      launcherPath = join(dir, "octant-windows-confine.exe");
      writeFileSync(launcherPath, "");
    } else {
      launcherPath = "C:\\Program Files\\Octant\\resources\\native\\octant-windows-confine.exe";
    }
  }
  return {
    launcherPath,
    homeDirectory: overrides.homeDirectory ?? "C:\\Users\\alice",
    launchId: overrides.launchId ?? "0123456789abcdef0123456789abcdef",
    readDirectory: () => [],
  };
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function readFirstJsonLine(
  stream: NodeJS.ReadableStream,
  stderr?: NodeJS.ReadableStream,
  timeoutMs = 30_000,
): Promise<Record<string, unknown>> {
  return await new Promise<Record<string, unknown>>((resolve, reject) => {
    let buffer = "";
    let stderrBuffer = "";
    const onStderr = (chunk: Buffer | string) => {
      if (stderrBuffer.length < 4_096) {
        stderrBuffer += chunk.toString();
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(
        new Error(
          `Timed out waiting for confined probe output. Received: ${buffer} (stderr: ${stderrBuffer.trim()})`,
        ),
      );
    }, timeoutMs);
    const onData = (chunk: Buffer | string) => {
      buffer += chunk.toString();
      const newline = buffer.indexOf("\n");
      if (newline < 0) return;
      const line = buffer.slice(0, newline).trim();
      cleanup();
      try {
        resolve(JSON.parse(line) as Record<string, unknown>);
      } catch (error) {
        reject(error);
      }
    };
    const onClose = () => {
      cleanup();
      reject(
        new Error(
          `Confined process closed stdout before emitting JSON. Received: ${buffer} (stderr: ${stderrBuffer.trim()})`,
        ),
      );
    };
    const cleanup = () => {
      clearTimeout(timer);
      stream.off("data", onData);
      stream.off("end", onClose);
      stream.off("error", onClose);
      stderr?.off("data", onStderr);
    };
    stderr?.on("data", onStderr);
    stream.on("data", onData);
    stream.once("end", onClose);
    stream.once("error", onClose);
    if ("readableEnded" in stream && stream.readableEnded === true) {
      onClose();
    }
  });
}

describe("Windows executable-extension confinement plans and environment boundaries", () => {
  it("strips ambient host secrets from the approved Windows MCP base environment", () => {
    const env = approvedAgentPluginMcpBaseEnvironment("win32", {
      SystemRoot: "C:\\Windows",
      ProgramFiles: "C:\\Program Files",
      "ProgramFiles(x86)": "C:\\Program Files (x86)",
      OPENAI_API_KEY: "sk-host-secret",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      GH_TOKEN: "ghp-host-secret",
      OCTANT_BRIDGE_SECRET: "bridge-secret",
      PATH: "C:\\Evil\\Bin;C:\\Users\\alice\\bin",
    });

    expect(env).toEqual({
      PATH: "C:\\Windows\\System32;C:\\Program Files\\nodejs;C:\\Program Files (x86)\\nodejs",
      SystemRoot: "C:\\Windows",
    });
    expect(
      approvedWindowsMcpHostDirectories({
        SystemRoot: "D:\\WinNT",
        ProgramFiles: "D:\\Apps",
      }),
    ).toEqual(["D:\\WinNT\\System32", "D:\\Apps\\nodejs"]);
  });

  it("strips dangerous runtime and host-secret variables from Windows extension environments", () => {
    const canvasEnv = buildWindowsExtensionBaseEnvironment({
      temporaryDirectory: "C:\\OctantTemp\\export-1",
      hostEnvironment: {
        SystemRoot: "C:\\Windows",
        OPENAI_API_KEY: "sk-secret",
        OCTANT_API_TOKEN: "token-secret",
      },
      electronRunAsNode: true,
    });
    expect(canvasEnv).toEqual({
      SYSTEMROOT: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATH: "C:\\Windows\\System32;C:\\Windows",
      TEMP: "C:\\OctantTemp\\export-1",
      TMP: "C:\\OctantTemp\\export-1",
      HOME: "C:\\OctantTemp\\export-1",
      USERPROFILE: "C:\\OctantTemp\\export-1",
      ELECTRON_RUN_AS_NODE: "1",
    });

    const mcpEnv = buildWindowsMcpEnvironment({
      temporaryDirectory: "C:\\OctantTemp\\mcp-1",
      pluginData: "C:\\OctantData\\plugin-data\\demo",
      hostEnvironment: {
        SystemRoot: "C:\\Windows",
        GH_TOKEN: "ghp-secret",
      },
      declaredEnv: {
        PLUGIN_ROOT: "C:\\Plugins\\demo",
        PLUGIN_DATA: "C:\\OctantData\\plugin-data\\demo",
        SAFE_SETTING: "value",
        NODE_OPTIONS: "--require=evil.js",
        ELECTRON_RUN_AS_NODE: "1",
        BUN_OPTIONS: "--preload=evil.js",
        OCTANT_SECRET: "strip-me",
        LD_PRELOAD: "/evil.so",
        DYLD_INSERT_LIBRARIES: "/evil.dylib",
        PATH: "C:\\Hijack",
        TEMP: "C:\\Users\\alice\\AppData\\Local\\Temp",
        HOME: "C:\\Users\\alice",
        USERPROFILE: "C:\\Users\\alice",
        COMSPEC: "C:\\Windows\\System32\\cmd.exe",
      },
    });
    expect(mcpEnv).toEqual({
      PLUGIN_ROOT: "C:\\Plugins\\demo",
      PLUGIN_DATA: "C:\\OctantData\\plugin-data\\demo",
      SAFE_SETTING: "value",
      SYSTEMROOT: "C:\\Windows",
      WINDIR: "C:\\Windows",
      PATH: "C:\\Windows\\System32;C:\\Windows",
      TEMP: "C:\\OctantTemp\\mcp-1",
      TMP: "C:\\OctantTemp\\mcp-1",
      HOME: "C:\\OctantData\\plugin-data\\demo",
      USERPROFILE: "C:\\OctantData\\plugin-data\\demo",
    });
  });

  it("plans a Windows stdio MCP launch with read-only bundle, writable pluginData and temp, and network denied unless authorized", () => {
    const offlineOptions = createConfinementOptions();
    const offlineLaunch = prepareWindowsMcpConfinedLaunch(
      {
        executable: "C:\\Program Files\\nodejs\\node.exe",
        args: ["C:\\Plugins\\demo\\server.mjs"],
        cwd: "C:\\Plugins\\demo",
        allowRead: ["C:\\Plugins\\demo"],
        allowWrite: ["C:\\OctantData\\plugin-data\\demo"],
        temporaryDirectory: "C:\\OctantTemp\\mcp-offline",
        allowNetwork: false,
      },
      offlineOptions,
    );
    expect(offlineLaunch.command).toBe(offlineOptions.launcherPath);
    expect(offlineLaunch.args).toEqual([
      "--container",
      "Octant.Confined.0123456789abcdef0123456789abcdef",
      "--grant-read",
      "C:\\Plugins\\demo",
      "--grant-modify",
      "C:\\OctantTemp\\mcp-offline",
      "--grant-modify",
      "C:\\OctantData\\plugin-data\\demo",
      "--grant-read",
      "C:\\Program Files\\nodejs",
      "--cwd",
      "C:\\Plugins\\demo",
      "--",
      "C:\\Program Files\\nodejs\\node.exe",
      "C:\\Plugins\\demo\\server.mjs",
    ]);
    expect(offlineLaunch.args).not.toContain("--capability");

    const dataCwdLaunch = prepareWindowsMcpConfinedLaunch(
      {
        executable: "C:\\Program Files\\nodejs\\node.exe",
        args: ["C:\\Plugins\\demo\\server.mjs"],
        cwd: "C:\\OctantData\\plugin-data\\demo\\work",
        allowRead: ["C:\\Plugins\\demo"],
        allowWrite: ["C:\\OctantData\\plugin-data\\demo"],
        temporaryDirectory: "C:\\OctantTemp\\mcp-data-cwd",
        allowNetwork: true,
      },
      createConfinementOptions({ launchId: "abcdef0123456789abcdef0123456789" }),
    );
    expect(dataCwdLaunch.args).toContain("internetClient");
    expect(dataCwdLaunch.args).toContain("privateNetworkClientServer");
    expect(dataCwdLaunch.args).toContain("--cwd");
    expect(dataCwdLaunch.args).toContain("C:\\OctantData\\plugin-data\\demo\\work");
  });

  it("refuses Windows MCP confinement on missing launcher, loopback proxies, non-.exe commands, secret paths, and read-only overlaps", () => {
    const baseInput = {
      executable: "C:\\Program Files\\nodejs\\node.exe",
      args: ["C:\\Plugins\\demo\\server.mjs"],
      cwd: "C:\\Plugins\\demo",
      allowRead: ["C:\\Plugins\\demo"],
      allowWrite: ["C:\\OctantData\\plugin-data\\demo"],
      temporaryDirectory: "C:\\OctantTemp\\mcp-1",
      allowNetwork: false,
    };

    expect(() => prepareWindowsMcpConfinedLaunch(baseInput, undefined)).toThrow(
      ProcessConfinementError,
    );
    expect(() =>
      buildWindowsMcpConfinementInput({ ...baseInput, allowLoopbackPorts: [43210] }),
    ).toThrow(/loopback egress proxies/i);
    expect(() =>
      buildWindowsMcpConfinementInput({ ...baseInput, executable: "C:\\Plugins\\demo\\run.cmd" }),
    ).toThrow(/\.exe/i);

    // Every overlap direction between writable roots and read-only bundle must refuse.
    for (const overlapping of [
      { allowWrite: ["C:\\Plugins"] },
      { allowWrite: ["C:\\Plugins\\demo"] },
      { allowWrite: ["C:\\Plugins\\demo\\sub"] },
      { temporaryDirectory: "C:\\Plugins\\demo\\tmp" },
    ]) {
      expect(() =>
        prepareWindowsMcpConfinedLaunch(
          { ...baseInput, ...overlapping },
          createConfinementOptions(),
        ),
      ).toThrow(ProcessConfinementError);
    }

    // Secret-guard path refusal.
    expect(() =>
      prepareWindowsMcpConfinedLaunch(
        { ...baseInput, allowRead: ["C:\\Plugins\\demo", "C:\\Users\\alice\\.ssh"] },
        createConfinementOptions(),
      ),
    ).toThrow(ProcessConfinementError);
  });

  it("plans a Windows Canvas export launch with active-process-limit 1 and refuses invalid or overlapping configurations", () => {
    const baseInput = {
      executable: "C:\\Program Files\\Octant\\Octant.exe",
      args: [
        "C:\\OctantTemp\\export-1\\canvas-export-bootstrap.mjs",
        "C:\\Plugins\\export\\index.mjs",
      ],
      packageRoot: "C:\\Plugins\\export",
      temporaryDirectory: "C:\\OctantTemp\\export-1",
      homeDirectory: "C:\\Users\\alice",
    };

    const launch = prepareWindowsCanvasExportConfinedLaunch(
      baseInput,
      createConfinementOptions({ launchId: "11112222333344445555666677778888" }),
    );
    expect(launch.args).toEqual([
      "--container",
      "Octant.Confined.11112222333344445555666677778888",
      "--grant-read",
      "C:\\Plugins\\export",
      "--grant-modify",
      "C:\\OctantTemp\\export-1",
      "--grant-read",
      "C:\\Program Files\\Octant",
      "--active-process-limit",
      "1",
      "--cwd",
      "C:\\Plugins\\export",
      "--",
      "C:\\Program Files\\Octant\\Octant.exe",
      "C:\\OctantTemp\\export-1\\canvas-export-bootstrap.mjs",
      "C:\\Plugins\\export\\index.mjs",
    ]);
    expect(launch.args).not.toContain("--capability");

    expect(() => prepareWindowsCanvasExportConfinedLaunch(baseInput, undefined)).toThrow(
      ProcessConfinementError,
    );
    expect(() =>
      buildWindowsCanvasExportConfinementInput({
        ...baseInput,
        executable: "C:\\Program Files\\Octant\\runner.cmd",
      }),
    ).toThrow(/\.exe/i);
    expect(() =>
      buildWindowsCanvasExportConfinementInput({
        ...baseInput,
        temporaryDirectory: "C:\\Plugins\\export\\tmp",
      }),
    ).toThrow(/must not overlap/i);
    expect(() =>
      buildWindowsCanvasExportConfinementInput({
        ...baseInput,
        temporaryDirectory: "C:\\Users",
      }),
    ).toThrow(/must not contain the home directory/i);
  });
});

describe.runIf(process.platform === "win32")("Windows MCP session manager supervision", () => {
  function snapshot(threadId: string) {
    return {
      sequence: 1,
      snapshotAt: "2026-12-11T00:00:00.000Z",
      scope: {
        hostId: "local",
        mode: "code",
        projectId: null,
        threadId,
        providerFamily: "openai-compatible",
      },
      catalogEpoch: `sha256:${"a".repeat(64)}`,
      catalogStatus: "available",
      stale: false,
      packages: [
        {
          extensionId: "15000000-0000-4000-8000-000000000001",
          packageId: "15000000-0000-4000-8000-000000000002",
          slug: "win-mcp-plugin",
          displayName: "win-mcp-plugin",
          stateVersion: 1,
          version: "1.0.0",
          digest: `sha256:${"c".repeat(64)}`,
          source: { kind: "local-folder", sourceRef: "local-win-test" },
          components: [
            {
              component: {
                id: "mcp-win",
                kind: "mcp-server",
                displayName: "win",
                declaredCapabilities: ["mcp"],
                entryPoint: "mcp.json",
              },
              effectiveState: { kind: "effective" },
            },
          ],
        },
      ],
      collisions: [],
    } as never;
  }

  it("emits a windows-appcontainer sandbox and refuses loopback egress proxies and .cmd commands before supervisor launch", async () => {
    const root = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-win-mcp-mgr-")));
    temporaryDirectories.push(root);
    const pluginRoot = join(root, "plugin");
    const pluginDataRoot = join(root, "plugin-data");
    mkdirSync(pluginRoot, { recursive: true });
    mkdirSync(pluginDataRoot, { recursive: true });
    writeFileSync(join(pluginRoot, "server.exe"), "");

    const launches: ExtensionRuntimeStartInput[] = [];
    const supervisedSupervisor = {
      startInteractive: async (input: ExtensionRuntimeStartInput) => {
        launches.push(input);
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        stdin.on("data", (chunk: Buffer) => {
          const line = String(chunk).split("\n")[0] ?? "{}";
          const message = JSON.parse(line) as { id?: number; method?: string };
          if (message.id === undefined) return;
          stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: message.id,
              result: message.method === "tools/list" ? { tools: [] } : { ok: true },
            })}\n`,
          );
        });
        return {
          receipt: { state: "ready" },
          process: {
            pid: 9010,
            ready: Promise.resolve(),
            wait: new Promise(() => undefined),
            stop: async () => undefined,
            cancel: async () => undefined,
            stdin,
            stdout,
            once: () => undefined,
          },
        } as never;
      },
    };

    const allowedManager = new AgentPluginMcpSessionManager({
      platform: "win32",
      store: {
        contentRoot: () => pluginRoot,
        pluginDataRoot: () => pluginDataRoot,
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { win: { type: "stdio", command: "./server.exe" } },
          }),
      },
      stdioSupervisor: supervisedSupervisor,
    });
    await allowedManager.reconcile(snapshot("thread-win-ok"));
    expect(launches).toHaveLength(1);
    expect(launches[0]?.sandbox?.kind).toBe("windows-appcontainer");
    if (launches[0]?.sandbox?.kind === "windows-appcontainer") {
      expect(launches[0].sandbox.allowNetwork).toBe(false);
      expect(launches[0].sandbox.allowRead).toEqual([pluginRoot]);
      expect(launches[0].sandbox.allowWrite).toHaveLength(1);
    }
    await allowedManager.drainAll();

    // Egress proxy refusal on Windows AppContainer before starting any process.
    const proxyRefusedLaunches = launches.length;
    const proxiedManager = new AgentPluginMcpSessionManager({
      platform: "win32",
      egressHostsForSource: () => ["api.example.com"],
      store: {
        contentRoot: () => pluginRoot,
        pluginDataRoot: () => pluginDataRoot,
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { win: { type: "stdio", command: "./server.exe" } },
          }),
      },
      stdioSupervisor: supervisedSupervisor,
    });
    await proxiedManager.reconcile(snapshot("thread-win-proxy"));
    expect(launches).toHaveLength(proxyRefusedLaunches);
    await proxiedManager.drainAll();

    // Non-.exe (.cmd) refusal on Windows before starting any process.
    const cmdManager = new AgentPluginMcpSessionManager({
      platform: "win32",
      store: {
        contentRoot: () => pluginRoot,
        pluginDataRoot: () => pluginDataRoot,
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { win: { type: "stdio", command: "./server.cmd" } },
          }),
      },
      stdioSupervisor: supervisedSupervisor,
    });
    await cmdManager.reconcile(snapshot("thread-win-cmd"));
    expect(launches).toHaveLength(proxyRefusedLaunches);
    await cmdManager.drainAll();
  });
});

describe.runIf(process.platform === "win32" && windowsConfineLauncher !== undefined)(
  "live Windows AppContainer + Job Object confinement for executable extensions",
  () => {
    it("confines a stdio MCP process to read-only bundle, writable data/temp, denied sibling and loopback, and reaps on stop", async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-live-win-mcp-")));
      const leaseDir = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-live-win-lease-")));
      temporaryDirectories.push(root, leaseDir);
      const pluginRoot = join(root, "plugin");
      const pluginData = join(root, "plugin-data");
      const tempDir = join(root, "mcp-tmp");
      const siblingDir = join(root, "ungranted-sibling");
      mkdirSync(pluginRoot, { recursive: true });
      mkdirSync(pluginData, { recursive: true });
      mkdirSync(tempDir, { recursive: true });
      mkdirSync(siblingDir, { recursive: true });
      writeFileSync(join(pluginRoot, "manifest.txt"), "bundle-ok");
      writeFileSync(join(siblingDir, "canary.txt"), "secret-canary");

      const listener = createServer();
      await new Promise<void>((resolve) => listener.listen(0, "127.0.0.1", resolve));
      const address = listener.address();
      const portNumber = typeof address === "object" && address !== null ? address.port : 0;

      const probeScript = join(pluginRoot, "probe.mjs");
      writeFileSync(
        probeScript,
        [
          'import { readFileSync, writeFileSync } from "node:fs";',
          'import { createConnection } from "node:net";',
          "const [manifestPath, dataFile, tempFile, bundleWrite, siblingCanary, portText] = process.argv.slice(2);",
          "const result = {",
          "  bundleRead: false,",
          "  dataWrite: false,",
          "  tempWrite: false,",
          "  bundleWriteBlocked: false,",
          "  siblingReadBlocked: false,",
          "  loopbackBlocked: false,",
          "  hostSecretAbsent: process.env.OPENAI_API_KEY === undefined && process.env.OCTANT_BRIDGE_SECRET === undefined,",
          "};",
          'try { result.bundleRead = readFileSync(manifestPath, "utf8") === "bundle-ok"; } catch {}',
          'try { writeFileSync(dataFile, "ok"); result.dataWrite = true; } catch {}',
          'try { writeFileSync(tempFile, "ok"); result.tempWrite = true; } catch {}',
          'try { writeFileSync(bundleWrite, "tamper"); } catch { result.bundleWriteBlocked = true; }',
          'try { readFileSync(siblingCanary, "utf8"); } catch { result.siblingReadBlocked = true; }',
          "await new Promise((resolve) => {",
          "  const socket = createConnection({ host: '127.0.0.1', port: Number(portText) });",
          "  const timer = setTimeout(() => { socket.destroy(); result.loopbackBlocked = true; resolve(); }, 3000);",
          "  socket.once('connect', () => { clearTimeout(timer); socket.destroy(); resolve(); });",
          "  socket.once('error', () => { clearTimeout(timer); result.loopbackBlocked = true; resolve(); });",
          "});",
          "process.stdout.write(`${JSON.stringify(result)}\\n`);",
          "setInterval(() => undefined, 1000);",
        ].join("\n"),
      );

      const leaseStore = new WindowsConfinementLeaseStore({ leaseDirectory: leaseDir });
      const port = createNodeExtensionProcessPort({
        platform: "win32",
        shutdownTimeoutMs: 15_000,
        windowsConfinement: {
          launcherPath: realpathSync.native(windowsConfineLauncher ?? ""),
          leaseStore,
        },
        environment: {
          ...process.env,
          OPENAI_API_KEY: "sk-must-not-reach-mcp",
          OCTANT_BRIDGE_SECRET: "bridge-must-not-reach-mcp",
        },
      });

      const child = await port.start({
        extensionId: "51000000-0000-4000-8000-000000000001",
        packageId: "51000000-0000-4000-8000-000000000002",
        componentId: "mcp-live",
        version: "1.0.0",
        digest: `sha256:${"a".repeat(64)}`,
        command: realpathSync.native(process.execPath),
        args: [
          probeScript,
          join(pluginRoot, "manifest.txt"),
          join(pluginData, "state.txt"),
          join(tempDir, "scratch.txt"),
          join(pluginRoot, "tamper.txt"),
          join(siblingDir, "canary.txt"),
          String(portNumber),
        ],
        cwd: pluginRoot,
        env: { PLUGIN_ROOT: pluginRoot, PLUGIN_DATA: pluginData },
        maxOutputBytes: 8_192,
        readiness: "spawn",
        signal: new AbortController().signal,
        sandbox: {
          kind: "windows-appcontainer",
          scope: {
            hostId: "local",
            mode: "code",
            projectId: null,
            threadId: "live-win-mcp",
            providerFamily: "openai-compatible",
          },
          allowRead: [pluginRoot],
          allowWrite: [pluginData],
          temporaryDirectory: tempDir,
          allowNetwork: false,
        },
      });

      try {
        expect(child.stdout).toBeDefined();
        const observed = await readFirstJsonLine(
          child.stdout as NodeJS.ReadableStream,
          child.stderr,
        );
        expect(observed).toEqual({
          bundleRead: true,
          dataWrite: true,
          tempWrite: true,
          bundleWriteBlocked: true,
          siblingReadBlocked: true,
          loopbackBlocked: true,
          hostSecretAbsent: true,
        });
      } finally {
        await child.stop();
        listener.close();
      }

      expect(running(child.pid)).toBe(false);
      expect(readdirSync(leaseDir)).toEqual([]);
    }, 60_000);

    it("confines a Canvas export worker with staged bootstrap, read-only package, blocked child spawn, and clean lease teardown", async () => {
      const root = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-live-win-export-")));
      const leaseDir = realpathSync.native(mkdtempSync(join(tmpdir(), "octant-live-win-elease-")));
      temporaryDirectories.push(root, leaseDir);
      const packageRoot = join(root, "export-pkg");
      const tempDir = join(root, "export-tmp");
      const hostDir = join(root, "host-bootstrap");
      mkdirSync(packageRoot, { recursive: true });
      mkdirSync(tempDir, { recursive: true });
      mkdirSync(hostDir, { recursive: true });
      writeFileSync(join(packageRoot, "export.mjs"), "export const marker = 'export-ok';\n");
      const workerBootstrap = join(hostDir, "worker.mjs");
      writeFileSync(
        workerBootstrap,
        [
          'import { spawnSync } from "node:child_process";',
          'import { readFileSync, writeFileSync } from "node:fs";',
          'import { join } from "node:path";',
          "const [entryPath, packageRoot] = process.argv.slice(2);",
          "const result = {",
          "  packageRead: false,",
          "  tempWrite: false,",
          "  packageWriteBlocked: false,",
          "  childProcessBlocked: false,",
          "  callerSecretAbsent: process.env.SECRET_FROM_CALLER === undefined,",
          "};",
          'try { result.packageRead = readFileSync(entryPath, "utf8").includes("export-ok"); } catch {}',
          'try { writeFileSync(join(process.env.TEMP ?? "", "work.txt"), "ok"); result.tempWrite = true; } catch (error) { process.stderr.write(`tempWrite failed (${process.env.TEMP ?? ""}): ${String(error)}\\n`); }',
          'try { writeFileSync(join(packageRoot, "tamper.txt"), "no"); } catch { result.packageWriteBlocked = true; }',
          // Avoid default piped stdio inside an AppContainer: libuv retries
          // CreateNamedPipeW under ERROR_ACCESS_DENIED before reaching
          // CreateProcessW; `stdio: "ignore"` exercises the Job Object's
          // active-process-limit directly.
          'const spawned = spawnSync(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore", windowsHide: true });',
          "result.childProcessBlocked = spawned.error !== undefined || spawned.status !== 0;",
          "process.stdout.write(`${JSON.stringify(result)}\\n`);",
          "setInterval(() => undefined, 1000);",
        ].join("\n"),
      );

      const leaseStore = new WindowsConfinementLeaseStore({ leaseDirectory: leaseDir });
      const port = createNodeExtensionProcessPort({
        platform: "win32",
        shutdownTimeoutMs: 15_000,
        windowsConfinement: {
          launcherPath: realpathSync.native(windowsConfineLauncher ?? ""),
          leaseStore,
        },
      });

      const child = await port.start({
        extensionId: "52000000-0000-4000-8000-000000000001",
        packageId: "52000000-0000-4000-8000-000000000002",
        componentId: "export-live",
        version: "1.0.0",
        digest: `sha256:${"b".repeat(64)}`,
        command: realpathSync.native(process.execPath),
        args: [workerBootstrap, join(packageRoot, "export.mjs"), packageRoot],
        cwd: packageRoot,
        env: { SECRET_FROM_CALLER: "must-be-dropped" },
        maxOutputBytes: 8_192,
        readiness: "spawn",
        signal: new AbortController().signal,
        sandbox: {
          kind: "canvas-export",
          runtime: "bun",
          instanceId: "live-win-export",
          packageRoot,
          temporaryDirectory: tempDir,
          workerEntryPoint: workerBootstrap,
        },
      });

      try {
        expect(child.stdout).toBeDefined();
        const observed = await readFirstJsonLine(
          child.stdout as NodeJS.ReadableStream,
          child.stderr,
        );
        expect(observed).toEqual({
          packageRead: true,
          tempWrite: true,
          packageWriteBlocked: true,
          childProcessBlocked: true,
          callerSecretAbsent: true,
        });
      } finally {
        await child.stop();
      }

      expect(running(child.pid)).toBe(false);
      expect(readdirSync(leaseDir)).toEqual([]);
    }, 60_000);
  },
);
