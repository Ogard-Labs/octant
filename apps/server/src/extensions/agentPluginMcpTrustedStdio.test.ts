import { chmod, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ExtensionEffectiveSnapshot } from "@octant/contracts/extension-rpc";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentPluginMcpSessionManager,
  approvedAgentPluginMcpBaseEnvironment,
} from "./agentPluginMcpSessionManager";
import { ExtensionPackageStore } from "./extensionPackageStore";
import {
  ExtensionSupervisor,
  type ExtensionProcessStartInput,
  type ExtensionRuntimeStartInput,
} from "./extensionSupervisor";
import {
  calculateExtensionPackageDigest,
  inspectExtensionPackage,
  type ExtensionArchiveEntry,
} from "./packageInspector";

const tempDirs: string[] = [];

async function makeWritable(directory: string): Promise<void> {
  await chmod(directory, 0o700).catch(() => undefined);
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) await makeWritable(join(directory, entry.name));
    else await chmod(join(directory, entry.name), 0o600).catch(() => undefined);
  }
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map(async (dir) => {
      await makeWritable(dir);
      await rm(dir, { recursive: true, force: true });
    }),
  );
});

function createFakeMcpSupervisor() {
  const launches: ExtensionRuntimeStartInput[] = [];
  let stopCount = 0;
  const startInteractive = vi.fn(async (input: ExtensionRuntimeStartInput) => {
    launches.push(input);
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const listeners: Array<() => void> = [];
    stdin.on("data", (chunk: Buffer) => {
      for (const line of chunk.toString("utf8").split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const msg = JSON.parse(trimmed) as { readonly id?: number; readonly method?: string };
        if (msg.method === "initialize" && msg.id !== undefined) {
          stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                protocolVersion: "2025-03-26",
                capabilities: { tools: {} },
                serverInfo: { name: "fake-stdio", version: "1.0.0" },
              },
            })}\n`,
          );
        } else if (msg.method === "tools/list" && msg.id !== undefined) {
          stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result: {
                tools: [
                  {
                    name: "ping",
                    description: "Ping tool",
                    inputSchema: { type: "object", properties: {} },
                  },
                ],
              },
            })}\n`,
          );
        }
      }
    });
    return {
      process: {
        pid: 4242,
        ready: Promise.resolve(),
        wait: new Promise(() => undefined),
        stop: async () => {
          stopCount += 1;
          stdin.end();
          stdout.end();
        },
        stdin,
        stdout,
        once: (_event: "exit", listener: () => void) => {
          listeners.push(listener);
        },
      },
    } as never;
  });
  return {
    supervisor: { startInteractive },
    launches,
    stopCount: () => stopCount,
  };
}

function makeEffectiveSnapshot(sourceRef: string): ExtensionEffectiveSnapshot {
  return {
    sequence: 1 as never,
    snapshotAt: "2026-07-28T12:00:00.000Z" as never,
    scope: {
      hostId: "local" as never,
      mode: "code",
      projectId: "55000000-0000-4000-8000-000000000001" as never,
      threadId: "55000000-0000-4000-8000-000000000002" as never,
      providerFamily: "codex",
    },
    catalogEpoch: `sha256:${"a".repeat(64)}` as never,
    catalogStatus: "available",
    stale: false,
    packages: [
      {
        extensionId: "42700000-0000-4000-8000-000000000001" as never,
        packageId: "42700000-0000-4000-8000-000000000002" as never,
        slug: "custom-launcher" as never,
        displayName: "Custom Launcher",
        version: "1.0.0" as never,
        digest: `sha256:${"b".repeat(64)}` as never,
        source: { kind: "user-added", sourceRef: sourceRef as never },
        components: [
          {
            component: {
              id: "mcp-custom" as never,
              kind: "mcp-server",
              displayName: "custom",
              entryPoint: "mcp.json",
            },
            effectiveState: { kind: "effective" },
            contextContribution: { kind: "zero", reason: "not-applicable" },
          },
        ],
      },
    ],
  } as unknown as ExtensionEffectiveSnapshot;
}

