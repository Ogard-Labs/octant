import { PassThrough } from "node:stream";
import type { ExtensionSnapshot, McpServerSignInView } from "@octant/contracts/extension-rpc";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import {
  ExtensionActivationService,
  createLocalExtensionActivationPolicy,
} from "./extensionActivationService";
import { createThreadMcpDiagnosticsReader } from "./threadMcpDiagnostics";

const digest = `sha256:${"a".repeat(64)}`;
const threadA = "96000000-0000-4000-8000-000000000001";
const threadB = "96000000-0000-4000-8000-000000000002";
const projectA = "96000000-0000-4000-8000-00000000000a";
const extNotes = "96000000-0000-4000-8000-000000000011";
const extFiles = "96000000-0000-4000-8000-000000000012";
const extUnrelated = "96000000-0000-4000-8000-000000000013";
const providerFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible");

const enabledActivation = {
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

function makePackage(
  extensionId: string,
  slug: string,
  componentId: string,
  displayName: string,
  activation = enabledActivation,
) {
  return {
    extensionId,
    packageId: extensionId,
    slug,
    displayName,
    stateVersion: 1,
    version: "1.0.0",
    digest,
    source: { kind: "user-added", sourceRef: `user-added:${slug}` },
    compatibility: { platforms: ["macos"], modes: ["chat", "work", "code"], providerFamilies: [] },
    activation,
    components: [
      {
        component: {
          id: componentId,
          kind: "mcp-server",
          displayName,
          declaredCapabilities: ["mcp"],
          entryPoint: "mcp.json",
        },
        activation,
        effectiveState: { kind: "effective" },
      },
    ],
    diagnostics: [],
  };
}

function makeStdioSupervisor(startsCounter: { count: number }) {
  return {
    startInteractive: vi.fn(async () => {
      startsCounter.count += 1;
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      stdin.setEncoding("utf8");
      stdin.on("data", (chunk) => {
        for (const line of String(chunk).split("\n")) {
          if (!line.trim()) continue;
          const msg = JSON.parse(line) as { readonly id?: number; readonly method?: string };
          if (msg.id === undefined) continue;
          stdout.write(
            `${JSON.stringify({
              jsonrpc: "2.0",
              id: msg.id,
              result:
                msg.method === "tools/list"
                  ? {
                      tools: [
                        {
                          name: "read_index",
                          description: "Read index",
                          inputSchema: { type: "object", properties: {} },
                        },
                      ],
                    }
                  : { protocolVersion: "2025-03-26", capabilities: { tools: {} } },
            })}\n`,
          );
        }
      });
      return {
        receipt: { state: "ready" },
        process: {
          pid: 62_000 + startsCounter.count,
          ready: Promise.resolve(),
          wait: new Promise(() => undefined),
          stop: async () => {
            stdin.end();
            stdout.end();
          },
          cancel: async () => undefined,
          stdin,
          stdout,
          once: () => undefined,
        },
      } as never;
    }),
  };
}

describe("passive thread MCP diagnostics and scope-isolated inspection", () => {
  it("isolates sibling sessions/failures, never prunes deferred caches, and triggers zero probes or connects on inspect", async () => {
    const starts = { count: 0 };
    const supervisor = makeStdioSupervisor(starts);
    const fetchSpy = vi.fn(async () => {
      throw new Error("fetch must never be called during inspection");
    });
    const authorizeSpy = vi.fn(async () => false);
    const signInBeginSpy = vi.fn();
    let nowMs = Date.parse("2026-12-29T10:00:00.000Z");

    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/secret-plugin-root/files",
        pluginDataRoot: () => "/tmp/secret-plugin-data",
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: {
              Files: {
                type: "stdio",
                command: "./files-server",
                env: { SECRET_API_KEY: "super-secret-value" },
              },
            },
          }),
      },
      fetch: fetchSpy as never,
      authorizeToolCall: authorizeSpy,
      stdioSupervisor: supervisor,
      now: () => new Date(nowMs),
      toolCatalogCacheTtlMs: 60_000,
    });

    const snapshot = {
      sequence: 1,
      snapshotAt: "2026-12-29T10:00:00.000Z",
      skills: [],
      collisions: [],
      packages: [
        makePackage(extFiles, "files", "files-server", "Files"),
        makePackage(extNotes, "connector-linear", "notes-server", "Linear"),
        makePackage(extUnrelated, "secret-private", "secret-server", "Secret Disabled", {
          ...enabledActivation,
          trusted: false,
          pluginDesired: false,
        }),
      ],
    } as unknown as ExtensionSnapshot;

    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });

    // Connect Thread B to Files so Thread B has a live session AND warms the stdio cache.
    const scopeB = {
      hostId: LOCAL_HOST_ID,
      mode: "work" as const,
      projectId: projectA as never,
      threadId: threadB,
      providerFamily,
    };
    const effB = activation.resolve(snapshot, { scope: scopeB });
    await manager.reconcile(effB, [{ packageId: extFiles, componentId: "files-server" }]);
    expect(starts.count).toBe(1);

    // Now inspect Thread A (which has NOT reconciled yet): must be cold, NEVER bleed Thread B's live session!
    const reconcileSpy = vi.spyOn(manager, "reconcile");
    const toolDefsSpy = vi.spyOn(manager, "toolDefinitionsFor");

    const liveTurns = new LiveTurnRegistry();
    const reader = createThreadMcpDiagnosticsReader({
      snapshot: () => snapshot,
      resolveEffectiveState: (state, query) => activation.resolve(state, query),
      readThread: (mode, id) =>
        id === threadA
          ? {
              mode,
              threadId: threadA,
              projectId: projectA as never,
              projectName: "Studio",
              projectActive: true,
              version: 1,
              createdAt: "2026-12-29T09:00:00.000Z",
              providerInstanceId: "96000000-0000-4000-8000-000000000099" as never,
              modelId: "model-a" as never,
              providerFamily,
              carriesTools: true,
              offeredExtensionIds: [extFiles, extNotes],
              projectOverrides: new Map([[extNotes, "suppress"]]),
            }
          : undefined,
      inspectScope: (scope, targets) => manager.inspectScope(scope, targets),
      liveTurnMcpSnapshot: (id) => liveTurns.mcpSnapshot(id),
      signInStatus: async (): Promise<McpServerSignInView> => ({ kind: "signed-out" }),
      addedInSettings: () => true,
      readConfiguration: async (_pkg, compId) =>
        compId === "files-server"
          ? JSON.stringify({
              mcpServers: {
                Files: { command: "/usr/local/bin/secret-cmd", args: ["--token=xyz"] },
              },
            })
          : JSON.stringify({
              mcpServers: { Linear: { url: "https://mcp.linear.app/mcp" } },
            }),
    });

    const diagA = await reader({ mode: "work", threadId: threadA }, { actsAsHostPerson: false });
    expect(diagA).toBeDefined();
    expect(diagA?.canEditProjectOverride).toBe(false);
    expect(diagA?.canSignIn).toBe(false);

    // Zero unrelated/disabled/untrusted connectors exposed!
    expect(diagA?.nextTurn.map((item) => item.extensionId)).toEqual([extFiles, extNotes]);

    // Thread A sees Files as cold-cache (honest label), NOT Thread B's live session!
    expect(diagA?.nextTurn[0]).toMatchObject({
      extensionId: extFiles,
      eligible: true,
      reasonCode: "eligible-cold-cache",
      reason: "Eligible · tools known after first connection.",
      runtimeState: "cold",
      toolsKnown: false,
      toolNames: [],
      toolsSource: "unknown",
    });

    // Notes is suppressed in Project A.
    expect(diagA?.nextTurn[1]).toMatchObject({
      extensionId: extNotes,
      source: "project-suppressed",
      projectOverride: "suppress",
      eligible: false,
      reasonCode: "project-suppressed",
    });

    // Redaction check: zero commands, paths, URLs, secrets, or unrelated names in output JSON!
    const serialized = JSON.stringify(diagA);
    expect(serialized).not.toContain("secret-cmd");
    expect(serialized).not.toContain("secret-plugin-root");
    expect(serialized).not.toContain("super-secret-value");
    expect(serialized).not.toContain("https://mcp.linear.app/mcp");
    expect(serialized).not.toContain("Secret Disabled");
    expect(serialized).not.toContain(extUnrelated);

    // Passive invariant call counters: ZERO starts, ZERO fetch, ZERO reconcile, ZERO toolDefinitionsFor, ZERO authorize!
    expect(starts.count).toBe(1);
    expect(reconcileSpy).not.toHaveBeenCalled();
    expect(toolDefsSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(authorizeSpy).not.toHaveBeenCalled();
    expect(signInBeginSpy).not.toHaveBeenCalled();

    // Now reconcile Thread A so it hydrates from the cached stdio catalog (deferred, still 1 start!).
    const scopeA = {
      hostId: LOCAL_HOST_ID,
      mode: "work" as const,
      projectId: projectA as never,
      threadId: threadA,
      providerFamily,
    };
    const effA = activation.resolve(snapshot, { scope: scopeA });
    await manager.reconcile(effA, [{ packageId: extFiles, componentId: "files-server" }]);
    expect(starts.count).toBe(1);

    const diagCached = await reader(
      { mode: "work", threadId: threadA },
      { actsAsHostPerson: true },
    );
    expect(diagCached?.canEditProjectOverride).toBe(true);
    expect(diagCached?.canSignIn).toBe(true);
    expect(diagCached?.nextTurn[0]).toMatchObject({
      extensionId: extFiles,
      eligible: true,
      reasonCode: "eligible",
      runtimeState: "cached-deferred",
      toolsKnown: true,
      toolNames: ["read_index"],
      toolsSource: "cached",
    });

    // Advance clock past TTL: inspectScope reports cold without mutating/pruning manager state.
    nowMs += 120_000;
    const diagExpired = await reader(
      { mode: "work", threadId: threadA },
      { actsAsHostPerson: true },
    );
    expect(diagExpired?.nextTurn[0]).toMatchObject({
      runtimeState: "cold",
      toolsKnown: false,
      toolNames: [],
    });

    await manager.drainAll();
  });

  it("separates frozen active-turn attachment snapshot from next-turn eligibility and reports live runtime drift", async () => {
    const liveTurns = new LiveTurnRegistry();
    const tracker = liveTurns.tracker(threadA, "work-navigation");
    tracker.begin("2026-12-29T10:05:00.000Z");
    tracker.setMcpSnapshot?.([
      {
        extensionId: extNotes,
        packageId: extNotes,
        componentId: "notes-server",
        packageName: "Linear",
        serverName: "Linear",
        source: "inherited",
        runtimeAtStart: "live-connected",
        toolNames: ["search_issues"],
      },
    ]);

    const snapshot = {
      sequence: 1,
      snapshotAt: "2026-12-29T10:05:00.000Z",
      skills: [],
      collisions: [],
      packages: [makePackage(extNotes, "connector-linear", "notes-server", "Linear")],
    } as unknown as ExtensionSnapshot;
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });

    // Mid-turn, the person suppressed Linear in the Project AND the live session dropped to failed.
    const reader = createThreadMcpDiagnosticsReader({
      snapshot: () => snapshot,
      resolveEffectiveState: (state, query) => activation.resolve(state, query),
      readThread: () => ({
        mode: "work",
        threadId: threadA,
        projectId: projectA as never,
        projectName: "Studio",
        projectActive: true,
        version: 1,
        providerInstanceId: "96000000-0000-4000-8000-000000000099" as never,
        modelId: "model-a" as never,
        providerFamily,
        carriesTools: true,
        offeredExtensionIds: [extNotes],
        projectOverrides: new Map([[extNotes, "suppress"]]),
      }),
      inspectScope: () => [
        {
          extensionId: extNotes,
          packageId: extNotes,
          componentId: "notes-server",
          runtimeState: "failed",
          toolsSource: "unknown",
          toolNames: [],
          observedAt: "2026-12-29T10:06:00.000Z",
        },
      ],
      liveTurnMcpSnapshot: (id) => liveTurns.mcpSnapshot(id),
      signInStatus: async () => ({ kind: "signed-in", issuer: "linear.app" }),
      addedInSettings: () => true,
      readConfiguration: async () =>
        JSON.stringify({ mcpServers: { Linear: { url: "https://mcp.linear.app/mcp" } } }),
      assessFixedToolContinuation: () => "continue",
    });

    const view = await reader({ mode: "work", threadId: threadA }, { actsAsHostPerson: true });
    expect(view?.fixedToolContinuation).toBe("continue");
    expect(view?.activeTurn).toEqual({
      turnStartedAt: "2026-12-29T10:05:00.000Z",
      servers: [
        {
          extensionId: extNotes,
          packageId: extNotes,
          componentId: "notes-server",
          packageName: "Linear",
          serverName: "Linear",
          source: "inherited",
          runtimeAtStart: "live-connected",
          currentRuntimeState: "failed",
          toolNames: ["search_issues"],
        },
      ],
    });
    expect(view?.nextTurn[0]).toMatchObject({
      extensionId: extNotes,
      eligible: false,
      reasonCode: "project-suppressed",
      projectOverride: "suppress",
    });
  });
});
