import { PassThrough } from "node:stream";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { AGENT_PLUGINS_MCP_SCHEMA } from "@octant/plugin-host/agent-plugins";
import { AgentPluginMcpSessionManager } from "./agentPluginMcpSessionManager";
import { resolveDraftExtensionReference } from "@octant/plugin-host";
import { buildCatalogs } from "./folderlessExtensionResolver";
import { decodeWindowId, decodeThreadWithFolderGrant } from "@octant/contracts";
import {
  decodeExtensionSnapshot,
  type ExtensionEffectiveSnapshot,
  type ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import { ExtensionSelection, ExtensionProviderFamily } from "@octant/contracts/extensions";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  SERVER_CONNECTORS_UNAVAILABLE,
  createEffectiveSkillReader,
  createSelectedExtensionResolver,
} from "./selectedExtensions";
import {
  ExtensionActivationService,
  createLocalExtensionActivationPolicy,
} from "./extensionActivationService";
import { createPersistedExtensionActivationPolicy } from "./persistedExtensionActivationPolicy";
import {
  createStoredExtensionMaterialLoader,
  type ExtensionToolExecutionPort,
} from "./folderlessExtensionResolver";

const digest = `sha256:${"a".repeat(64)}`;
const windowId = decodeWindowId("94000000-0000-4000-8000-000000000020");
const now = "2026-09-15T00:00:00.000Z";
const thread = decodeThreadWithFolderGrant({
  id: "94000000-0000-4000-8000-000000000004",
  projectId: "94000000-0000-4000-8000-000000000005",
  providerInstanceId: "94000000-0000-4000-8000-000000000003",
  modelId: "model-a",
  title: "Synthetic skill validation",
  lifecycle: "active",
  version: 1,
  createdAt: now,
  updatedAt: now,
});
function fixture(mode: "work" | "code", options: { readonly standing?: boolean } = {}) {
  const qualifiedId = `agents-skills-directory:project:review:${digest}`;
  let snapshot = decodeExtensionSnapshot({
    sequence: 1,
    snapshotAt: now,
    packages: [],
    collisions: [],
    skills: [
      {
        skill: {
          qualifiedId,
          name: "review",
          sourceKind: "agents-skills-directory",
          digest,
          available: true,
        },
        source: { kind: "agents-skills-directory", sourceRef: "project" },
        scope: { mode, projectId: thread.projectId, threadRef: thread.id },
        displayName: "Review",
        contentBytes: 29,
        instructions: "Use the synthetic checklist.",
        provenance: { reviewed: true },
        reviewed: true,
        desiredEnabled: true,
        effectiveState: { kind: "effective" },
      },
    ],
  });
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
    mode,
    projectId: thread.projectId,
    threadId: thread.id,
    providerFamily: Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
  } as const;
  const selection = Schema.decodeUnknownSync(ExtensionSelection)({
    kind: "skill",
    skillId: qualifiedId,
    packageDigest: digest,
    catalogEpoch: activation.resolve(snapshot, { scope }).catalogEpoch,
    origin: { kind: "draft", reference: "review" },
  });
  const resolve = createSelectedExtensionResolver({
    snapshot: async () => snapshot,
    resolveEffectiveState: (state, query) => activation.resolve(state, query),
    providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
    ...(options.standing === true ? { currentSnapshot: () => snapshot } : {}),
    materialLoader: createStoredExtensionMaterialLoader({
      readVerifiedComponentText: async () => {
        throw new Error("No installed package");
      },
    }),
  });
  return {
    resolver: (input: Omit<Parameters<typeof resolve>[0], "windowId">) =>
      resolve({ ...input, windowId }),
    selection,
    draftEpoch: activation.resolve(snapshot, { scope: { ...scope, threadId: null } }).catalogEpoch,
    catalog: () =>
      buildCatalogs(snapshot, activation.resolve(snapshot, { scope }), {
        mode,
        threadId: String(thread.id),
        projectId: String(thread.projectId),
        threadVersion: 1,
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      }).addressing,
    snapshot: () => snapshot,
    update: (next: typeof snapshot) => {
      snapshot = next;
    },
  };
}

