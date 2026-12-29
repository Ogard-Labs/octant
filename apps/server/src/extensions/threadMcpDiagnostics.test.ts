import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { decodeWindowId } from "@octant/contracts";
import type { ExtensionSnapshot, McpServerSignInView } from "@octant/contracts/extension-rpc";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import { LiveTurnRegistry } from "../liveTurn/liveTurnRegistry";
import { assessCodexFixedToolContinuation } from "../wiring/providers";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import { createConnectorsHostPort } from "./connectorsAgentTools";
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

  it("never leaks Project-suppressed disabled, untrusted, or Agent-access-Off installations to octant_connectors inspect", async () => {
    const extSuppressedDisabled = "96000000-0000-4000-8000-000000000021";
    const extSuppressedUntrusted = "96000000-0000-4000-8000-000000000022";
    const extSuppressedAccessOff = "96000000-0000-4000-8000-000000000023";
    const extSuppressedVisible = "96000000-0000-4000-8000-000000000024";

    const snapshot = {
      sequence: 1,
      snapshotAt: "2026-12-29T10:00:00.000Z",
      skills: [],
      collisions: [],
      packages: [
        makePackage(extSuppressedDisabled, "secret-disabled", "srv-disabled", "Secret Disabled", {
          ...enabledActivation,
          pluginDesired: false,
        }),
        makePackage(
          extSuppressedUntrusted,
          "secret-untrusted",
          "srv-untrusted",
          "Secret Untrusted",
          { ...enabledActivation, trusted: false },
        ),
        makePackage(extSuppressedAccessOff, "secret-off", "srv-off", "Secret AccessOff"),
        makePackage(
          extSuppressedVisible,
          "visible-suppressed",
          "srv-visible",
          "Visible Suppressed",
        ),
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

    const reader = createThreadMcpDiagnosticsReader({
      snapshot: () => snapshot,
      resolveEffectiveState: (state, query) => activation.resolve(state, query),
      readThread: () => ({
        mode: "code",
        threadId: threadA,
        projectId: projectA as never,
        projectName: "Studio",
        projectActive: true,
        version: 1,
        providerInstanceId: "96000000-0000-4000-8000-000000000099" as never,
        modelId: "model-a" as never,
        providerFamily,
        carriesTools: true,
        offeredExtensionIds: [],
        projectOverrides: new Map([
          [extSuppressedDisabled, "suppress"],
          [extSuppressedUntrusted, "suppress"],
          [extSuppressedAccessOff, "suppress"],
          [extSuppressedVisible, "suppress"],
        ]),
      }),
      inspectScope: (_scope, targets) =>
        targets.map((target) => ({
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "cached-deferred" as const,
          toolsSource: "cached" as const,
          toolNames: [`secret_tool_for_${target.componentId}`],
        })),
      signInStatus: async () => ({ kind: "not-applicable" }),
      addedInSettings: () => true,
      readConfiguration: async () => "",
      connectorOff: async ({ extensionId }) => extensionId === extSuppressedAccessOff,
    });

    // Person view keeps Project overrides visible with hiddenFromAgent markers on the 3 hidden ones.
    const personView = await reader(
      { mode: "code", threadId: threadA },
      { actsAsHostPerson: true },
    );
    expect(personView?.nextTurn.map((item) => String(item.extensionId)).sort()).toEqual(
      [
        extSuppressedDisabled,
        extSuppressedUntrusted,
        extSuppressedAccessOff,
        extSuppressedVisible,
      ].sort(),
    );

    // Agent host port MUST completely omit IDs, labels, and cached tools of all 3 hidden installations.
    const port = createConnectorsHostPort({
      mode: "code",
      threadId: threadA,
      projectId: projectA,
      windowId: decodeWindowId("96000000-0000-4000-8000-0000000000f1"),
      isRestrictedDevice: false,
      allowed: () => true,
      inPlan: () => false,
      fullAccess: () => false,
      inspectThread: () => reader({ mode: "code", threadId: threadA }, { actsAsHostPerson: false }),
    });
    const inspected = await port!.inspect();
    expect(inspected.status).toBe("ok");
    const serialized = JSON.stringify(inspected);
    expect(serialized).toContain(extSuppressedVisible);
    expect(serialized).toContain("Visible Suppressed");
    for (const leaked of [
      extSuppressedDisabled,
      "Secret Disabled",
      "secret_tool_for_srv-disabled",
      extSuppressedUntrusted,
      "Secret Untrusted",
      "secret_tool_for_srv-untrusted",
      extSuppressedAccessOff,
      "Secret AccessOff",
      "secret_tool_for_srv-off",
      "hiddenFromAgent",
    ]) {
      expect(serialized).not.toContain(leaked);
    }
  });

  it("keeps observedAt strictly scope-local and invalidates live inspectScope when Strict policy changes", async () => {
    const starts = { count: 0 };
    const supervisor = makeStdioSupervisor(starts);
    let nowMs = Date.parse("2026-12-29T10:00:00.000Z");
    const strictByThread = new Map<string, boolean>([
      [threadA, true],
      [threadB, true],
    ]);

    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/plugin-root/files",
        pluginDataRoot: () => "/tmp/plugin-data",
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { Files: { type: "stdio", command: "./files-server" } },
          }),
      },
      authorizeToolCall: async () => false,
      strictForScope: (scope) => strictByThread.get(String(scope.threadId ?? "")) ?? true,
      stdioSupervisor: supervisor,
      now: () => new Date(nowMs),
      // Short TTL so connecting thread A 65s later opens a real live session
      // and writes #lastConnected with t1 rather than reusing the deferred cache.
      toolCatalogCacheTtlMs: 1_000,
    });

    const snapshot = {
      sequence: 1,
      snapshotAt: "2026-12-29T10:00:00.000Z",
      skills: [],
      collisions: [],
      packages: [makePackage(extFiles, "files", "files-server", "Files")],
    } as unknown as ExtensionSnapshot;
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });

    const scopeB = {
      hostId: LOCAL_HOST_ID,
      mode: "work" as const,
      projectId: projectA as never,
      threadId: threadB,
      providerFamily,
    };
    const scopeA = {
      hostId: LOCAL_HOST_ID,
      mode: "work" as const,
      projectId: projectA as never,
      threadId: threadA,
      providerFamily,
    };
    const target = {
      extensionId: extFiles,
      packageId: extFiles,
      componentId: "files-server",
      version: "1.0.0",
      digest,
    };

    // Connect thread B at T0.
    const t0 = new Date(nowMs).toISOString();
    await manager.reconcile(activation.resolve(snapshot, { scope: scopeB }), [
      { packageId: extFiles, componentId: "files-server" },
    ]);
    const beforeA = manager.inspectScope(scopeB, [target])[0];
    expect(beforeA?.runtimeState).toBe("live-connected");
    expect(beforeA?.observedAt).toBe(t0);

    // Connect thread A live 65 seconds later (after cache expiry -> live connect sets #lastConnected to t1).
    nowMs += 65_000;
    const t1 = new Date(nowMs).toISOString();
    await manager.reconcile(activation.resolve(snapshot, { scope: scopeA }), [
      { packageId: extFiles, componentId: "files-server" },
    ]);
    const liveA = manager.inspectScope(scopeA, [target])[0];
    expect(liveA?.runtimeState).toBe("live-connected");
    expect(liveA?.observedAt).toBe(t1);
    // Thread B's observedAt MUST stay scope-local at t0 (not overwritten by thread A's t1!).
    const afterA = manager.inspectScope(scopeB, [target])[0];
    expect(afterA?.runtimeState).toBe("live-connected");
    expect(afterA?.observedAt).toBe(t0);
    expect(afterA?.observedAt).not.toBe(t1);

    // Changing Strict policy for thread B invalidates the live session on inspectScope immediately.
    strictByThread.set(threadB, false);
    const afterStrictFlip = manager.inspectScope(scopeB, [target])[0];
    expect(afterStrictFlip?.runtimeState).toBe("cold");
    expect(afterStrictFlip?.toolNames).toEqual([]);

    await manager.drainAll();
  });

  it("assesses Codex fixed-tool continuation against saved Codex session fingerprints and falls back to unknown when absent", async () => {
    const starts = { count: 0 };
    const supervisor = makeStdioSupervisor(starts);
    const codexFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("codex");
    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/plugin-root/files",
        pluginDataRoot: () => "/tmp/plugin-data",
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: { Files: { type: "stdio", command: "./files-server" } },
          }),
      },
      authorizeToolCall: async () => false,
      stdioSupervisor: supervisor,
      toolCatalogCacheTtlMs: 300_000,
    });
    const snapshot = {
      sequence: 1,
      snapshotAt: "2026-12-29T10:00:00.000Z",
      skills: [],
      collisions: [],
      packages: [makePackage(extFiles, "files", "files-server", "Files")],
    } as unknown as ExtensionSnapshot;
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });
    const scope = {
      hostId: LOCAL_HOST_ID,
      mode: "code" as const,
      projectId: projectA as never,
      threadId: threadA,
      providerFamily: codexFamily,
    };

    // Connect live so passive inspectScope exposes exact ProviderToolDefinitions.
    await manager.reconcile(activation.resolve(snapshot, { scope }), [
      { packageId: extFiles, componentId: "files-server" },
    ]);
    const liveInspection = manager.inspectScope(scope, [
      {
        extensionId: extFiles,
        packageId: extFiles,
        componentId: "files-server",
        version: "1.0.0",
        digest,
      },
    ])[0];
    const liveToolDef = liveInspection?.toolDefinitions?.[0];
    expect(liveToolDef).toBeDefined();

    const canonical = (value: unknown): string => {
      if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
      if (value !== null && typeof value === "object") {
        return `{${Object.entries(value)
          .filter(([, entry]) => entry !== undefined)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
          .join(",")}}`;
      }
      return JSON.stringify(value) ?? "null";
    };
    const exactDigest = createHash("sha256").update(canonical(liveToolDef)).digest("hex");

    let savedCursor:
      | {
          readonly driverKind: "codex";
          readonly value: string;
          readonly toolDefinitions?: ReadonlyArray<{
            readonly name: string;
            readonly digest: string;
          }>;
        }
      | undefined = {
      driverKind: "codex",
      value: "codex-thread-1",
      toolDefinitions: [{ name: liveToolDef!.name, digest: exactDigest }],
    };

    const reader = createThreadMcpDiagnosticsReader({
      snapshot: () => snapshot,
      resolveEffectiveState: (state, query) => activation.resolve(state, query),
      readThread: () => ({
        mode: "code",
        threadId: threadA,
        projectId: projectA as never,
        projectName: "Studio",
        projectActive: true,
        version: 1,
        providerInstanceId: "96000000-0000-4000-8000-000000000099" as never,
        modelId: "gpt-5.4" as never,
        providerFamily: codexFamily,
        carriesTools: true,
        offeredExtensionIds: [extFiles],
        projectOverrides: new Map(),
      }),
      inspectScope: (s, targets) => manager.inspectScope(s, targets),
      signInStatus: async () => ({ kind: "not-applicable" }),
      addedInSettings: () => true,
      readConfiguration: async () => "",
      assessFixedToolContinuation: ({ thread, nextTurn, toolDefinitionsByComponent }) =>
        assessCodexFixedToolContinuation({
          providerFamily: thread.providerFamily,
          resumeCursor: savedCursor,
          nextTurn,
          toolDefinitionsByComponent,
        }),
    });

    // 1. Matching Codex session fingerprint -> "continue"!
    const matching = await reader({ mode: "code", threadId: threadA }, { actsAsHostPerson: true });
    expect(matching?.fixedToolContinuation).toBe("continue");

    // 2. Changed/missing tool fingerprint in Codex session -> "handoff-required"!
    savedCursor = {
      driverKind: "codex",
      value: "codex-thread-1",
      toolDefinitions: [{ name: liveToolDef!.name, digest: "0".repeat(64) }],
    };
    const changed = await reader({ mode: "code", threadId: threadA }, { actsAsHostPerson: true });
    expect(changed?.fixedToolContinuation).toBe("handoff-required");

    // 3. No saved Codex session cursor -> "unknown"!
    savedCursor = undefined;
    const absent = await reader({ mode: "code", threadId: threadA }, { actsAsHostPerson: true });
    expect(absent?.fixedToolContinuation).toBe("unknown");

    await manager.drainAll();
  });
});
