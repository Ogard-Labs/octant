import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  LOCAL_HOST_ID,
  decodeThreadId,
  type ThreadId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWindowId,
  type ThreadWithoutFolder,
  type FolderlessThreadView,
  type NavigatorAssistantSettings,
  type ZenSpace,
  type UtcTimestamp,
  type AggregateVersion,
  type ProviderInstanceId,
  type ProviderModelId,
} from "@octant/contracts";
import { createZenSpace, defaultShellSettings } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ZenDeskSlot } from "../windowReach";
import { wireZen } from "../wiring/zen";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function createHarness(
  initialNavigatorSettings: NavigatorAssistantSettings,
  options?: { readonly beforeChangeProvider?: () => Promise<void> },
) {
  const dir = mkdtempSync(join(tmpdir(), "octant-zen-wiring-"));
  tempDirs.push(dir);
  const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
  const providerA = decodeProviderInstanceId("00000000-0000-4000-8000-000000000902");
  const providerB = decodeProviderInstanceId("00000000-0000-4000-8000-000000000903");
  const folderlessDefaultProvider = decodeProviderInstanceId(
    "00000000-0000-4000-8000-000000000999",
  );

  let navigatorSettings: NavigatorAssistantSettings = initialNavigatorSettings;
  let boundThreadId: ThreadId | undefined;
  let currentSpace: ZenSpace = createZenSpace(windowId, LOCAL_HOST_ID);
  const threads = new Map<string, ThreadWithoutFolder>();
  const folderlessThreadCommands: Array<Record<string, unknown>> = [];

  const folderlessThreadService = {
    execute: vi.fn(async (command: Record<string, unknown>) => {
      folderlessThreadCommands.push(command);
      if (command["kind"] === THREAD_COMMAND.text.create) {
        const id = decodeThreadId(String(command["threadId"]));
        const now = "2026-12-01T10:00:00.000Z" as UtcTimestamp;
        const created: ThreadWithoutFolder = {
          id,
          title: String(command["title"]),
          lifecycle: "active",
          providerInstanceId: folderlessDefaultProvider,
          modelId: decodeProviderModelId("chat-default-model"),
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "",
          version: 1 as AggregateVersion,
          createdAt: now,
          updatedAt: now,
        };
        threads.set(String(id), created);
        return { kind: "thread-created", thread: created };
      }
      if (command["kind"] === THREAD_COMMAND.text.changeProvider) {
        if (options?.beforeChangeProvider !== undefined) {
          await options.beforeChangeProvider();
        }
        const id = String(command["threadId"]);
        const existing = threads.get(id);
        if (existing === undefined) throw new Error("Missing text thread");
        if (existing.version !== command["expectedVersion"]) {
          throw new Error(
            `stale expectedVersion ${String(command["expectedVersion"])} (current ${String(existing.version)})`,
          );
        }
        const updated: ThreadWithoutFolder = {
          ...existing,
          providerInstanceId: command["providerInstanceId"] as ProviderInstanceId,
          modelId: command["modelId"] as ProviderModelId,
          version: (existing.version + 1) as AggregateVersion,
        };
        threads.set(id, updated);
        return { kind: "provider-changed", thread: updated };
      }
      throw new Error(`Unexpected chat command: ${String(command["kind"])}`);
    }),
    read: vi.fn((threadId: ThreadId): FolderlessThreadView => {
      const thread = threads.get(String(threadId));
      if (thread === undefined) throw new Error("Thread not found");
      return {
        thread,
        turns: [],
        lastSequence: 1,
        contents: [],
        attachments: [],
        citations: [],
        workItems: [],
        workListVersion: 0,
        followUpVersion: 0,
      } as unknown as FolderlessThreadView;
    }),
  };

  const persistence = {
    dataDirectory: dir,
    connection: {},
    journal: {
      readStream: () => [],
      replayAggregateType: () => [],
      append: (request: {
        readonly events: ReadonlyArray<{
          readonly payload: { readonly zone: { readonly version: number } };
        }>;
      }) => ({
        events: request.events.map((event) => ({
          ...event,
          aggregateVersion: event.payload.zone.version,
        })),
      }),
    },
    readShellSettings: () => ({
      settings: {
        ...defaultShellSettings(),
        navigatorAssistant: navigatorSettings,
      },
      version: 1,
    }),
    readZenSpace: (spaceId: ZenSpace["spaceId"]) =>
      String(spaceId) === String(currentSpace.spaceId) ? currentSpace : null,
    readZenSpaceByWindowId: (candidate: typeof windowId) =>
      String(candidate) === String(windowId) ? currentSpace : null,
    readZenSpaces: () => [currentSpace],
    readProviderInstance: (id: ProviderInstanceId) => ({
      id,
      displayName: String(id) === String(providerA) ? "Provider A" : "Provider B",
    }),
    readThreadWithoutFolder: (id: ThreadId) => threads.get(String(id)),
    readThreadsWithoutFolder: () => [...threads.values()],
    readThreadsWithCheckout: () => [],
    readCodeCheckout: () => undefined,
    readProject: () => undefined,
    readProjects: () => [],
    canvasProjection: {},
  };

  const zenEventStore = {
    append: vi.fn((next: ZenSpace, expectedVersion: number) => {
      currentSpace = { ...next, version: (expectedVersion + 1) as ZenSpace["version"] };
      return currentSpace;
    }),
    isConcurrencyConflict: () => false,
  };

  const providerRuntimeRegistry = {
    observedState: (id: ProviderInstanceId) => ({
      instanceId: id,
      readiness: "ready" as const,
      capabilities: {
        appManagedTools:
          String(id) === String(providerA) ? ("supported" as const) : ("unsupported" as const),
      },
      models: [
        {
          id: decodeProviderModelId(String(id) === String(providerA) ? "model-a" : "model-b"),
          displayName: String(id) === String(providerA) ? "Model A" : "Model B",
          inputModalities: ["text"] as const,
        },
      ],
    }),
  };

  const zenDeskSlot: ZenDeskSlot = {};
  let extensions: unknown = { packages: [] };
  const wiring = wireZen({
    persistence,
    githubExtensionSnapshot: { read: () => extensions },
    siblingThreadsService: {},
    windowAuthorityStore: {
      listWindowIds: () => [windowId],
      authenticateAuthority: () => ({ windowId }),
    },
    isPairedDeviceScope: () => false,
    isRestrictedDeviceScope: () => false,
    machineChangeFeed: { publish: () => {} },
    onWindowRevoked: () => {},
    zenEventStore,
    projectService: { bootstrap: () => ({ active: [], archived: [] }) },
    shellService: { hasLiveWindow: () => true, bootstrap: () => ({}), readSettings: () => ({}) },
    providerDataDirectory: dir,
    connectorHistory: {},
    windowHoldsProject: () => false,
    codeOperationRuntime: undefined,
    projectTerminals: undefined,
    folderlessThreadService,
    contributeFolderlessTools: () => {},
    navigatorAssistantBindings: {
      read: () => boundThreadId,
      bind: ({ threadId }: { readonly threadId: ThreadId }) => {
        boundThreadId = threadId;
        return threadId;
      },
    },
    folderTurnService: {},
    sendThreadTurn: async () => ({}),
    startProjectThread: async () => ({}),
    providerRuntimeRegistry,
    folderThreadProjection: { list: () => [], read: () => undefined },
    resolveThreadStrict: () => false,
    hostSiblingThreadsSlot: { currentHost: () => undefined },
    navigatorStopSlot: { current: undefined },
    hubActScopeSlot: { current: undefined },
    zenDeskSlot,
  } as never);

  return {
    wiring,
    windowId,
    providerA,
    providerB,
    folderlessThreadCommands,
    zenEventStore,
    zenDeskSlot,
    switchZenOff: () => {
      extensions = {
        packages: [
          {
            components: [
              {
                component: { id: "zen" },
                activation: { desiredState: "disabled", trust: "trusted", health: "healthy" },
              },
            ],
          },
        ],
      };
    },
    getBoundThreadId: () => boundThreadId,
    setNavigatorSettings: (next: NavigatorAssistantSettings) => {
      navigatorSettings = next;
    },
  };
}

