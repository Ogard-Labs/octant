import type { ExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { ExtensionProviderFamily, ExtensionSelection } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  ExtensionActivationService,
  createLocalExtensionActivationPolicy,
} from "./extensionActivationService";
import {
  createThreadMcpSignInReader,
  createThreadMcpSignInThreads,
  type ThreadMcpSignInThread,
} from "./threadMcpSignIn";

const digest = `sha256:${"a".repeat(64)}`;
const threadId = "95000000-0000-4000-8000-000000000004";
const projectId = "95000000-0000-4000-8000-000000000005";
const linear = "95000000-0000-4000-8000-000000000006";
const docs = "95000000-0000-4000-8000-000000000007";
const providerFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible");

const on = {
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

function pack(extensionId: string, slug: string, activation: typeof on = on) {
  return {
    extensionId,
    packageId: extensionId,
    slug,
    displayName: slug,
    stateVersion: 1,
    version: "1.0.0",
    digest,
    source: { kind: "catalog", catalogId: "octant", entryId: slug },
    compatibility: { platforms: ["macos"], modes: ["chat", "work", "code"], providerFamilies: [] },
    activation,
    components: [
      {
        component: {
          id: "mcp",
          kind: "mcp-server",
          displayName: slug,
          declaredCapabilities: ["mcp"],
        },
        activation,
        effectiveState: { kind: "effective" },
      },
    ],
    diagnostics: [],
  };
}

function fixture(
  options: {
    readonly mode?: ThreadRoute;
    readonly linear?: typeof on;
    readonly pins?: ReadonlyArray<string>;
    readonly offers?: ReadonlyArray<string>;
    readonly thread?: Partial<ThreadMcpSignInThread> | null;
    readonly threadAllowed?: boolean;
    readonly states?: Record<string, "needs-sign-in" | "connected" | "ready">;
    readonly transports?: Record<string, "stdio" | "streamable-http">;
  } = {},
) {
  const mode = options.mode ?? "code";
  const snapshot = {
    sequence: 1,
    snapshotAt: "2026-11-25T00:00:00.000Z",
    skills: [],
    collisions: [],
    packages: [pack(linear, "linear", options.linear), pack(docs, "docs")],
  } as unknown as ExtensionSnapshot;
  const activation = new ExtensionActivationService({
    policy: createLocalExtensionActivationPolicy({
      project: () => ({ allowed: true, revision: 1 }),
      thread: () => ({ allowed: options.threadAllowed ?? true, revision: 1 }),
    }),
    compatibility: () => true,
    catalogStatus: () => "available",
  });
  const connections = vi.fn(async () => ({
    servers: [
      ["linear", linear],
      ["docs", docs],
    ].map(([slug, extensionId]) => ({
      extensionId,
      packageId: extensionId,
      componentId: "mcp",
      packageName: slug,
      serverName: slug,
      transport: options.transports?.[String(slug)] ?? "streamable-http",
      state: options.states?.[String(slug)] ?? "needs-sign-in",
    })),
  }));
  const reader = createThreadMcpSignInReader({
    snapshot: () => snapshot,
    resolveEffectiveState: (state, query) => activation.resolve(state, query),
    thread: () =>
      options.thread === null
        ? undefined
        : {
            projectId: projectId as never,
            version: 1,
            providerInstanceId: "95000000-0000-4000-8000-000000000003" as never,
            modelId: "model-a" as never,
            providerFamily,
            pinnedExtensionIds: options.pins ?? [],
            offeredExtensionIds: options.offers ?? [],
            ...options.thread,
          },
    connections: connections as never,
  });
  const draftEpoch = activation.resolve(snapshot, {
    scope: {
      hostId: LOCAL_HOST_ID,
      mode,
      projectId: projectId as never,
      threadId: null,
      providerFamily,
    },
  }).catalogEpoch;
  const selection = (extensionId: string, slug: string, epoch?: string) =>
    Schema.decodeUnknownSync(ExtensionSelection)({
      kind: "plugin",
      extensionId,
      packageId: extensionId,
      componentId: "mcp",
      packageVersion: "1.0.0",
      packageDigest: digest,
      catalogEpoch:
        epoch ??
        activation.resolve(snapshot, {
          scope: {
            hostId: LOCAL_HOST_ID,
            mode,
            projectId: projectId as never,
            threadId,
            providerFamily,
          },
        }).catalogEpoch,
      origin: { kind: "draft", reference: slug },
    });
  const read = async (
    selections: ReadonlyArray<ExtensionSelection> = [],
    references: ReadonlyArray<string> = [],
  ) =>
    (await reader({ kind: "thread-sign-in", mode, threadId, selections, references })).servers.map(
      (server) => server.serverName,
    );
  return { read, reader, selection, connections, draftEpoch };
}

describe("servers a thread's next turn needs signed in", () => {
  it.each(["chat", "work", "code"] as const)(
    "names the server a %s draft selects and no other that needs sign-in",
    async (mode) => {
      const test = fixture({ mode });
      await expect(test.read([test.selection(linear, "linear")])).resolves.toEqual(["linear"]);
    },
  );

  it("names the server pinned to the thread's Project", async () => {
    const test = fixture({ pins: [docs] });
    await expect(test.read()).resolves.toEqual(["docs"]);
  });

  it.each(["chat", "work", "code"] as const)(
    "names a server a %s thread was created with because it was marked for every new thread",
    async (mode) => {
      const test = fixture({ mode, offers: [docs] });
      await expect(test.read()).resolves.toEqual(["docs"]);
    },
  );

  it("says nothing, and reads no connection, in a thread that uses no server", async () => {
    const test = fixture();
    await expect(test.read()).resolves.toEqual([]);
    expect(test.connections).not.toHaveBeenCalled();
  });

  it("says nothing once the server is signed in", async () => {
    const test = fixture({ pins: [linear], states: { linear: "ready" } });
    await expect(test.read()).resolves.toEqual([]);
  });

  it.each([
    ["the plugin is switched off", { linear: { ...on, pluginDesired: false } }],
    ["the plugin is not trusted", { linear: { ...on, trusted: false } }],
    ["the thread may use no extension", { threadAllowed: false }],
    ["the thread's turns carry no extension tools", { thread: null }],
  ])("says nothing when %s", async (_why, options) => {
    const test = fixture({ ...options, pins: [linear] });
    await expect(test.read([test.selection(linear, "linear")])).resolves.toEqual([]);
  });

  it("ignores a selection the turn itself would refuse as stale", async () => {
    const test = fixture();
    const stale = test.selection(linear, "linear", `sha256:${"0".repeat(64)}`);
    await expect(test.read([stale])).resolves.toEqual([]);
  });

  it("names the server of a reference the composer could not select, and only one the thread may use", async () => {
    // Once a connection failed, the composer refuses the server as
    // unavailable, and a missing sign-in is what fails it.
    await expect(fixture().read([], ["@linear"])).resolves.toEqual(["linear"]);
    await expect(fixture().read([], ["@nothing", "plain words"])).resolves.toEqual([]);
    await expect(
      fixture({ linear: { ...on, pluginDesired: false } }).read([], ["@linear"]),
    ).resolves.toEqual([]);
  });

  it("asks the host about only the servers the thread named", async () => {
    const test = fixture();
    await test.read([test.selection(linear, "linear")]);
    expect(test.connections).toHaveBeenCalledWith(new Set([`${linear}/mcp`]));
  });

  it("says which of the draft's refused names name each server", async () => {
    const test = fixture({ mode: "chat" });
    const listing = await test.reader({
      kind: "thread-sign-in",
      mode: "chat",
      threadId,
      selections: [test.selection(docs, "docs")],
      references: ["@linear", "@linear/mcp", "@nothing"],
    });
    expect(listing.servers).toEqual([
      expect.objectContaining({ serverName: "linear", references: ["@linear", "@linear/mcp"] }),
      expect.not.objectContaining({ references: expect.anything() }),
    ]);
  });

  it("names the server a folder turn's new-task draft selected, which its resume sends again", async () => {
    const test = fixture({ mode: "work", pins: [linear] });
    // Rebinding the draft's selection keeps the pin from being counted twice.
    await expect(test.read([test.selection(docs, "docs", test.draftEpoch)])).resolves.toEqual([
      "linear",
      "docs",
    ]);
  });

  it("names only a connector reached over an address for a thread in a server Project", async () => {
    const test = fixture({
      pins: [linear, docs],
      thread: { onServer: true },
      transports: { docs: "stdio" },
    });
    await expect(test.read()).resolves.toEqual(["linear"]);
  });

  it("names a server once when the draft selects it and the Project pins it", async () => {
    const test = fixture({ pins: [linear] });
    await expect(test.read([test.selection(linear, "linear")])).resolves.toEqual(["linear"]);
  });

  it("omits a Project-suppressed inherited offer from sign-in notices while still showing explicit @", async () => {
    const test = fixture({
      mode: "code",
      offers: [docs],
      thread: { suppressedExtensionIds: [docs] },
    });
    await expect(test.read()).resolves.toEqual([]);
    expect(test.connections).not.toHaveBeenCalled();

    // Explicit @ under suppress still requires sign-in.
    await expect(test.read([test.selection(docs, "docs")])).resolves.toEqual(["docs"]);
  });

  it("omits an inherited offer invalidated by uninstall and reinstall", async () => {
    const test = fixture({
      mode: "work",
      offers: [docs],
      thread: {
        createdAt: "2026-10-19T12:00:00.000Z",
        reinstalledExtensions: new Map([
          [docs, { installGeneration: 2, reinstalledAt: "2026-10-20T12:00:00.000Z" }],
        ]),
      },
    });
    await expect(test.read()).resolves.toEqual([]);
    expect(test.connections).not.toHaveBeenCalled();
  });
});

describe("what a thread's next turn runs as", () => {
  const records = (
    route: ThreadRoute,
    options: {
      readonly onServer?: boolean;
      readonly strict?: boolean;
      readonly toolsOff?: true;
      readonly platform?: string;
      readonly carriesTools?: boolean;
      readonly driverKind?: string | undefined;
    } = {},
  ) => {
    const base = {
      id: threadId,
      projectId,
      version: 3,
      providerInstanceId: "95000000-0000-4000-8000-000000000003",
      modelId: "model-a",
    };
    return createThreadMcpSignInThreads({
      readThread: () =>
        ({
          ...base,
          ...(route === "chat"
            ? { toolsOff: options.toolsOff }
            : route === "work"
              ? { access: "ask-first" }
              : {
                  checkoutId: "95000000-0000-4000-8000-000000000004",
                  executionPolicy: "approval-gated",
                }),
        }) as never,
      driverKind: () => ("driverKind" in options ? options.driverKind : "openai-compatible"),
      onServer: () => options.onServer ?? false,
      strict: () => options.strict ?? false,
      carriesAppManagedTools: () => options.carriesTools,
      pinnedExtensionIds: () => [linear],
      platform: options.platform ?? "darwin",
    });
  };

  it("does not offer sign-in for Tools off", () => {
    expect(records("chat", { toolsOff: true })("chat", threadId)).toBeUndefined();
  });

  it("refuses a different route for the same ID before consulting Project pins", () => {
    expect(records("chat")("work", threadId)).toBeUndefined();
    expect(records("work")("code", threadId)).toBeUndefined();
    expect(records("code")("chat", threadId)).toBeUndefined();
  });

  it("takes the Project's pins for Work and Code, and none for Chat", () => {
    expect(records("work")("work", threadId)?.pinnedExtensionIds).toEqual([linear]);
    expect(records("code")("code", threadId)?.pinnedExtensionIds).toEqual([linear]);
    expect(records("chat")("chat", threadId)).toMatchObject({ projectId, pinnedExtensionIds: [] });
  });

  it("marks a folder or checkout thread in a server Project, which carries hosted connectors only", () => {
    expect(records("work", { onServer: true })("work", threadId)).toMatchObject({
      onServer: true,
      pinnedExtensionIds: [linear],
    });
    expect(records("code", { onServer: true })("code", threadId)).toMatchObject({
      onServer: true,
      pinnedExtensionIds: [linear],
    });
  });

  it.each([
    ["the model is known not to carry Octant's tools", { carriesTools: false }],
    ["the provider is gone", { driverKind: undefined }],
  ])("has no extension tools when %s", (_why, options) => {
    expect(records("work", options)("work", threadId)).toBeUndefined();
    expect(records("code", options)("code", threadId)).toBeUndefined();
  });

  it("has no extension tools in any mode under Strict on Windows", () => {
    for (const mode of ["chat", "work", "code"] as const)
      expect(records(mode, { strict: true, platform: "win32" })(mode, threadId)).toBeUndefined();
  });
});
