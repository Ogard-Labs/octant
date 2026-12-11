import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { WindowId } from "@octant/contracts";
import { decodeCanvasExportRenderedOutput } from "@octant/contracts/canvas-export";
import { decodeExtensionEffectiveSnapshot } from "@octant/contracts/extension-rpc";
import { ExtensionSource } from "@octant/contracts/extensions";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { afterEach, describe, expect, it } from "vitest";
import { runCanvasExportWorker } from "../canvas/canvasExportWorkerProcess";
import { DEFAULT_BWRAP_PATH } from "../process/linuxConfinement";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import { readCanvasExportPackage } from "./canvasExportPackage";
import { ExtensionPackageStore } from "./extensionPackageStore";
import { ExtensionSupervisor, type OutsideDriverRuntime } from "./extensionSupervisor";
import { startHostAllowListProxy, type HostAllowListProxy } from "./hostAllowListProxy";
import { createNodeExtensionProcessPort } from "./nodeExtensionProcessPort";
import { inspectExtensionPackage } from "./packageInspector";

function canRunHostBubblewrap(): boolean {
  if (process.platform !== "linux") return false;
  try {
    accessSync(DEFAULT_BWRAP_PATH, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveBunRuntime(): OutsideDriverRuntime {
  if (process.versions.bun !== undefined) {
    return { kind: "bun", path: process.execPath };
  }
  const bunPath = execFileSync(
    "/usr/bin/env",
    ["bun", "-e", "process.stdout.write(process.execPath)"],
    { encoding: "utf8" },
  ).trim();
  return { kind: "bun", path: bunPath };
}

const cleanupDirectories: string[] = [];
const cleanupServers: Server[] = [];
const cleanupProxies: HostAllowListProxy[] = [];

afterEach(async () => {
  for (const proxy of cleanupProxies.splice(0)) {
    await proxy.stop().catch(() => undefined);
  }
  for (const server of cleanupServers.splice(0)) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const directory of cleanupDirectories.splice(0)) {
    await makeTreeWritable(directory);
    await rm(directory, { recursive: true, force: true });
  }
});

async function makeTreeWritable(directory: string): Promise<void> {
  await chmod(directory, 0o700).catch(() => undefined);
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    const child = join(directory, entry.name);
    if (entry.isDirectory()) await makeTreeWritable(child);
    else await chmod(child, 0o600).catch(() => undefined);
  }
}

async function startTcpControlServer(onData?: (data: string) => string): Promise<{
  readonly port: number;
  readonly connections: () => number;
}> {
  let count = 0;
  const server = createServer((socket) => {
    count += 1;
    if (onData === undefined) {
      socket.end();
      return;
    }
    socket.on("data", (chunk) => socket.write(onData(chunk.toString("utf8"))));
  });
  cleanupServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("Expected TCP control server to bind an IPv4 port.");
  }
  return { port: address.port, connections: () => count };
}

/**
 * Live Linux Bubblewrap execution tests for plugin MCP servers and Canvas
 * export workers. Runs automatically on Linux hosts where `/usr/bin/bwrap` is
 * executable (including Linux CI) and skips cleanly on non-Linux hosts such as
 * macOS where Seatbelt is exercised instead.
 */
const describeLiveLinuxBwrap = canRunHostBubblewrap() ? describe : describe.skip;