describe("selected skill context", () => {
  it.each(["work", "code"] as const)(
    "loads reviewed standalone instructions for %s",
    async (mode) => {
      const test = fixture(mode);
      await expect(test.resolver({ mode, thread, selections: [test.selection] })).resolves.toEqual({
        kind: "resolved",
        context: [{ kind: "skill-instructions", text: "Use the synthetic checklist." }],
      });
    },
  );
  it("stays effective for a standalone skill that only this thread's scope holds", async () => {
    const test = fixture("work", { standing: true });
    const result = await test.resolver({ mode: "work", thread, selections: [test.selection] });
    if (result.kind !== "resolved") throw new Error("Expected the skill to resolve.");

    expect(result.stillEffective?.()).toBe(true);
  });

  it("revalidates a new-task draft selection against its created thread", async () => {
    const test = fixture("code");
    test.update(
      decodeExtensionSnapshot({
        ...test.snapshot(),
        skills: test.snapshot().skills?.map((skill) => ({ ...skill, scope: undefined })),
      }),
    );
    await expect(
      test.resolver({
        mode: "code",
        thread,
        selections: [{ ...test.selection, catalogEpoch: test.draftEpoch }],
      }),
    ).resolves.toMatchObject({
      kind: "resolved",
      context: [{ kind: "skill-instructions", text: "Use the synthetic checklist." }],
    });
  });

  it("refuses an unrelated stale catalog epoch", async () => {
    const test = fixture("work");
    await expect(
      test.resolver({
        mode: "work",
        thread,
        selections: [
          Schema.decodeUnknownSync(ExtensionSelection)({
            ...test.selection,
            catalogEpoch: `sha256:${"d".repeat(64)}`,
          }),
        ],
      }),
    ).resolves.toMatchObject({ kind: "unavailable" });
  });

  it.each(["disabled", "changed", "out-of-scope", "missing-material"] as const)(
    "refuses a %s skill at execution",
    async (reason) => {
      const test = fixture("work");
      test.update(
        decodeExtensionSnapshot({
          ...test.snapshot(),
          skills: test.snapshot().skills?.map((skill) => ({
            ...skill,
            ...(reason === "disabled"
              ? {
                  desiredEnabled: false,
                  effectiveState: { kind: "blocked", reason: "component-disabled" },
                }
              : {}),
            ...(reason === "changed"
              ? {
                  skill: {
                    ...skill.skill,
                    digest: `sha256:${"c".repeat(64)}`,
                    qualifiedId: `agents-skills-directory:project:review:sha256:${"c".repeat(64)}`,
                  },
                  instructions: "Changed, unreviewed instructions",
                  reviewed: false,
                  desiredEnabled: false,
                  effectiveState: { kind: "blocked", reason: "review-required" },
                }
              : {}),
            ...(reason === "out-of-scope"
              ? { scope: { mode: "code", projectId: thread.projectId, threadRef: thread.id } }
              : {}),
            ...(reason === "missing-material" ? { instructions: undefined } : {}),
          })),
        }),
      );
      await expect(
        test.resolver({ mode: "work", thread, selections: [test.selection] }),
      ).resolves.toMatchObject({ kind: "unavailable" });
    },
  );

  it("requires an exact source for colliding names and sends only that source", async () => {
    const test = fixture("code");
    test.update(
      decodeExtensionSnapshot({
        ...test.snapshot(),
        skills: [
          ...(test.snapshot().skills ?? []),
          ...(test.snapshot().skills ?? []).map((skill) => ({
            ...skill,
            skill: {
              ...skill.skill,
              qualifiedId: `agents-skills-directory:user-global:review:${digest}`,
            },
            source: { kind: "agents-skills-directory", sourceRef: "user-global" },
            instructions: "Other source instructions.",
          })),
        ],
      }),
    );
    expect(resolveDraftExtensionReference("$review", test.catalog(), "draft").kind).toBe(
      "ambiguous",
    );
    await expect(
      test.resolver({ mode: "code", thread, selections: [test.selection] }),
    ).resolves.toEqual({
      kind: "resolved",
      context: [{ kind: "skill-instructions", text: "Use the synthetic checklist." }],
    });
  });
});

describe("skills a harness lead reads on demand", () => {
  function reader(snapshot: ExtensionSnapshot, mode: "work" | "code" = "code") {
    const activation = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      compatibility: () => true,
      catalogStatus: () => "available",
    });
    const before = JSON.stringify(snapshot);
    const read = createEffectiveSkillReader({
      snapshot: async () => snapshot,
      resolveEffectiveState: (state, query) => activation.resolve(state, query),
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      materialLoader: createStoredExtensionMaterialLoader({
        readVerifiedComponentText: async () => {
          throw new Error("No installed package");
        },
      }),
    })({
      mode,
      threadId: String(thread.id),
      projectId: thread.projectId,
      threadVersion: 1,
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
    });
    return { read, unchanged: () => JSON.stringify(snapshot) === before };
  }

  function withDisabledSkill(snapshot: ExtensionSnapshot): ExtensionSnapshot {
    const [effective] = snapshot.skills ?? [];
    if (effective === undefined) throw new Error("fixture has no skill");
    return decodeExtensionSnapshot({
      ...snapshot,
      skills: [
        { ...effective, description: "Checks a diff against the synthetic checklist." },
        {
          ...effective,
          skill: {
            ...effective.skill,
            name: "deploy",
            qualifiedId: `agents-skills-directory:project:deploy:${digest}`,
          },
          displayName: "Deploy",
          instructions: "Deploy instructions.",
          desiredEnabled: false,
          effectiveState: { kind: "blocked", reason: "component-disabled" },
        },
      ],
    });
  }

  it("lists only the skills effective for the thread, with name and description", async () => {
    const { read } = reader(withDisabledSkill(fixture("code").snapshot()));
    await expect(read.list()).resolves.toEqual({
      status: "listed",
      skills: [{ name: "review", description: "Checks a diff against the synthetic checklist." }],
    });
  });

  it("loads an effective skill's instructions by name", async () => {
    const { read } = reader(withDisabledSkill(fixture("code").snapshot()));
    await expect(read.load("review")).resolves.toEqual({
      status: "loaded",
      name: "review",
      instructions: "Use the synthetic checklist.",
    });
  });

  it("refuses a skill that is not effective and leaves it as it was", async () => {
    const { read, unchanged } = reader(withDisabledSkill(fixture("code").snapshot()));
    await expect(read.load("deploy")).resolves.toMatchObject({
      status: "refused",
      reason: "skill-not-effective",
    });
    await expect(read.load("missing")).resolves.toMatchObject({
      status: "refused",
      reason: "skill-not-found",
    });
    expect(unchanged()).toBe(true);
  });

  it("refuses a skill scoped to another mode's thread", async () => {
    const { read } = reader(fixture("work").snapshot(), "code");
    await expect(read.load("review")).resolves.toMatchObject({ status: "refused" });
    await expect(read.list()).resolves.toEqual({ status: "listed", skills: [] });
  });
});

