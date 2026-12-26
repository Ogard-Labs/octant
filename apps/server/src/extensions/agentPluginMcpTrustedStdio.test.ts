import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type { ExtensionEffectiveSnapshot } from "@octant/contracts/extension-rpc";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import type { ExtensionRuntimeStartInput } from "./extensionSupervisor";

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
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
});