describe("AgentPluginMcpSessionManager Strict vs non-Strict trusted stdio", () => {
  it("keeps Strict refusal for shebang/npx launchers while allowing hand-added stdio outside Strict with opt-in network reach", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-mcp-strict-vs-relaxed-"));
    tempDirs.push(dir);
    const binDir = join(dir, "bin");
    const pluginRoot = join(dir, "plugin");
    const pluginDataRoot = join(dir, "data");
    await mkdir(binDir, { recursive: true });
    await mkdir(pluginRoot, { recursive: true });
    await mkdir(pluginDataRoot, { recursive: true });

    const launcher = join(binDir, "npx");
    await writeFile(launcher, "#!/usr/bin/env node\nconsole.log('noop');\n", "utf8");
    await chmod(launcher, 0o755);

    const mcpJson = JSON.stringify({
      $schema: AGENT_PLUGINS_MCP_SCHEMA,
      mcpServers: {
        custom: { type: "stdio", command: "npx", args: ["-y", "example-mcp"], env: {} },
      },
    });
    const fakeStore = {
      contentRoot: () => pluginRoot,
      readVerifiedConfiguration: async () => mcpJson,
      pluginDataRoot: () => pluginDataRoot,
    };
    const sourceRef = "local-folder:custom-launcher";

    // Under Strict (on macOS): `npx` is not on approved baseEnv PATH (or refused as shebang) and never launches.
    const strictFake = createFakeMcpSupervisor();
    const strictManager = new AgentPluginMcpSessionManager({
      store: fakeStore,
      stdioSupervisor: strictFake.supervisor,
      platform: "darwin",
      baseEnv: { PATH: binDir, HOME: dir },
      hostPath: binDir,
      isUserAddedSource: (ref) => ref === sourceRef,
      addedByHandSource: (ref) => ref === sourceRef,
      allowNetworkForSource: (ref) => ref === sourceRef,
      strictForScope: () => true,
    });
    await strictManager.reconcile(makeEffectiveSnapshot(sourceRef));
    expect(strictFake.launches).toHaveLength(0);
    expect(strictManager.failedComponents()[0]?.reason).toMatch(/launcher script|sandbox/);

    // Outside Strict: the same hand-added `npx` server launches under trusted-host-stdio with network reach.
    let strictMode = false;
    const relaxedFake = createFakeMcpSupervisor();
    const manager = new AgentPluginMcpSessionManager({
      store: fakeStore,
      stdioSupervisor: relaxedFake.supervisor,
      platform: "darwin",
      baseEnv: { PATH: "/usr/bin:/bin", HOME: dir },
      hostPath: binDir,
      isUserAddedSource: (ref) => ref === sourceRef,
      addedByHandSource: (ref) => ref === sourceRef,
      allowNetworkForSource: (ref) => ref === sourceRef,
      strictForScope: () => strictMode,
    });
    await manager.reconcile(makeEffectiveSnapshot(sourceRef));
    expect(relaxedFake.launches).toHaveLength(1);
    expect(relaxedFake.launches[0]?.command).toBe(launcher);
    // Confined baseEnv PATH must NOT leak into relaxed launch.env (which would
    // overwrite host PATH in nodeExtensionProcessPort when server declared no PATH).
    expect(relaxedFake.launches[0]?.env.PATH).toBeUndefined();
    expect(relaxedFake.launches[0]?.sandbox).toMatchObject({
      kind: "trusted-host-stdio",
      allowNetwork: true,
      hostPath: binDir,
    });
    expect(manager.sessions()).toHaveLength(1);
    expect(manager.sessions()[0]?.reach).toBe("network");
    expect(manager.sessions()[0]?.strict).toBe(false);

    // Turning Strict back on immediately retires the relaxed session and refuses relaunch.
    strictMode = true;
    await manager.reconcile(makeEffectiveSnapshot(sourceRef));
    expect(relaxedFake.stopCount()).toBe(1);
    expect(manager.sessions()).toHaveLength(0);
    expect(manager.failedComponents()).toHaveLength(1);

    await manager.drainAll();
  });

  it("authorizes host-PATH executables through real ExtensionPackageStore + ExtensionSupervisor and preserves host PATH vs explicit overrides", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-mcp-real-store-"));
    tempDirs.push(dir);
    const dataDirectory = join(dir, "data");
    const binDir = join(dir, "user-bin");
    await mkdir(dataDirectory, { recursive: true });
    await mkdir(binDir, { recursive: true });

    const uvx = join(binDir, "uvx");
    await writeFile(uvx, "#!/bin/sh\nexit 0\n", "utf8");
    await chmod(uvx, 0o755);

    const store = new ExtensionPackageStore({
      dataDirectory,
      uuid: () => "11111111-1111-4111-8111-111111111111",
    });
    await store.initialize();

    const mcpJson = JSON.stringify({
      $schema: AGENT_PLUGINS_MCP_SCHEMA,
      mcpServers: {
        custom: { type: "stdio", command: "uvx", args: ["example-mcp"], env: { FOO: "bar" } },
      },
    });
    const entries: ReadonlyArray<ExtensionArchiveEntry> = [
      {
        path: "mcp.json",
        kind: "file",
        content: new TextEncoder().encode(mcpJson),
        executable: false,
      },
    ];
    const extensionId = "42700000-0000-4000-8000-000000000001";
    const packageId = "42700000-0000-4000-8000-000000000002";
    const sourceRef = "local-folder:custom-uvx";
    const manifest = {
      manifestVersion: 1,
      extensionId,
      packageId,
      slug: "custom-uvx",
      displayName: "Custom UVX",
      version: "1.0.0",
      digest: `sha256:${"0".repeat(64)}`,
      source: { kind: "user-added", sourceRef },
      provenance: {
        canonicalUrl: "https://example.com/custom-uvx",
        publisher: "Local",
        reviewed: true,
      },
      license: { kind: "spdx", identifier: "MIT" },
      compatibility: {
        platforms: ["macos", "linux", "windows"],
        modes: ["code"],
        providerFamilies: [],
      },
      declaredCapabilities: ["mcp"],
      components: [
        {
          id: "mcp-custom",
          kind: "mcp-server",
          displayName: "custom",
          declaredCapabilities: ["mcp"],
          configurationReference: "mcp.json",
        },
      ],
    };
    manifest.digest = calculateExtensionPackageDigest(manifest, entries);
    const inspected = inspectExtensionPackage({
      format: "directory",
      archiveBytes: 256,
      manifest,
      entries,
      expectedDigest: manifest.digest as never,
      appVersion: "1.0.0",
      platform: "darwin",
    });
    const promoted = await store.promote(await store.stage(inspected));

    const startedProcesses: ExtensionProcessStartInput[] = [];
    const supervisor = new ExtensionSupervisor({
      process: {
        start: async (input) => {
          startedProcesses.push(input);
          const stdin = new PassThrough();
          const stdout = new PassThrough();
          stdin.on("data", (chunk: Buffer) => {
            for (const line of chunk.toString("utf8").split("\n")) {
              const trimmed = line.trim();
              if (!trimmed) continue;
              const msg = JSON.parse(trimmed) as { readonly id?: number; readonly method?: string };
              if (msg.method === "initialize" && msg.id !== undefined) {
                stdout.write(
                  `${JSON.stringify({
                    jsonrpc: "2.0",
                    id: msg.id,
                    result: {
                      protocolVersion: "2025-03-26",
                      capabilities: { tools: {} },
                      serverInfo: { name: "uvx-mcp", version: "1.0.0" },
                    },
                  })}\n`,
                );
              } else if (msg.method === "tools/list" && msg.id !== undefined) {
                stdout.write(
                  `${JSON.stringify({
                    jsonrpc: "2.0",
                    id: msg.id,
                    result: { tools: [] },
                  })}\n`,
                );
              }
            }
          });
          return {
            pid: 5151,
            ready: Promise.resolve(),
            wait: new Promise(() => undefined),
            stop: async () => {
              stdin.end();
              stdout.end();
            },
            stdin,
            stdout,
            once: () => undefined,
          };
        },
        receipts: async () => [],
      },
      clock: () => "2026-07-28T12:00:00.000Z",
      authorizeLaunch: (input) => store.authorizeRuntimeLaunch(input),
    });

    const snapshot = makeEffectiveSnapshot(sourceRef);
    const pkg = snapshot.packages[0]!;
    const realSnapshot = {
      ...snapshot,
      packages: [{ ...pkg, digest: promoted.digest }],
    } as unknown as ExtensionEffectiveSnapshot;

    const manager = new AgentPluginMcpSessionManager({
      store,
      stdioSupervisor: supervisor,
      platform: "darwin",
      baseEnv: approvedAgentPluginMcpBaseEnvironment("darwin"),
      hostPath: binDir,
      isUserAddedSource: (ref) => ref === sourceRef,
      addedByHandSource: (ref) => ref === sourceRef,
      allowNetworkForSource: () => false,
      strictForScope: () => false,
    });

    await manager.reconcile(realSnapshot);
    expect(manager.failedComponents()).toEqual([]);
    expect(startedProcesses).toHaveLength(1);
    expect(startedProcesses[0]?.command).toBe(uvx);
    expect(startedProcesses[0]?.env.FOO).toBe("bar");
    expect(startedProcesses[0]?.env.PATH).toBeUndefined();
    expect(startedProcesses[0]?.sandbox).toMatchObject({
      kind: "trusted-host-stdio",
      allowNetwork: false,
      hostPath: binDir,
    });
    expect(manager.sessions()[0]?.reach).toBe("confined-stdio");
    await manager.drainAll();
  });

  it("refuses cached relaxed stdio execution immediately when Strict turns on or allowNetwork changes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "octant-mcp-strict-lazy-"));
    tempDirs.push(dir);
    const binDir = join(dir, "bin");
    const pluginRoot = join(dir, "plugin");
    const pluginDataRoot = join(dir, "data");
    await mkdir(binDir, { recursive: true });
    await mkdir(pluginRoot, { recursive: true });
    await mkdir(pluginDataRoot, { recursive: true });

    const launcher = join(binDir, "npx");
    await writeFile(launcher, "#!/usr/bin/env node\nconsole.log('noop');\n", "utf8");
    await chmod(launcher, 0o755);

    const mcpJson = JSON.stringify({
      $schema: AGENT_PLUGINS_MCP_SCHEMA,
      mcpServers: {
        custom: { type: "stdio", command: "npx", args: ["-y", "example-mcp"], env: {} },
      },
    });
    const fakeStore = {
      contentRoot: () => pluginRoot,
      readVerifiedConfiguration: async () => mcpJson,
      pluginDataRoot: () => pluginDataRoot,
    };
    const sourceRef = "local-folder:custom-launcher";
    let strictMode = false;
    let allowNetwork = true;
    const relaxedFake = createFakeMcpSupervisor();
    const manager = new AgentPluginMcpSessionManager({
      store: fakeStore,
      stdioSupervisor: relaxedFake.supervisor,
      platform: "darwin",
      baseEnv: { PATH: "/usr/bin:/bin", HOME: dir },
      hostPath: binDir,
      isUserAddedSource: (ref) => ref === sourceRef,
      addedByHandSource: (ref) => ref === sourceRef,
      allowNetworkForSource: (ref) => ref === sourceRef && allowNetwork,
      strictForScope: () => strictMode,
      authorizeToolCall: async () => true,
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["mcp-tool"] },
      }),
    });

    const thread1 = makeEffectiveSnapshot(sourceRef);
    const thread2 = {
      ...thread1,
      scope: {
        ...thread1.scope,
        threadId: "55000000-0000-4000-8000-000000000099",
      },
    } as ExtensionEffectiveSnapshot;

    // Cold discovery on thread 1, cached deferred hit on thread 2.
    await manager.reconcile(thread1);
    await manager.reconcile(thread2);
    expect(relaxedFake.launches).toHaveLength(1);
    const tool2 = manager.toolDefinitionsFor(
      "42700000-0000-4000-8000-000000000002",
      "mcp-custom",
      thread2.scope,
    )[0];
    if (tool2 === undefined) throw new Error("Expected cached tool on thread 2.");

    // Enabling Strict before first call refuses without starting a process.
    strictMode = true;
    const refusedStrict = await manager.createToolExecutionPort().execute({
      windowId: "55000000-0000-4000-8000-000000000098" as never,
      thread: {
        id: String(thread2.scope.threadId),
        projectId: String(thread2.scope.projectId),
      },
      name: tool2.name,
      inputJson: "{}",
    });
    expect(refusedStrict.isError).toBe(true);
    expect(relaxedFake.launches).toHaveLength(1);

    // Reconciling under Strict also refuses launcher instead of hitting the old relaxed cache.
    await manager.reconcile(thread2);
    expect(relaxedFake.launches).toHaveLength(1);
    expect(manager.failedComponents()).toHaveLength(1);

    // Turning Strict back off and flipping allowNetwork off misses the old allowNetwork=true cache.
    strictMode = false;
    allowNetwork = false;
    const thread3 = {
      ...thread1,
      scope: {
        ...thread1.scope,
        threadId: "55000000-0000-4000-8000-000000000100",
      },
    } as ExtensionEffectiveSnapshot;
    await manager.reconcile(thread3);
    expect(relaxedFake.launches).toHaveLength(2);
    expect(manager.sessions().at(-1)?.reach).toBe("confined-stdio");
    await manager.drainAll();
  });
});