describe("selected MCP servers in Work and Code", () => {
  const extensionId = "94000000-0000-4000-8000-000000000011";
  const packageId = "94000000-0000-4000-8000-000000000012";
  const catalogEpoch = `sha256:${"b".repeat(64)}`;

  // A second connector beside Notes that runs a program on this host.
  const commandExtensionId = "94000000-0000-4000-8000-000000000021";
  const commandPackageId = "94000000-0000-4000-8000-000000000022";

  function mcpFixture(
    mode: "work" | "code",
    options: {
      readonly carriesTools?: boolean;
      readonly notesState?: { readonly kind: string; readonly reason?: string };
      readonly connectorOff?: (target: {
        readonly extensionId: string;
        readonly componentId: string;
      }) => Promise<boolean>;
    } = {},
  ) {
    const commandPackageState = {
      extensionId: commandExtensionId,
      packageId: commandPackageId,
      slug: "connector-files",
      displayName: "Files",
      stateVersion: 1,
      version: "1.0.0",
      digest,
      source: { kind: "catalog", catalogId: "octant", entryId: "files" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      components: [
        {
          component: {
            id: "files-server",
            kind: "mcp-server",
            displayName: "Files server",
            declaredCapabilities: ["mcp"],
          },
          effectiveState: { kind: "effective" },
        },
      ],
      diagnostics: [],
    };
    const packageState = {
      extensionId,
      packageId,
      slug: "notes",
      displayName: "Notes",
      stateVersion: 1,
      version: "1.0.0",
      digest,
      source: { kind: "catalog", catalogId: "octant", entryId: "notes" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      components: [
        {
          component: {
            id: "notes-server",
            kind: "mcp-server",
            displayName: "Notes server",
            declaredCapabilities: ["mcp"],
          },
          effectiveState: options.notesState ?? { kind: "effective" },
        },
      ],
      diagnostics: [],
    };
    const snapshot = {
      sequence: 1,
      snapshotAt: now,
      packages: [packageState, commandPackageState],
      skills: [],
      collisions: [],
    } as unknown as ExtensionSnapshot;
    const effective = {
      ...snapshot,
      scope: {
        hostId: LOCAL_HOST_ID,
        mode,
        projectId: thread.projectId,
        threadId: thread.id,
        providerFamily: "openai-compatible",
      },
      catalogEpoch,
      catalogStatus: "available",
      stale: false,
    } as unknown as ExtensionEffectiveSnapshot;
    const execute = vi.fn<ExtensionToolExecutionPort["execute"]>(async () => ({
      result: "framed notes",
    }));
    const reconcile = vi.fn(async () => undefined);
    const resolve = createSelectedExtensionResolver({
      snapshot: async () => snapshot,
      resolveEffectiveState: () => effective,
      reconcileEffectiveState: reconcile,
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      materialLoader: {
        load: async ({ entry }) => ({
          tools: [
            {
              name:
                entry.source.kind === "plugin-package" &&
                entry.source.componentId === "files-server"
                  ? "files_read"
                  : "notes_search",
              inputSchema: { type: "object" },
            },
          ],
        }),
      },
      toolExecution: { availability: () => "available", execute },
      carriesAppManagedTools: () => options.carriesTools ?? true,
      // Notes is reached over an address; Files starts a program here.
      mcpServerTransport: async ({ componentId }) =>
        componentId === "notes-server" ? "streamable-http" : "stdio",
      ...(options.connectorOff === undefined ? {} : { connectorOff: options.connectorOff }),
    });
    const selection = Schema.decodeUnknownSync(ExtensionSelection)({
      kind: "plugin",
      extensionId,
      packageId,
      componentId: "notes-server",
      packageVersion: "1.0.0",
      packageDigest: digest,
      catalogEpoch,
      origin: { kind: "draft", reference: "notes" },
    });
    const commandSelection = Schema.decodeUnknownSync(ExtensionSelection)({
      kind: "plugin",
      extensionId: commandExtensionId,
      packageId: commandPackageId,
      componentId: "files-server",
      packageVersion: "1.0.0",
      packageDigest: digest,
      catalogEpoch,
      origin: { kind: "draft", reference: "files" },
    });
    return { resolve, selection, commandSelection, execute, reconcile, effective, snapshot };
  }

  it.each(["work", "code"] as const)(
    "offers a selected MCP server's tools to a %s turn, answered in the thread's own scope and window",
    async (mode) => {
      const test = mcpFixture(mode);
      const result = await test.resolve({ mode, thread, selections: [test.selection], windowId });
      if (result.kind !== "resolved" || result.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(result)}`);
      }
      expect(test.reconcile).toHaveBeenCalledWith(test.effective, [
        { packageId, componentId: "notes-server" },
      ]);
      expect(result.context).toEqual([]);
      expect(result.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);
      await expect(
        result.tools.execute({ name: "notes_search", inputJson: '{"q":"plan"}' }),
      ).resolves.toEqual({ result: "framed notes" });
      expect(test.execute).toHaveBeenCalledWith({
        thread: {
          id: String(thread.id),
          projectId: String(thread.projectId),
          planTurn: false,
          fullAccessTurn: false,
        },
        windowId,
        name: "notes_search",
        inputJson: '{"q":"plan"}',
      });
    },
  );

  it("tells the tool call when a checkout turn runs under Plan or at Full access, so it asks always or never", async () => {
    const test = mcpFixture("code");
    for (const [executionPolicy, planTurn, fullAccessTurn] of [
      ["plan", true, false],
      ["approval-gated", false, false],
      ["full-access", false, true],
    ] as const) {
      const result = await test.resolve({
        mode: "code",
        // The thread a checkout turn resolves with carries that turn's posture.
        thread: { ...thread, executionPolicy } as never,
        selections: [test.selection],
        windowId,
      });
      if (result.kind !== "resolved" || result.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(result)}`);
      }
      await result.tools.execute({ name: "notes_search", inputJson: "{}" });
      expect(test.execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          thread: expect.objectContaining({ planTurn, fullAccessTurn }),
        }),
      );
    }
  });

  it("tells the tool call when a folder thread runs at Full access", async () => {
    const test = mcpFixture("work");
    const result = await test.resolve({
      mode: "work",
      thread: { ...thread, access: "full-access" } as never,
      selections: [test.selection],
      windowId,
    });
    if (result.kind !== "resolved" || result.tools === undefined) {
      throw new Error(`Expected tools, got ${JSON.stringify(result)}`);
    }
    await result.tools.execute({ name: "notes_search", inputJson: "{}" });
    expect(test.execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ thread: expect.objectContaining({ fullAccessTurn: true }) }),
    );
  });

  it.each(["work", "code"] as const)(
    "keeps a selected MCP server through the thread updates a %s turn makes, until the thread is archived",
    async (mode) => {
      const component = {
        id: "notes-server",
        kind: "mcp-server",
        displayName: "Notes server",
        declaredCapabilities: ["mcp"],
      };
      const activationState = {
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
      const snapshot = {
        sequence: 1,
        snapshotAt: now,
        skills: [],
        collisions: [],
        packages: [
          {
            extensionId,
            packageId,
            slug: "notes",
            displayName: "Notes",
            stateVersion: 1,
            version: "1.0.0",
            digest,
            source: { kind: "catalog", catalogId: "octant", entryId: "notes" },
            compatibility: { platforms: ["macos"], modes: [mode], providerFamilies: [] },
            activation: activationState,
            components: [
              { component, activation: activationState, effectiveState: { kind: "effective" } },
            ],
            diagnostics: [],
          },
        ],
      } as unknown as ExtensionSnapshot;
      // The thread record the host reads moves on with every turn, as a
      // journaled thread does; the chip was resolved against version 3.
      const record = { lifecycle: "active", projectId: thread.projectId, version: 3 };
      const readThread = () => record as never;
      const activation = new ExtensionActivationService({
        policy: createPersistedExtensionActivationPolicy({
          readProject: () => ({ lifecycle: "active", type: mode, version: 1 }) as never,
          readThreadWithoutFolder: () => undefined,
          readThreadWithFolderGrant: readThread,
          readThreadWithCheckout: readThread,
        }),
        compatibility: () => true,
        catalogStatus: () => "available",
      });
      const providerFamily = Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible");
      const selection = Schema.decodeUnknownSync(ExtensionSelection)({
        kind: "plugin",
        extensionId,
        packageId,
        componentId: "notes-server",
        packageVersion: "1.0.0",
        packageDigest: digest,
        catalogEpoch: activation.resolve(snapshot, {
          scope: {
            hostId: LOCAL_HOST_ID,
            mode,
            projectId: thread.projectId,
            threadId: thread.id,
            providerFamily,
          },
        }).catalogEpoch,
        origin: { kind: "draft", reference: "notes" },
      });
      const resolve = createSelectedExtensionResolver({
        snapshot: async () => snapshot,
        resolveEffectiveState: (state, query) => activation.resolve(state, query),
        providerFamily: () => providerFamily,
        materialLoader: {
          load: async () => ({
            tools: [{ name: "notes_search", inputSchema: { type: "object" } }],
          }),
        },
        toolExecution: {
          availability: () => "available",
          execute: async () => ({ result: "framed notes" }),
        },
        carriesAppManagedTools: () => true,
      });

      record.version = 9;
      const afterTurns = await resolve({
        mode,
        thread: { ...thread, version: 9 } as never,
        selections: [selection],
        windowId,
      });
      if (afterTurns.kind !== "resolved" || afterTurns.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(afterTurns)}`);
      }
      expect(afterTurns.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);

      record.lifecycle = "archived";
      await expect(
        resolve({
          mode,
          thread: { ...thread, version: 10 } as never,
          selections: [selection],
          windowId,
        }),
      ).resolves.toMatchObject({ kind: "unavailable" });
    },
  );

  it.each(["work", "code"] as const)(
    "offers a Project's pinned plugin to a %s turn as if it were named, once, and skips a pin it cannot place",
    async (mode) => {
      const test = mcpFixture(mode);
      const pinnedOnly = await test.resolve({
        mode,
        thread,
        selections: [],
        pinnedExtensionIds: [extensionId],
        windowId,
      });
      if (pinnedOnly.kind !== "resolved" || pinnedOnly.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(pinnedOnly)}`);
      }
      expect(pinnedOnly.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);

      const doubled = await test.resolve({
        mode,
        thread,
        selections: [test.selection],
        pinnedExtensionIds: [extensionId],
        windowId,
      });
      if (doubled.kind !== "resolved" || doubled.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(doubled)}`);
      }
      expect(doubled.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);

      const unplaceable = await test.resolve({
        mode,
        thread,
        selections: [],
        pinnedExtensionIds: ["94000000-0000-4000-8000-000000000099"],
        windowId,
      });
      expect(unplaceable).toEqual({ kind: "resolved", context: [] });
    },
  );

  it.each(["work", "code"] as const)(
    "offers a hosted connector to a %s thread in a server Project and refuses a command connector there",
    async (mode) => {
      const test = mcpFixture(mode);
      const hosted = await test.resolve({
        mode,
        thread,
        selections: [test.selection],
        onServer: true,
        windowId,
      });
      if (hosted.kind !== "resolved" || hosted.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(hosted)}`);
      }
      expect(hosted.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);
      await expect(
        test.resolve({
          mode,
          thread,
          selections: [test.selection, test.commandSelection],
          onServer: true,
          windowId,
        }),
      ).resolves.toEqual({ kind: "unavailable", message: SERVER_CONNECTORS_UNAVAILABLE });
      // The same command connector stays offered to a thread on this computer.
      const local = await test.resolve({
        mode,
        thread,
        selections: [test.commandSelection],
        windowId,
      });
      if (local.kind !== "resolved" || local.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(local)}`);
      }
      expect(local.tools.definitions.map((definition) => definition.name)).toEqual(["files_read"]);
    },
  );

  it("refuses a skill on a thread in a server Project", async () => {
    const test = fixture("code");
    await expect(
      test.resolver({ mode: "code", thread, selections: [test.selection], onServer: true }),
    ).resolves.toEqual({ kind: "unavailable", message: SERVER_CONNECTORS_UNAVAILABLE });
  });

  it("starts a Project's pinned hosted connector on a server thread and skips a pinned command connector", async () => {
    const test = mcpFixture("code");
    const pinned = await test.resolve({
      mode: "code",
      thread,
      selections: [],
      pinnedExtensionIds: [extensionId, commandExtensionId],
      onServer: true,
      windowId,
    });
    if (pinned.kind !== "resolved" || pinned.tools === undefined) {
      throw new Error(`Expected tools, got ${JSON.stringify(pinned)}`);
    }
    expect(pinned.tools.definitions.map((definition) => definition.name)).toEqual(["notes_search"]);
    await expect(
      test.resolve({
        mode: "code",
        thread,
        selections: [],
        pinnedExtensionIds: [commandExtensionId],
        onServer: true,
        windowId,
      }),
    ).resolves.toEqual({ kind: "resolved", context: [] });
  });

  // A thread started after the person marked Notes for every new thread.
  const offeredThread = decodeThreadWithFolderGrant({
    ...thread,
    offeredExtensionIds: [extensionId],
  });

  it.each(["work", "code"] as const)(
    "offers a marked connector in a new %s thread beside the Project's pins, once",
    async (mode) => {
      const test = mcpFixture(mode);
      const offeredOnly = await test.resolve({
        mode,
        thread: offeredThread,
        selections: [],
        windowId,
      });
      if (offeredOnly.kind !== "resolved" || offeredOnly.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(offeredOnly)}`);
      }
      expect(offeredOnly.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);
      // Pinned, marked and named with @ at once still makes one selection.
      const everywhere = await test.resolve({
        mode,
        thread: offeredThread,
        selections: [test.selection],
        pinnedExtensionIds: [extensionId],
        windowId,
      });
      if (everywhere.kind !== "resolved" || everywhere.tools === undefined) {
        throw new Error(`Expected tools, got ${JSON.stringify(everywhere)}`);
      }
      expect(everywhere.tools.definitions.map((definition) => definition.name)).toEqual([
        "notes_search",
      ]);
    },
  );

  it("a connector with Agent access Off is not offered even when marked, and the turn still runs", async () => {
    const connectorOff = vi.fn(
      async ({ componentId }: { readonly componentId: string }) => componentId === "notes-server",
    );
    const test = mcpFixture("work", { connectorOff });
    await expect(
      test.resolve({
        mode: "work",
        thread: offeredThread,
        selections: [],
        pinnedExtensionIds: [extensionId],
        windowId,
      }),
    ).resolves.toEqual({ kind: "resolved", context: [] });
    expect(connectorOff).toHaveBeenCalledWith({ extensionId, componentId: "notes-server" });
    // Named with @, Off still answers each call; the selection itself stands.
    const named = await test.resolve({
      mode: "work",
      thread: offeredThread,
      selections: [test.selection],
      windowId,
    });
    expect(named.kind).toBe("resolved");
  });

  it.each([
    ["disabled", { kind: "blocked", reason: "disabled" }],
    ["needs sign-in", { kind: "blocked", reason: "mcp-authentication-required" }],
  ] as const)(
    "a marked connector that is %s is skipped rather than failing the turn",
    async (_label, notesState) => {
      const test = mcpFixture("code", { notesState });
      await expect(
        test.resolve({ mode: "code", thread: offeredThread, selections: [], windowId }),
      ).resolves.toEqual({ kind: "resolved", context: [] });
    },
  );

  it("a server Project thread is never offered a command connector, and its turn is not refused because of a mark", async () => {
    const test = mcpFixture("work");
    const both = decodeThreadWithFolderGrant({
      ...thread,
      offeredExtensionIds: [extensionId, commandExtensionId],
    });
    const result = await test.resolve({
      mode: "work",
      thread: both,
      selections: [],
      onServer: true,
      windowId,
    });
    if (result.kind !== "resolved" || result.tools === undefined) {
      throw new Error(`Expected tools, got ${JSON.stringify(result)}`);
    }
    expect(result.tools.definitions.map((definition) => definition.name)).toEqual(["notes_search"]);
    await expect(
      test.resolve({
        mode: "work",
        thread: decodeThreadWithFolderGrant({
          ...thread,
          offeredExtensionIds: [commandExtensionId],
        }),
        selections: [],
        onServer: true,
        windowId,
      }),
    ).resolves.toEqual({ kind: "resolved", context: [] });
  });

  it("a server thread's turn starts no program for a command connector, even when one is pinned, offered or enabled", async () => {
    const test = mcpFixture("work");
    const both = decodeThreadWithFolderGrant({
      ...thread,
      offeredExtensionIds: [extensionId, commandExtensionId],
    });
    const result = await test.resolve({
      mode: "work",
      thread: both,
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      onServer: true,
      windowId,
    });
    expect(result.kind).toBe("resolved");
    // Files is enabled, pinned and marked, yet only Notes is started.
    expect(test.reconcile).toHaveBeenCalledWith(test.effective, [
      { packageId, componentId: "notes-server" },
    ]);
    test.reconcile.mockClear();
    await test.resolve({
      mode: "work",
      thread: decodeThreadWithFolderGrant({ ...thread, offeredExtensionIds: [commandExtensionId] }),
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      onServer: true,
      windowId,
    });
    expect(test.reconcile).toHaveBeenCalledWith(test.effective, []);
  });

  it.each(["work", "code"] as const)(
    "a turn starts only the connectors it uses, so marking one connector does not start the others for every new %s thread",
    async (mode) => {
      const test = mcpFixture(mode);
      await test.resolve({ mode, thread: offeredThread, selections: [], windowId });
      expect(test.reconcile).toHaveBeenCalledWith(test.effective, [
        { packageId, componentId: "notes-server" },
      ]);
      // Named with @, a connector is started for that turn as well.
      test.reconcile.mockClear();
      await test.resolve({
        mode,
        thread: offeredThread,
        selections: [test.commandSelection],
        windowId,
      });
      expect(test.reconcile).toHaveBeenCalledWith(test.effective, [
        { packageId: commandPackageId, componentId: "files-server" },
        { packageId, componentId: "notes-server" },
      ]);
    },
  );

  it("starts no marked connector whose Agent access is Off or whose model cannot carry its tools", async () => {
    const off = mcpFixture("work", { connectorOff: async () => true });
    await off.resolve({ mode: "work", thread: offeredThread, selections: [], windowId });
    expect(off.reconcile).toHaveBeenCalledWith(off.effective, []);
    const toolless = mcpFixture("work", { carriesTools: false });
    await toolless.resolve({ mode: "work", thread: offeredThread, selections: [], windowId });
    expect(toolless.reconcile).toHaveBeenCalledWith(toolless.effective, []);
  });

  it("skips a marked connector when the provider cannot carry Octant's tools", async () => {
    const test = mcpFixture("work", { carriesTools: false });
    await expect(
      test.resolve({ mode: "work", thread: offeredThread, selections: [], windowId }),
    ).resolves.toEqual({ kind: "resolved", context: [] });
  });

  it("refuses a tool the turn did not select", async () => {
    const test = mcpFixture("work");
    const result = await test.resolve({
      mode: "work",
      thread,
      selections: [test.selection],
      windowId,
    });
    if (result.kind !== "resolved") throw new Error("Expected a resolved selection.");
    await expect(result.tools?.execute({ name: "other_tool", inputJson: "{}" })).resolves.toEqual({
      result: { error: "extension-tool-not-selected" },
      isError: true,
    });
    expect(test.execute).not.toHaveBeenCalled();
  });

  it("refuses a selected server when the provider cannot carry Octant's tools", async () => {
    const test = mcpFixture("work", { carriesTools: false });
    await expect(
      test.resolve({ mode: "work", thread, selections: [test.selection], windowId }),
    ).resolves.toMatchObject({
      kind: "unavailable",
      message: expect.stringMatching(/cannot carry/),
    });
  });

  it("defers starting a pinned local stdio server on subsequent threads while preserving Plan approvals, unselected skips, and server Project refusals", async () => {
    let starts = 0;
    const approvals: Array<{ readonly planTurn?: boolean; readonly mcpToolName: string }> = [];
    const manager = new AgentPluginMcpSessionManager({
      store: {
        contentRoot: () => "/tmp/plugin",
        pluginDataRoot: () => "/tmp/plugin-data",
        readVerifiedConfiguration: async () =>
          JSON.stringify({
            $schema: AGENT_PLUGINS_MCP_SCHEMA,
            mcpServers: {
              "Files server": { type: "stdio", command: "./files-server" },
            },
          }),
      },
      authorizeToolCall: async (call) => {
        approvals.push({
          ...(call.thread.planTurn === undefined ? {} : { planTurn: call.thread.planTurn }),
          mcpToolName: call.mcpToolName,
        });
        return false;
      },
      recordExternalContentIngestion: () => ({
        kind: "recorded",
        taint: { externalContentIngested: true, ingestedSources: ["mcp-tool"] },
      }),
      stdioSupervisor: {
        startInteractive: async () => {
          starts += 1;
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
              pid: 51_000 + starts,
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
        },
      },
    });
    const base = mcpFixture("work");
    const resolve = createSelectedExtensionResolver({
      snapshot: async () => base.snapshot,
      resolveEffectiveState: (_snapshot, query) => ({
        ...base.effective,
        scope: query.scope,
      }),
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      reconcileEffectiveState: async (effective, placed) => {
        await manager.reconcile(effective, placed);
        return manager.projectEffectiveState(effective);
      },
      materialLoader: createStoredExtensionMaterialLoader(
        {
          readVerifiedComponentText: async () => {
            throw new Error("unused");
          },
        },
        {
          mcpToolsForComponent: ({ packageId: pkgId, componentId, scope }) =>
            manager.toolDefinitionsFor(pkgId, componentId, scope),
        },
      ),
      toolExecution: manager.createToolExecutionPort(),
      carriesAppManagedTools: () => true,
      mcpServerTransport: async () => "stdio",
    });

    // Unselected server starts zero processes.
    await resolve({ mode: "work", thread, selections: [], windowId });
    expect(starts).toBe(0);

    // Server Project refuses local stdio server without starting anything.
    const onServerResult = await resolve({
      mode: "work",
      thread,
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      onServer: true,
      windowId,
    });
    expect(onServerResult).toEqual({ kind: "resolved", context: [] });
    expect(starts).toBe(0);

    // Thread 1 discovers the pinned stdio server (1 start).
    const first = await resolve({
      mode: "work",
      thread,
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      windowId,
    });
    expect(first.kind).toBe("resolved");
    expect(starts).toBe(1);

    // Thread 2 in Plan mode gets the cached tool with zero additional starts, and first call still asks Plan approval.
    const planThread = decodeThreadWithFolderGrant({
      ...thread,
      id: "94000000-0000-4000-8000-000000000099",
      access: "plan",
    });
    const second = await resolve({
      mode: "work",
      thread: planThread,
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      windowId,
    });
    if (second.kind !== "resolved" || second.tools === undefined) {
      throw new Error("Expected resolved tools for second thread.");
    }
    expect(starts).toBe(1);
    const tool = second.tools.definitions[0];
    if (tool === undefined) throw new Error("Expected tool definition.");
    const outcome = await second.tools.execute({ name: tool.name, inputJson: "{}" });
    expect(outcome).toEqual({
      result: { error: "extension-tool-approval-required" },
      isError: true,
    });
    expect(approvals).toEqual([{ planTurn: true, mcpToolName: "read_index" }]);
    expect(starts).toBe(2);
    await manager.drainAll();
  });

  it("lets two Projects apply different overrides, restores inheritance cleanly, and keeps explicit @ working once under suppress", async () => {
    const test = mcpFixture("work");
    const projectAThread = decodeThreadWithFolderGrant({
      ...thread,
      projectId: "94000000-0000-4000-8000-0000000000a1",
      offeredExtensionIds: [extensionId],
    });
    const projectBThread = decodeThreadWithFolderGrant({
      ...thread,
      id: "94000000-0000-4000-8000-0000000000b2",
      projectId: "94000000-0000-4000-8000-0000000000b1",
      offeredExtensionIds: [],
    });

    // Project A suppresses the inherited Notes offer and pins Files.
    const suppressedAndPinned = await test.resolve({
      mode: "work",
      thread: projectAThread,
      selections: [],
      pinnedExtensionIds: [commandExtensionId],
      suppressedExtensionIds: [extensionId],
      windowId,
    });
    if (suppressedAndPinned.kind !== "resolved" || suppressedAndPinned.tools === undefined) {
      throw new Error("Expected resolved tools for Project A.");
    }
    expect(suppressedAndPinned.tools.definitions.map((d) => d.name)).toEqual(["files_read"]);

    // Project B pins Notes while having no inherited offers.
    const pinnedInB = await test.resolve({
      mode: "work",
      thread: projectBThread,
      selections: [],
      pinnedExtensionIds: [extensionId],
      windowId,
    });
    if (pinnedInB.kind !== "resolved" || pinnedInB.tools === undefined) {
      throw new Error("Expected resolved tools for Project B.");
    }
    expect(pinnedInB.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);

    // Restoring Project A back to Default (inherit) restores Notes without touching thread history.
    const restored = await test.resolve({
      mode: "work",
      thread: projectAThread,
      selections: [],
      pinnedExtensionIds: [],
      suppressedExtensionIds: [],
      windowId,
    });
    if (restored.kind !== "resolved" || restored.tools === undefined) {
      throw new Error("Expected restored inherited tools.");
    }
    expect(restored.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);

    // Explicit @ under suppress places the exact named component once.
    test.reconcile.mockClear();
    const explicitUnderSuppress = await test.resolve({
      mode: "work",
      thread: projectAThread,
      selections: [test.selection],
      suppressedExtensionIds: [extensionId],
      windowId,
    });
    if (explicitUnderSuppress.kind !== "resolved" || explicitUnderSuppress.tools === undefined) {
      throw new Error("Expected explicit @ selection to work under suppress.");
    }
    expect(explicitUnderSuppress.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);
    expect(test.reconcile).toHaveBeenCalledWith(test.effective, [
      { packageId, componentId: "notes-server" },
    ]);
  });

  it("skips incompatible Project pins when the model cannot carry tools while still refusing explicit @", async () => {
    const test = mcpFixture("code", { carriesTools: false });
    await expect(
      test.resolve({
        mode: "code",
        thread,
        selections: [],
        pinnedExtensionIds: [extensionId],
        windowId,
      }),
    ).resolves.toEqual({ kind: "resolved", context: [] });
    expect(test.reconcile).toHaveBeenCalledWith(test.effective, []);

    await expect(
      test.resolve({
        mode: "code",
        thread,
        selections: [test.selection],
        pinnedExtensionIds: [extensionId],
        windowId,
      }),
    ).resolves.toMatchObject({
      kind: "unavailable",
      message: expect.stringMatching(/cannot carry/),
    });
  });

  it("does not silently revive historical offeredExtensionIds after uninstall and reinstall of the same extensionId", async () => {
    const base = mcpFixture("work");
    const reconcileSpy = vi.fn();
    const resolve = createSelectedExtensionResolver({
      snapshot: async () => base.snapshot,
      resolveEffectiveState: () => base.effective,
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      reconcileEffectiveState: async (effective, placed) => {
        reconcileSpy(effective, placed);
        return effective;
      },
      materialLoader: {
        load: async ({ entry }) => ({
          tools:
            entry.source.kind === "plugin-package" && entry.source.componentId === "notes-server"
              ? [
                  {
                    name: "notes_search",
                    description: "Search notes",
                    inputSchema: { type: "object", properties: {} },
                  },
                ]
              : [],
        }),
      },
      toolExecution: { availability: () => "available", execute: base.execute },
      carriesAppManagedTools: () => true,
      mcpServerTransport: async () => "streamable-http",
      extensionInstallInfo: (id) =>
        id === extensionId
          ? {
              installGeneration: 2,
              installedAt: "2026-10-20T12:00:00.000Z",
              reinstalledAt: "2026-10-20T12:00:00.000Z",
              reinstalledSequence: 20,
            }
          : undefined,
      threadCreatedSequence: (id) => (id === String(offeredThread.id) ? 10 : 25),
    });

    // Old thread created before reinstall (seq 10 < 20) does NOT automatically get the reinstalled server.
    const oldResult = await resolve({
      mode: "work",
      thread: offeredThread,
      selections: [],
      windowId,
    });
    expect(oldResult).toEqual({ kind: "resolved", context: [] });
    expect(reconcileSpy).toHaveBeenCalledWith(base.effective, []);

    // New thread created after reinstall (seq 25 > 20) DOES receive its captured offer.
    const newerThread = decodeThreadWithFolderGrant({
      ...offeredThread,
      id: "94000000-0000-4000-8000-0000000000f9",
      createdAt: "2026-10-20T12:05:00.000Z",
    });
    const newResult = await resolve({
      mode: "work",
      thread: newerThread,
      selections: [],
      windowId,
    });
    if (newResult.kind !== "resolved" || newResult.tools === undefined) {
      throw new Error("Expected newer thread to receive post-reinstall offer.");
    }
    expect(newResult.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);

    // Renewed intent on the old thread (Project pin or explicit @) still works.
    const pinnedOld = await resolve({
      mode: "work",
      thread: offeredThread,
      selections: [],
      pinnedExtensionIds: [extensionId],
      windowId,
    });
    if (pinnedOld.kind !== "resolved" || pinnedOld.tools === undefined) {
      throw new Error("Expected Project pin to work on old thread after reinstall.");
    }
    expect(pinnedOld.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);
  });

  it("preserves whole-package pin semantics by skipping a package when any component in it is blocked", async () => {
    const base = mcpFixture("work");
    const reconcileSpy = vi.fn();
    const effectiveWithBlockedSibling = {
      ...base.effective,
      packages: base.effective.packages.map((pkg) =>
        String(pkg.extensionId) === extensionId
          ? {
              ...pkg,
              components: [
                ...pkg.components,
                {
                  component: {
                    id: "notes-extra",
                    kind: "mcp-server",
                    displayName: "Notes Extra",
                    declaredCapabilities: ["mcp"],
                  },
                  activation: { ...pkg.activation, componentDesired: false },
                  effectiveState: { kind: "blocked", reason: "component-disabled" },
                  contextContribution: { kind: "zero", reason: "component-disabled" },
                },
              ],
            }
          : pkg,
      ),
    } as typeof base.effective;

    const resolve = createSelectedExtensionResolver({
      snapshot: async () => base.snapshot,
      resolveEffectiveState: () => effectiveWithBlockedSibling,
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      reconcileEffectiveState: async (effective, placed) => {
        reconcileSpy(effective, placed);
        return effective;
      },
      materialLoader: {
        load: async ({ entry }) => ({
          tools:
            entry.source.kind === "plugin-package" && entry.source.componentId === "notes-server"
              ? [
                  {
                    name: "notes_search",
                    description: "Search notes",
                    inputSchema: { type: "object", properties: {} },
                  },
                ]
              : [],
        }),
      },
      toolExecution: { availability: () => "available", execute: base.execute },
      carriesAppManagedTools: () => true,
      mcpServerTransport: async () => "streamable-http",
    });

    // Standing pin skips the entire package because notes-extra is disabled.
    const pinned = await resolve({
      mode: "work",
      thread,
      selections: [],
      pinnedExtensionIds: [extensionId],
      windowId,
    });
    expect(pinned).toEqual({ kind: "resolved", context: [] });
    expect(reconcileSpy).toHaveBeenCalledWith(effectiveWithBlockedSibling, []);

    // Explicit @ on the effective component still works once.
    const explicit = await resolve({
      mode: "work",
      thread,
      selections: [base.selection],
      windowId,
    });
    if (explicit.kind !== "resolved" || explicit.tools === undefined) {
      throw new Error("Expected explicit @ component selection to resolve.");
    }
    expect(explicit.tools.definitions.map((d) => d.name)).toEqual(["notes_search"]);
  });

  it("populates attachedServers snapshot for both Work and Code turns when inspectScope is wired", async () => {
    for (const mode of ["work", "code"] as const) {
      const base = mcpFixture(mode);
      const resolve = createSelectedExtensionResolver({
        snapshot: async () => base.snapshot,
        resolveEffectiveState: () => base.effective,
        providerFamily: () =>
          Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
        reconcileEffectiveState: async (effective) => effective,
        materialLoader: {
          load: async ({ entry }) => ({
            tools:
              entry.source.kind === "plugin-package" && entry.source.componentId === "notes-server"
                ? [
                    {
                      name: "notes_search",
                      description: "Search notes",
                      inputSchema: { type: "object", properties: {} },
                    },
                  ]
                : [],
          }),
        },
        toolExecution: { availability: () => "available", execute: base.execute },
        carriesAppManagedTools: () => true,
        mcpServerTransport: async () => "streamable-http",
        inspectScope: (_scope, targets) =>
          targets.map((target) => ({
            extensionId: target.extensionId,
            packageId: target.packageId,
            componentId: target.componentId,
            runtimeState: "live-connected" as const,
            toolsSource: "live" as const,
            toolNames: ["notes_search"],
          })),
      });

      const resolved = await resolve({
        mode,
        thread,
        selections: [],
        pinnedExtensionIds: [extensionId],
        windowId,
      });
      if (resolved.kind !== "resolved") throw new Error("Expected resolved result");
      expect(resolved.attachedServers).toEqual([
        {
          extensionId,
          packageId: String(base.snapshot.packages[0]!.packageId),
          componentId: "notes-server",
          packageName: "Notes",
          serverName: "Notes server",
          source: "project-pin",
          runtimeAtStart: "live-connected",
          toolNames: ["notes_search"],
        },
      ]);
    }
  });
});