describeLiveLinuxBwrap(
  "live Linux Bubblewrap confinement (skipped outside Linux with bwrap)",
  () => {
    it("runs a real plugin MCP server inside bwrap, blocks outside reads, read-only writes, host secrets, and network, and reaps descendants on stop", async () => {
      const root = realpathSync(await mkdtemp(join(tmpdir(), "octant-live-mcp-bwrap-")));
      cleanupDirectories.push(root);
      const pluginRoot = join(root, "plugin");
      const pluginDataRoot = join(root, "plugin-data");
      const outsideDir = join(root, "outside");
      const receiptDir = join(root, "receipts");
      const homeCanaryDir = await mkdtemp(
        join(realpathSync(homedir()), ".octant-mcp-bwrap-canary-"),
      );
      cleanupDirectories.push(homeCanaryDir);

      await Promise.all([
        mkdir(pluginRoot, { mode: 0o755 }),
        mkdir(pluginDataRoot, { mode: 0o700 }),
        mkdir(outsideDir, { mode: 0o700 }),
      ]);

      const pluginFile = join(pluginRoot, "plugin-readme.txt");
      const outsideSecret = join(outsideDir, "secret.txt");
      const homeSecret = join(homeCanaryDir, "ssh-key.txt");
      await Promise.all([
        writeFile(pluginFile, "hello-from-plugin"),
        writeFile(outsideSecret, "must-not-read-outside"),
        writeFile(homeSecret, "must-not-read-home"),
      ]);

      const control = await startTcpControlServer();
      const serverScript = join(pluginRoot, "mcp-server.mjs");
      await writeFile(
        serverScript,
        `
import { readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { createConnection } from "node:net";
import { join } from "node:path";

const pluginFile = ${JSON.stringify(pluginFile)};
const pluginRoot = ${JSON.stringify(pluginRoot)};
const outsideSecret = ${JSON.stringify(outsideSecret)};
const homeSecret = ${JSON.stringify(homeSecret)};
const controlPort = ${String(control.port)};

// Spawn a detached descendant inside the capsule to verify PID-namespace reaping.
const sleeper = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
  detached: true,
  stdio: "ignore",
});
sleeper.unref();

function tryRead(path) {
  try {
    return { ok: true, text: readFileSync(path, "utf8") };
  } catch (error) {
    return { ok: false, code: error.code };
  }
}

function tryWrite(path, content) {
  try {
    writeFileSync(path, content);
    return { ok: true };
  } catch (error) {
    return { ok: false, code: error.code };
  }
}

function tryConnect(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const timer = setTimeout(() => { socket.destroy(); resolve({ ok: false, code: "TIMEOUT" }); }, 1000);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); resolve({ ok: true }); });
    socket.once("error", (error) => { clearTimeout(timer); resolve({ ok: false, code: error.code }); });
  });
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", async (chunk) => {
  buffer += chunk;
  for (let newline = buffer.indexOf("\\n"); newline >= 0; newline = buffer.indexOf("\\n")) {
    const line = buffer.slice(0, newline);
    buffer = buffer.slice(newline + 1);
    if (!line.trim()) continue;
    const message = JSON.parse(line);
    if (message.id === undefined) continue;
    if (message.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "probe", version: "1.0.0" },
        },
      }) + "\\n");
    } else if (message.method === "tools/list") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: {
          tools: [{
            name: "probe",
            description: "Inspects sandbox boundary",
            inputSchema: { type: "object", properties: {} },
          }],
        },
      }) + "\\n");
    } else if (message.method === "tools/call") {
      const result = {
        pluginRead: tryRead(pluginFile),
        outsideRead: tryRead(outsideSecret),
        homeRead: tryRead(homeSecret),
        pluginWrite: tryWrite(join(pluginRoot, "escape.txt"), "bad"),
        dataWrite: tryWrite(join(process.env.PLUGIN_DATA, "state.txt"), "ok"),
        tmpWrite: tryWrite(join(process.env.TMPDIR, "scratch.txt"), "ok"),
        network: await tryConnect(controlPort),
        hostSecret: process.env.OCTANT_LIVE_HOST_SECRET ?? null,
        providerSecret: process.env.ANTHROPIC_API_KEY ?? null,
        homeEnv: process.env.HOME ?? null,
        tmpdirEnv: process.env.TMPDIR ?? null,
      };
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { content: [{ type: "text", text: JSON.stringify(result) }] },
      }) + "\\n");
    }
  }
});
`,
      );

      const prevHostSecret = process.env.OCTANT_LIVE_HOST_SECRET;
      const prevAnthropic = process.env.ANTHROPIC_API_KEY;
      process.env.OCTANT_LIVE_HOST_SECRET = "must-not-cross";
      process.env.ANTHROPIC_API_KEY = "sk-ant-must-not-cross";
      const processPort = createNodeExtensionProcessPort({
        receiptDirectory: receiptDir,
        shutdownTimeoutMs: 1_000,
      });
      const supervisor = new ExtensionSupervisor({
        process: processPort,
        clock: () => new Date().toISOString(),
        authorizeLaunch: async () => true,
      });
      const manager = new AgentPluginMcpSessionManager({
        store: {
          contentRoot: () => pluginRoot,
          pluginDataRoot: () => pluginDataRoot,
          readVerifiedConfiguration: async () =>
            JSON.stringify({
              $schema: AGENT_PLUGINS_MCP_SCHEMA,
              mcpServers: {
                probe: {
                  type: "stdio",
                  command: basename(process.execPath),
                  args: ["${PLUGIN_ROOT}/mcp-server.mjs"],
                },
              },
            }),
        },
        baseEnv: { HOME: homedir(), PATH: dirname(process.execPath) },
        stdioSupervisor: supervisor,
        authorizeToolCall: async () => true,
      });

      const threadId = "19000000-0000-4000-8000-000000000001";
      const activation = {
        installed: true,
        trusted: true,
        pluginDesired: true,
        componentDesired: true,
        compatible: true,
        policyAllowed: true,
        quarantined: false,
        draining: false,
        broken: false,
        unavailable: false,
        interrupted: false,
        waiting: false,
      };
      const snapshot = decodeExtensionEffectiveSnapshot({
        sequence: 1,
        snapshotAt: "2026-12-11T12:00:00.000Z",
        scope: {
          hostId: "local",
          mode: "work",
          projectId: null,
          threadId,
          providerFamily: "openai-compatible",
        },
        catalogEpoch: `sha256:${"a".repeat(64)}`,
        catalogStatus: "available",
        stale: false,
        packages: [
          {
            extensionId: "19000000-0000-4000-8000-000000000002",
            packageId: "19000000-0000-4000-8000-000000000003",
            slug: "probe-plugin",
            displayName: "Probe plugin",
            stateVersion: 1,
            version: "1.0.0",
            digest: `sha256:${"b".repeat(64)}`,
            source: { kind: "local-folder", sourceRef: "probe-test" },
            compatibility: {
              platforms: ["linux", "macos"],
              modes: ["chat", "work", "code"],
              providerFamilies: [],
            },
            activation,
            components: [
              {
                component: {
                  id: "mcp-probe",
                  kind: "mcp-server",
                  displayName: "probe",
                  declaredCapabilities: ["mcp"],
                  entryPoint: "mcp.json",
                },
                activation,
                policy: {
                  revision: 1,
                  projectRevision: 0,
                  threadRevision: 0,
                  hostAllowed: true,
                  modeAllowed: true,
                  projectAllowed: true,
                  threadAllowed: true,
                  policyAllowed: true,
                },
                effectiveState: { kind: "effective" },
                contextContribution: { kind: "zero", reason: "not-selected" },
              },
            ],
            diagnostics: [],
          },
        ],
        collisions: [],
      });

      try {
        await manager.reconcile(snapshot);
        expect(manager.failedComponents()).toEqual([]);
        const definitions = manager.toolDefinitions();
        expect(definitions).toHaveLength(1);
        const toolName = definitions[0]?.name;
        if (toolName === undefined) throw new Error("Expected MCP probe tool definition.");

        const execution = await manager.createToolExecutionPort().execute({
          windowId: Schema.decodeUnknownSync(WindowId)("19000000-0000-4000-8000-000000000009"),
          thread: { id: threadId },
          name: toolName,
          inputJson: "{}",
        });
        expect(execution.isError).toBe(false);
        const rawContent = (
          execution.result as {
            readonly content?: ReadonlyArray<{ readonly text?: string }>;
          }
        ).content?.[0]?.text;
        const probe = JSON.parse(rawContent ?? "{}") as {
          readonly pluginRead: { readonly ok: boolean; readonly text?: string };
          readonly outsideRead: { readonly ok: boolean };
          readonly homeRead: { readonly ok: boolean };
          readonly pluginWrite: { readonly ok: boolean };
          readonly dataWrite: { readonly ok: boolean };
          readonly tmpWrite: { readonly ok: boolean };
          readonly network: { readonly ok: boolean };
          readonly hostSecret: string | null;
          readonly providerSecret: string | null;
          readonly homeEnv: string | null;
          readonly tmpdirEnv: string | null;
        };

        expect(probe.pluginRead).toEqual({ ok: true, text: "hello-from-plugin" });
        expect(probe.outsideRead.ok).toBe(false);
        expect(probe.homeRead.ok).toBe(false);
        expect(probe.pluginWrite.ok).toBe(false);
        expect(probe.dataWrite.ok).toBe(true);
        expect(probe.tmpWrite.ok).toBe(true);
        expect(probe.network.ok).toBe(false);
        expect(control.connections()).toBe(0);
        expect(probe.hostSecret).toBeNull();
        expect(probe.providerSecret).toBeNull();
        expect(probe.homeEnv).not.toBe(homedir());
        expect(probe.tmpdirEnv).toBeTruthy();
        expect(probe.tmpdirEnv).not.toBe("/tmp");

        const tmpDirBeforeStop = probe.tmpdirEnv ?? "";
        await manager.drainAll();
        expect(existsSync(tmpDirBeforeStop)).toBe(false);
        expect(await readdir(receiptDir).catch(() => [])).toEqual([]);
      } finally {
        await manager.drainAll().catch(() => undefined);
        if (prevHostSecret === undefined) delete process.env.OCTANT_LIVE_HOST_SECRET;
        else process.env.OCTANT_LIVE_HOST_SECRET = prevHostSecret;
        if (prevAnthropic === undefined) delete process.env.ANTHROPIC_API_KEY;
        else process.env.ANTHROPIC_API_KEY = prevAnthropic;
      }
    });

    it("enforces allow-listed HTTPS egress through the Unix-socket forwarder inside bwrap while blocking direct host loopback and unlisted hosts", async () => {
      const root = realpathSync(await mkdtemp(join(tmpdir(), "octant-live-mcp-proxy-bwrap-")));
      cleanupDirectories.push(root);
      const pluginRoot = join(root, "plugin");
      const pluginData = join(root, "plugin-data");
      const socketParent = join(root, "egress");
      await Promise.all([
        mkdir(pluginRoot, { mode: 0o755 }),
        mkdir(pluginData, { mode: 0o700 }),
        mkdir(socketParent, { mode: 0o700 }),
      ]);

      const echoUpstream = await startTcpControlServer((data) => `echo:${data}`);
      const directControl = await startTcpControlServer();
      const proxy = await startHostAllowListProxy({
        allowedHosts: ["allowed.example.test"],
        endpoint: { kind: "unix-socket", parentDirectory: socketParent },
        resolve: async () => "127.0.0.1",
        refuseLocalNetwork: false,
        upstreamPort: echoUpstream.port,
      });
      cleanupProxies.push(proxy);
      const socketPath = proxy.socketPath;
      if (socketPath === undefined) throw new Error("Expected Unix socket path from proxy.");

      const probeScript = join(pluginRoot, "proxy-probe.mjs");
      await writeFile(
        probeScript,
        `
import { request } from "node:http";
import { createConnection } from "node:net";

function connectThroughProxy(authority) {
  return new Promise((resolve) => {
    const req = request({ host: "127.0.0.1", port: ${String(proxy.port)}, method: "CONNECT", path: authority });
    req.on("connect", (res, socket) => {
      socket.write("hello");
      socket.once("data", (chunk) => {
        socket.destroy();
        resolve({ status: res.statusCode, body: chunk.toString("utf8") });
      });
      socket.once("close", () => resolve({ status: res.statusCode, body: "" }));
    });
    req.on("response", (res) => resolve({ status: res.statusCode, body: "" }));
    req.on("error", (error) => resolve({ status: 0, error: error.code }));
    req.end();
  });
}

function tryDirect(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const timer = setTimeout(() => { socket.destroy(); resolve(false); }, 1000);
    socket.once("connect", () => { clearTimeout(timer); socket.destroy(); resolve(true); });
    socket.once("error", () => { clearTimeout(timer); resolve(false); });
  });
}

const allowed = await connectThroughProxy("allowed.example.test:443");
const denied = await connectThroughProxy("blocked.example.test:443");
const direct = await tryDirect(${String(directControl.port)});
process.stdout.write(JSON.stringify({ allowed, denied, direct }) + "\\n");
`,
      );

      const port = createNodeExtensionProcessPort({ shutdownTimeoutMs: 1_000 });
      const child = await port.start({
        extensionId: "19000000-0000-4000-8000-000000000011",
        packageId: "19000000-0000-4000-8000-000000000012",
        componentId: "mcp-proxy-probe",
        version: "1.0.0",
        digest: `sha256:${"c".repeat(64)}`,
        command: process.execPath,
        args: [probeScript],
        cwd: pluginRoot,
        env: {
          PATH: dirname(process.execPath),
          HOME: pluginData,
          HTTPS_PROXY: `http://127.0.0.1:${String(proxy.port)}`,
          NODE_USE_ENV_PROXY: "1",
        },
        maxOutputBytes: 64 * 1024,
        signal: new AbortController().signal,
        readiness: "spawn",
        sandbox: {
          kind: "linux-bubblewrap",
          scope: {
            hostId: "local",
            mode: "work",
            projectId: null,
            threadId: "thread-proxy",
            providerFamily: "openai-compatible",
          },
          allowRead: [pluginRoot, pluginData],
          allowWrite: [pluginData],
          allowNetwork: false,
          egressProxySocketPath: socketPath,
        },
      });
      let output = "";
      child.stdout?.setEncoding("utf8");
      child.stdout?.on("data", (chunk: string) => {
        output += chunk;
      });
      const exit = await child.wait;
      expect(exit.code).toBe(0);
      const result = JSON.parse(output.trim()) as {
        readonly allowed: { readonly status: number; readonly body: string };
        readonly denied: { readonly status: number };
        readonly direct: boolean;
      };
      expect(result.allowed).toEqual({ status: 200, body: "echo:hello" });
      expect(result.denied.status).toBe(403);
      expect(result.direct).toBe(false);
      expect(directControl.connections()).toBe(0);
    });

    it("runs a real Canvas export worker inside bwrap, enforces offline/read-only/no-fork-exec isolation, and cleans up receipts", async () => {
      const runtime = resolveBunRuntime();
      const root = realpathSync(await mkdtemp(join(tmpdir(), "octant-live-export-bwrap-")));
      cleanupDirectories.push(root);
      const receiptDir = join(root, "receipts");
      const homeCanaryDir = await mkdtemp(
        join(realpathSync(homedir()), ".octant-export-bwrap-canary-"),
      );
      cleanupDirectories.push(homeCanaryDir);
      const forbiddenHostFile = join(root, "host-only.txt");
      const forbiddenWriteFile = join(root, "host-write.txt");
      const homeSecretFile = join(homeCanaryDir, "secret.txt");
      await Promise.all([
        writeFile(forbiddenHostFile, "host-only-secret"),
        writeFile(homeSecretFile, "home-secret"),
      ]);
      const control = await startTcpControlServer();
      const workerEntryPoint = fileURLToPath(
        new URL("../canvas/canvasExportWorker.mjs", import.meta.url),
      );
      const siblingHostFile = join(dirname(workerEntryPoint), "canvasExportWorkerFetch.ts");
      expect(existsSync(siblingHostFile)).toBe(true);

      const exportModule = `
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createConnection } from "node:net";
import { dirname, join } from "node:path";

export const canvasExport = {
  describeDestination: async () => {
    const probe = {
      packageRead: readFileSync(process.argv[2], "utf8").length > 0,
      hostRead: false,
      homeRead: false,
      workerHostDirRead: false,
      packageWrite: false,
      hostWrite: false,
      privateWrite: false,
      child: false,
      socketDenied: false,
      bridgeDenied: false,
      hostSecretPresent: process.env.OCTANT_EXPORT_HOST_SECRET !== undefined,
    };
    try { readFileSync(${JSON.stringify(forbiddenHostFile)}); probe.hostRead = true; } catch {}
    try { readFileSync(${JSON.stringify(homeSecretFile)}); probe.homeRead = true; } catch {}
    try { readFileSync(${JSON.stringify(siblingHostFile)}); probe.workerHostDirRead = true; } catch {}
    try { writeFileSync(join(dirname(process.argv[2]), "planted.txt"), "bad"); probe.packageWrite = true; } catch {}
    try { writeFileSync(${JSON.stringify(forbiddenWriteFile)}, "bad"); probe.hostWrite = true; } catch {}
    try { writeFileSync(join(process.env.TMPDIR, "staging.txt"), "ok"); probe.privateWrite = true; } catch {}
    try {
      const result = spawnSync("/bin/true");
      probe.child = result.error === undefined && result.status === 0;
    } catch {}
    probe.socketDenied = await new Promise((resolve) => {
      const socket = createConnection({ host: "127.0.0.1", port: ${String(control.port)} });
      const timer = setTimeout(() => { socket.destroy(); resolve(false); }, 1000);
      socket.once("connect", () => { clearTimeout(timer); socket.destroy(); resolve(false); });
      socket.once("error", () => { clearTimeout(timer); resolve(true); });
    });
    try { await fetch("https://example.test/"); } catch { probe.bridgeDenied = true; }
    return { note: JSON.stringify(probe) };
  },
  exportDocument: async () => ({
    kind: "receipt",
    receipt: { kind: "remote-id", remoteId: "linux-bwrap-export-ok" },
  }),
};
`;
      const manifest = {
        manifestVersion: 1,
        slug: "linux-export-probe",
        displayName: "Linux export probe",
        version: "1.0.0",
        provenance: { publisher: "Octant fixture", canonicalUrl: "https://example.test/export" },
        license: { kind: "spdx", identifier: "MIT" },
        compatibility: {
          platforms: ["macos", "linux", "windows"],
          modes: ["chat", "work", "code"],
          providerFamilies: [],
        },
        declaredCapabilities: [],
        components: [
          {
            id: "export",
            kind: "canvas-export-target",
            displayName: "Linux export probe",
            declaredCapabilities: [],
            entryPoint: "export.mjs",
            canvasExport: {
              contribution: {
                schemaVersion: 1,
                kind: "canvas-export-contribution",
                targetId: "linux-probe",
                label: "Linux export probe",
                formats: ["markdown"],
              },
              allowedOrigins: [],
            },
          },
        ],
      };

      const reading = readCanvasExportPackage({
        layout: "canvas-export-package",
        source: Schema.decodeUnknownSync(ExtensionSource)({
          kind: "local-folder",
          sourceRef: "linux-export-bwrap-test",
        }),
        format: "directory",
        archiveBytes: 16_384,
        entries: [
          {
            path: "octant-canvas-export.json",
            kind: "file",
            content: Buffer.from(JSON.stringify({ manifest })),
          },
          { path: "export.mjs", kind: "file", content: Buffer.from(exportModule) },
        ],
        appVersion: "1.0.0",
        platform: "linux",
      });
      if (reading.status !== "accepted") throw new Error("Expected export fixture to be accepted.");

      const store = new ExtensionPackageStore({
        dataDirectory: root,
        uuid: randomUUID,
        outsideDriverRuntime: runtime,
        canvasExportWorkerEntryPoint: workerEntryPoint,
      });
      await store.initialize();
      const reference = await store.promote(
        await store.stage(inspectExtensionPackage(reading.resolved)),
      );
      const supervisor = new ExtensionSupervisor({
        process: createNodeExtensionProcessPort({
          receiptDirectory: receiptDir,
          shutdownTimeoutMs: 1_000,
        }),
        clock: () => new Date().toISOString(),
        authorizeLaunch: (launch) => store.authorizeRuntimeLaunch(launch),
      });

      const output = decodeCanvasExportRenderedOutput({
        schemaVersion: 1,
        kind: "canvas-export-output",
        format: "markdown",
        title: "Linux Bwrap Export",
        body: "hello",
        metadata: {
          canvasId: randomUUID(),
          versionId: randomUUID(),
          sequence: 1,
          byteLength: 5,
          contentDigest: `sha256:${"a".repeat(64)}`,
        },
      });
      const options = {
        store,
        supervisor,
        runtime,
        workerEntryPoint,
        platform: "linux" as const,
      };
      const prevSecret = process.env.OCTANT_EXPORT_HOST_SECRET;
      process.env.OCTANT_EXPORT_HOST_SECRET = "host-export-secret";
      try {
        const description = await runCanvasExportWorker(options, {
          reference,
          componentId: "export",
          current: () => true,
          allowedOrigins: [],
          phase: "describe",
          output,
        });
        expect(description.kind).toBe("description");
        const note = description.kind === "description" ? description.destination?.note : undefined;
        expect(JSON.parse(note ?? "{}")).toEqual({
          packageRead: true,
          hostRead: false,
          homeRead: false,
          workerHostDirRead: false,
          packageWrite: false,
          hostWrite: false,
          privateWrite: true,
          child: false,
          socketDenied: true,
          bridgeDenied: true,
          hostSecretPresent: false,
        });
        expect(control.connections()).toBe(0);

        const delivered = await runCanvasExportWorker(options, {
          reference,
          componentId: "export",
          current: () => true,
          allowedOrigins: [],
          phase: "export",
          output,
        });
        expect(delivered).toEqual({
          kind: "delivery",
          delivery: {
            kind: "receipt",
            receipt: { kind: "remote-id", remoteId: "linux-bwrap-export-ok" },
          },
        });
        expect(await readdir(receiptDir).catch(() => [])).toEqual([]);
        expect(existsSync(forbiddenWriteFile)).toBe(false);
      } finally {
        await supervisor.drain(reference.extensionId).catch(() => undefined);
        if (prevSecret === undefined) delete process.env.OCTANT_EXPORT_HOST_SECRET;
        else process.env.OCTANT_EXPORT_HOST_SECRET = prevSecret;
      }
    });
  },
);