describe("the desk other areas may ask about", () => {
  it("is the space in front of its own window, and nothing once Zen is switched off", () => {
    const harness = createHarness({});
    const { space } = harness.wiring.zenService.bootstrap(harness.windowId);
    const other = decodeWindowId("00000000-0000-4000-8000-000000000999");
    const desks = harness.zenDeskSlot.current;
    expect(desks?.inFront(harness.windowId)?.spaceId).toBe(space?.spaceId);
    expect(desks?.inFront(other)).toBeUndefined();
    expect(desks?.isWindowLive(harness.windowId)).toBe(true);
    expect(desks?.isWindowLive(other)).toBe(false);
    harness.switchZenOff();
    expect(desks?.inFront(harness.windowId)).toBeUndefined();
  });
});

describe("Zen Navigator wiring", () => {
  it("refuses to mint or bind a text thread when Navigator has no default model configured", async () => {
    const harness = createHarness({});

    await expect(harness.wiring.zenService.ensureAssistant(harness.windowId)).rejects.toThrow(
      /Navigator has no default model/i,
    );
    expect(harness.folderlessThreadCommands).toEqual([]);
    expect(harness.getBoundThreadId()).toBeUndefined();
    expect(harness.zenEventStore.append).not.toHaveBeenCalled();
  });

  it("pins the Navigator conversation to its configured model and updates provider metadata when the model changes", async () => {
    const harness = createHarness({
      defaultProvider: {
        providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000902"),
        modelId: decodeProviderModelId("model-a"),
      },
    });

    const first = await harness.wiring.zenService.ensureAssistant(harness.windowId);
    expect(first.provider).toMatchObject({
      providerInstanceId: harness.providerA,
      modelId: "model-a",
      toolCapability: "supported",
    });

    // Switching Navigator's default model re-pins the thread and refreshes Zen's snapshot.
    harness.setNavigatorSettings({
      defaultProvider: {
        providerInstanceId: harness.providerB,
        modelId: decodeProviderModelId("model-b"),
      },
    });
    const second = await harness.wiring.zenService.ensureAssistant(harness.windowId);
    expect(second.provider).toMatchObject({
      providerInstanceId: harness.providerB,
      modelId: "model-b",
      toolCapability: "unsupported",
    });
    expect(second.binding).toMatchObject({
      providerId: String(harness.providerB),
      modelId: "model-b",
    });
  });

  it("coordinates concurrent Zen assistant binding and Navigator panel opening without stale version errors", async () => {
    let releaseProbe: (() => void) | undefined;
    const probePending = new Promise<void>((resolve) => {
      releaseProbe = resolve;
    });
    const harness = createHarness(
      {
        defaultProvider: {
          providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000902"),
          modelId: decodeProviderModelId("model-a"),
        },
      },
      {
        beforeChangeProvider: async () => {
          await probePending;
        },
      },
    );

    const zenOpen = harness.wiring.zenService.ensureAssistant(harness.windowId);
    const panelOpen = harness.wiring.navigatorAssistantRoutes(
      new Request("http://127.0.0.1/api/navigator-assistant/commands", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": "C".repeat(43),
        },
        body: JSON.stringify({ kind: "open-conversation" }),
      }),
    );
    releaseProbe?.();

    const [zenSnapshot, panelResponse] = await Promise.all([zenOpen, panelOpen]);

    expect(zenSnapshot.provider).toMatchObject({
      providerInstanceId: harness.providerA,
      modelId: "model-a",
      toolCapability: "supported",
    });
    expect(panelResponse?.status).toBe(200);
    expect(
      harness.folderlessThreadCommands.filter(
        (command) => command["kind"] === THREAD_COMMAND.text.changeProvider,
      ),
    ).toHaveLength(1);
  });
});
