import { decodeExtensionSnapshot } from "@octant/contracts/extension-rpc";
import { Schema } from "effect";
import { ExtensionSelection, ExtensionProviderFamily } from "@octant/contracts/extensions";
import { MAX_PROVIDER_TOOLS, type ThreadWithoutFolder } from "@octant/contracts";
import type {
  ExtensionEffectiveSnapshot,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type { ExtensionEffectiveState } from "@octant/contracts/extensions";
import { describe, expect, it, vi } from "vitest";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import {
  buildCatalogs,
  createFolderlessExtensionResolver,
  createStoredExtensionMaterialLoader,
  UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
  type ExtensionMaterialLoaderPort,
} from "./folderlessExtensionResolver";

const extensionId = "94000000-0000-4000-8000-000000000001";
const packageId = "94000000-0000-4000-8000-000000000002";
const providerInstanceId = "94000000-0000-4000-8000-000000000003";
const threadId = "94000000-0000-4000-8000-000000000004";
const digest = `sha256:${"a".repeat(64)}`;
const catalogEpoch = `sha256:${"b".repeat(64)}`;

function thread(): ThreadWithoutFolder {
  return {
    id: threadId,
    title: "Extensions",
    lifecycle: "active",
    providerInstanceId,
    modelId: "generic-model",
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be helpful.",
    version: 1,
    createdAt: "2026-07-29T00:00:00.000Z",
    updatedAt: "2026-07-29T00:00:00.000Z",
  } as never;
}

function snapshots(
  effectiveState: ExtensionEffectiveState,
  componentKind:
    | "skill-instructions"
    | "mcp-tool"
    | "mcp-prompt"
    | "mcp-resource" = "skill-instructions",
): {
  readonly snapshot: ExtensionSnapshot;
  readonly effective: ExtensionEffectiveSnapshot;
} {
  const packageState = {
    extensionId,
    packageId,
    slug: "review-tools",
    displayName: "Review tools",
    stateVersion: 4,
    version: "1.0.0",
    digest,
    source: { kind: "catalog", catalogId: "octant", entryId: "review-tools" },
    compatibility: { platforms: ["macos"], modes: ["chat"], providerFamilies: [] },
    activation: activation(true),
    components: [
      {
        component: {
          id: "review",
          kind: componentKind,
          displayName: "Review guidance",
          declaredCapabilities: componentKind === "skill-instructions" ? ["instructions"] : ["mcp"],
          ...(componentKind === "skill-instructions" ? { contentReference: "content:review" } : {}),
        },
        activation: activation(true),
        effectiveState,
      },
    ],
    diagnostics: [],
  } as const;
  const snapshot = {
    sequence: 8,
    snapshotAt: "2026-07-29T00:00:00.000Z",
    packages: [packageState],
    skills: [],
    collisions: [],
  } as unknown as ExtensionSnapshot;
  const effective = {
    ...snapshot,
    scope: {
      hostId: "local",
      mode: "chat",
      projectId: null,
      threadId,
      providerFamily: "openai-compatible",
    },
    catalogEpoch,
    catalogStatus: "available",
    stale: false,
    packages: [
      {
        ...packageState,
        components: packageState.components.map((component) => ({
          ...component,
          policy: {
            revision: 1,
            projectRevision: 1,
            threadRevision: 1,
            hostAllowed: true,
            modeAllowed: true,
            projectAllowed: true,
            threadAllowed: true,
            policyAllowed: true,
          },
          contextContribution: {
            kind: "zero" as const,
            reason:
              effectiveState.kind === "effective"
                ? ("not-selected" as const)
                : effectiveState.reason,
          },
        })),
      },
    ],
  } as unknown as ExtensionEffectiveSnapshot;
  return { snapshot, effective };
}

function activation(componentDesired: boolean) {
  return {
    installed: true,
    trusted: true,
    pluginDesired: true,
    componentDesired,
    compatible: true,
    policyAllowed: true,
    quarantined: false,
    draining: false,
    broken: false,
    unavailable: false,
    interrupted: false,
    waiting: false,
  };
}

function selection(componentId = "review") {
  return {
    kind: "plugin" as const,
    extensionId: extensionId as never,
    packageId: packageId as never,
    componentId: componentId as never,
    packageVersion: "1.0.0" as never,
    packageDigest: digest as never,
    catalogEpoch: catalogEpoch as never,
    origin: { kind: "draft" as const, reference: "draft-1" },
  };
}

describe("authoritative extension Chat resolver", () => {
  it("composes selected verified material from the effective projection", async () => {
    const state = snapshots({ kind: "effective" });
    const load = vi.fn<ExtensionMaterialLoaderPort["load"]>(async () => ({
      context: { kind: "skill-instructions", text: "Use verified review guidance." },
      tools: [],
    }));
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    const result = await resolver({ phase: "send", thread: thread(), selections: [selection()] });

    expect(result.entries).toHaveLength(1);
    expect(result.entries[0]?.providerContext).toEqual({
      kind: "skill-instructions",
      text: "Use verified review guidance.",
    });
    expect(load).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({
        entry: expect.objectContaining({
          source: expect.objectContaining({ packageId, componentId: "review" }),
        }),
        effectiveSnapshot: state.effective,
      }),
    );
  });

  it("reconciles executable sessions in the requesting thread authority scope", async () => {
    const state = snapshots({ kind: "effective" });
    const reconcileEffectiveState = vi.fn(async () => undefined);
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      reconcileEffectiveState,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load: async () => ({ tools: [] }) },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    await resolver({ phase: "send", thread: thread(), selections: [selection()] });

    expect(reconcileEffectiveState).toHaveBeenCalledOnce();
    expect(reconcileEffectiveState).toHaveBeenCalledWith(state.effective, expect.any(Array));
  });

  it("uses the post-reconcile projection before loading selected MCP material", async () => {
    const state = snapshots({ kind: "effective" });
    const unavailable = snapshots({ kind: "blocked", reason: "unavailable" }).effective;
    const load = vi.fn<ExtensionMaterialLoaderPort["load"]>(async () => ({ tools: [] }));
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      reconcileEffectiveState: async () => unavailable,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    await expect(
      resolver({ phase: "send", thread: thread(), selections: [selection()] }),
    ).rejects.toThrow(/unavailable/i);
    expect(load).not.toHaveBeenCalled();
  });

  it("rejects execution of a tool that was not selected for the turn", async () => {
    const state = snapshots({ kind: "effective" });
    const execute = vi.fn(async () => ({ result: { ok: true } }));
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [{ name: "selected_tool", inputSchema: { type: "object" } }],
        }),
      },
      toolExecution: { availability: () => "available", execute },
    });
    const windowId = "44000000-0000-4000-8000-000000000020" as never;
    const selectedThread = thread();
    const result = await resolver({
      phase: "send",
      thread: selectedThread,
      selections: [selection()],
      windowId,
    });

    await expect(
      result.toolSet?.execute({ name: "unselected_tool", inputJson: "{}" }),
    ).resolves.toEqual({ result: { error: "extension-tool-not-selected" }, isError: true });
    expect(execute).not.toHaveBeenCalled();
    await result.toolSet?.execute({ name: "selected_tool", inputJson: "{}" });
    expect(execute).toHaveBeenCalledWith({
      windowId,
      thread: selectedThread,
      name: "selected_tool",
      inputJson: "{}",
    });
  });

  it("offers a connector marked for every new thread in a new text thread without @", async () => {
    const state = snapshots({ kind: "effective" }, "mcp-tool");
    const connectorOff = vi.fn(async () => false);
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [{ name: "selected_tool", inputSchema: { type: "object" } }],
        }),
      },
      toolExecution: { availability: () => "available", execute: vi.fn() },
      connectorOff,
    });
    const offered = { ...thread(), offeredExtensionIds: [extensionId] } as never;
    const result = await resolver({ phase: "send", thread: offered, selections: [] });
    expect(result.toolSet?.definitions.map((definition) => definition.name)).toEqual([
      "selected_tool",
    ]);
    // The turn records only what the person chose; the offer comes from the thread.
    expect(result.selections).toEqual([]);
    // Named with @ as well, it is still one selection.
    const both = await resolver({ phase: "send", thread: offered, selections: [selection()] });
    expect(both.toolSet?.definitions.map((definition) => definition.name)).toEqual([
      "selected_tool",
    ]);
  });

  it("a folderless turn starts only the connector it uses, not every enabled one, and none when its offers are skipped", async () => {
    const state = snapshots({ kind: "effective" }, "mcp-tool");
    const [base] = state.effective.packages;
    const [tool] = base?.components ?? [];
    if (base === undefined || tool === undefined) throw new Error("Expected a component.");
    const server = (id: string) => ({
      ...tool,
      component: { ...tool.component, id: id as never, kind: "mcp-server" as const },
    });
    // Two enabled servers; the marked plugin's tool belongs to the first.
    const effective: ExtensionEffectiveSnapshot = {
      ...state.effective,
      packages: [
        {
          ...base,
          components: [
            {
              ...tool,
              component: { ...tool.component, parentComponentId: "review-server" as never },
            },
            server("review-server"),
          ],
        },
        {
          ...base,
          extensionId: "94000000-0000-4000-8000-000000000011" as never,
          packageId: "94000000-0000-4000-8000-000000000012" as never,
          components: [server("other-server")],
        },
      ],
    };
    const reconcileEffectiveState = vi.fn(async () => undefined);
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => effective,
      reconcileEffectiveState,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load: async () => ({ tools: [] }) },
      toolExecution: { availability: () => "available", execute: vi.fn() },
    });
    const offered = { ...thread(), offeredExtensionIds: [extensionId] } as never;
    await resolver({ phase: "send", thread: offered, selections: [] });
    expect(reconcileEffectiveState).toHaveBeenCalledWith(effective, [
      { packageId, componentId: "review-server" },
    ]);
    reconcileEffectiveState.mockClear();
    await resolver({ phase: "send", thread: offered, selections: [], skipOffered: true });
    expect(reconcileEffectiveState).toHaveBeenCalledWith(effective, []);
  });

  it("does not offer a marked connector whose Agent access is Off, or that is not effective, and the turn still runs", async () => {
    const effective = snapshots({ kind: "effective" }, "mcp-tool");
    const load = vi.fn(async () => ({
      tools: [{ name: "selected_tool", inputSchema: { type: "object" } }],
    }));
    const off = createFolderlessExtensionResolver({
      snapshot: () => effective.snapshot,
      resolveEffectiveState: () => effective.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load },
      toolExecution: { availability: () => "available", execute: vi.fn() },
      connectorOff: async () => true,
    });
    const offered = { ...thread(), offeredExtensionIds: [extensionId] } as never;
    await expect(off({ phase: "send", thread: offered, selections: [] })).resolves.toEqual({
      selections: [],
      entries: [],
    });
    const blocked = snapshots({ kind: "blocked", reason: "disabled" } as never, "mcp-tool");
    const disabled = createFolderlessExtensionResolver({
      snapshot: () => blocked.snapshot,
      resolveEffectiveState: () => blocked.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load },
      toolExecution: { availability: () => "available", execute: vi.fn() },
    });
    await expect(disabled({ phase: "send", thread: offered, selections: [] })).resolves.toEqual({
      selections: [],
      entries: [],
    });
    expect(load).not.toHaveBeenCalled();
  });

  it("runs the tools of a turn the host sent with no window under the host's own scope", async () => {
    const state = snapshots({ kind: "effective" });
    const execute = vi.fn(async () => ({ result: { ok: true } }));
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [{ name: "selected_tool", inputSchema: { type: "object" } }],
        }),
      },
      toolExecution: { availability: () => "available", execute },
    });
    // A usage-limit retry replays the turn's selections with no window.
    const result = await resolver({ phase: "replay", thread: thread(), selections: [selection()] });

    await result.toolSet?.execute({ name: "selected_tool", inputJson: "{}" });
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ windowId: ROUTINE_HOST_SCOPE_ID, name: "selected_tool" }),
    );
  });

  it("rejects selected material whose MCP catalogue exceeds provider capacity", async () => {
    const state = snapshots({ kind: "effective" });
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: Array.from({ length: MAX_PROVIDER_TOOLS + 1 }, (_, index) => ({
            name: `tool_${index}`,
            inputSchema: { type: "object" },
          })),
        }),
      },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    await expect(
      resolver({ phase: "send", thread: thread(), selections: [selection()] }),
    ).rejects.toThrow(/extension-tool-overflow/i);
  });

  it("rejects stored MCP material when no provider-compatible tools remain", async () => {
    const state = snapshots({ kind: "effective" });
    const packageState = state.effective.packages[0]!;
    const componentState = packageState.components[0]!;
    const effectiveSnapshot = {
      ...state.effective,
      packages: [
        {
          ...packageState,
          components: [
            {
              ...componentState,
              component: {
                ...componentState.component,
                kind: "mcp-server",
              },
            },
          ],
        },
      ],
    } as unknown as ExtensionEffectiveSnapshot;
    const snapshot = {
      ...state.snapshot,
      packages: [
        {
          ...state.snapshot.packages[0]!,
          components: [
            {
              ...state.snapshot.packages[0]!.components[0]!,
              component: {
                ...state.snapshot.packages[0]!.components[0]!.component,
                kind: "mcp-server",
              },
            },
          ],
        },
      ],
    } as unknown as ExtensionSnapshot;
    const loader = createStoredExtensionMaterialLoader(
      { readVerifiedComponentText: vi.fn() },
      { mcpToolsForComponent: () => [] },
    );

    await expect(
      loader.load({
        entry: {
          source: {
            kind: "plugin-package",
            extensionId,
            packageId,
            componentId: "review",
            version: "1.0.0",
            digest,
          },
        } as never,
        effectiveSnapshot,
      }),
    ).rejects.toThrow(/no provider-compatible tools/i);

    const resolver = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: () => effectiveSnapshot,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: loader,
      toolExecution: UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
    });
    await expect(
      resolver({ phase: "send", thread: thread(), selections: [selection()] }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
  });

  it("loads zero material when the authoritative effective component is blocked", async () => {
    const state = snapshots({ kind: "blocked", reason: "component-disabled" });
    const load = vi.fn<ExtensionMaterialLoaderPort["load"]>();
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => state.snapshot,
      resolveEffectiveState: () => state.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: { load },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    await expect(
      resolver({ phase: "replay", thread: thread(), selections: [selection()] }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
    expect(load).not.toHaveBeenCalled();
  });

  it("fails closed instead of advertising executable tools when supervision is unavailable", async () => {
    const state = snapshots({ kind: "effective" });
    const packageComponent = state.snapshot.packages[0]!.components[0]!;
    const effectiveComponent = state.effective.packages[0]!.components[0]!;
    const toolComponent = {
      id: "review",
      kind: "mcp-tool",
      displayName: "Review tool",
      declaredCapabilities: ["mcp"],
    } as const;
    const toolState = {
      snapshot: {
        ...state.snapshot,
        packages: [
          {
            ...state.snapshot.packages[0]!,
            components: [{ ...packageComponent, component: toolComponent }],
          },
        ],
      } as unknown as ExtensionSnapshot,
      effective: {
        ...state.effective,
        packages: [
          {
            ...state.effective.packages[0]!,
            components: [{ ...effectiveComponent, component: toolComponent }],
          },
        ],
      } as unknown as ExtensionEffectiveSnapshot,
    };
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => toolState.snapshot,
      resolveEffectiveState: () => toolState.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [{ name: "review_project", inputSchema: { type: "object", properties: {} } }],
        }),
      },
      toolExecution: UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
    });

    await expect(
      resolver({ phase: "send", thread: thread(), selections: [selection()] }),
    ).rejects.toMatchObject({ failure: { category: "unavailable" } });
  });

  it.each(["mcp-tool", "mcp-prompt", "mcp-resource"] as const)(
    "never reads or injects unsupported %s source as provider instructions",
    async (componentKind) => {
      const state = snapshots({ kind: "effective" }, componentKind);
      const readVerifiedComponentText = vi.fn(async () => "untrusted component source");
      const resolver = createFolderlessExtensionResolver({
        snapshot: () => state.snapshot,
        resolveEffectiveState: () => state.effective,
        providerFamily: () => "openai-compatible" as never,
        materialLoader: createStoredExtensionMaterialLoader({ readVerifiedComponentText }),
        toolExecution: UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
      });

      await expect(
        resolver({ phase: "send", thread: thread(), selections: [selection()] }),
      ).rejects.toMatchObject({ failure: { category: "unavailable" } });
      expect(readVerifiedComponentText).not.toHaveBeenCalled();
    },
  );

  it("keeps instruction context associated with its capability after a context-free tool", async () => {
    const state = snapshots({ kind: "effective" });
    const packageComponent = state.snapshot.packages[0]!.components[0]!;
    const effectiveComponent = state.effective.packages[0]!.components[0]!;
    const toolComponent = {
      component: {
        id: "execute",
        kind: "mcp-tool",
        displayName: "Review tool",
        declaredCapabilities: ["mcp"],
      },
      activation: activation(true),
      effectiveState: { kind: "effective" as const },
    };
    const mixedState = {
      snapshot: {
        ...state.snapshot,
        packages: [
          {
            ...state.snapshot.packages[0]!,
            components: [toolComponent, packageComponent],
          },
        ],
      } as unknown as ExtensionSnapshot,
      effective: {
        ...state.effective,
        packages: [
          {
            ...state.effective.packages[0]!,
            components: [
              {
                ...toolComponent,
                policy: effectiveComponent.policy,
                contextContribution: effectiveComponent.contextContribution,
              },
              effectiveComponent,
            ],
          },
        ],
      } as unknown as ExtensionEffectiveSnapshot,
    };
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => mixedState.snapshot,
      resolveEffectiveState: () => mixedState.effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async ({ entry }) =>
          entry.componentKind === "mcp-tool"
            ? { tools: [] }
            : {
                context: { kind: "skill-instructions", text: "Use verified review guidance." },
                tools: [],
              },
      },
      toolExecution: { availability: () => "available", execute: async () => ({ result: {} }) },
    });

    const result = await resolver({
      phase: "send",
      thread: thread(),
      selections: [selection("execute"), selection("review")],
    });

    expect(result.entries).toHaveLength(2);
    expect(result.entries[0]).not.toHaveProperty("providerContext");
    expect(result.entries[1]?.providerContext).toEqual({
      kind: "skill-instructions",
      text: "Use verified review guidance.",
    });
  });
});

describe("scoping a selection to the thread it belongs to", () => {
  const projectId = "94000000-0000-4000-8000-000000000009";

  function skillCatalog(mode: string) {
    const { snapshot, effective } = snapshots({ kind: "effective" });
    return {
      snapshot: {
        ...snapshot,
        skills: [
          {
            skill: {
              qualifiedId: `catalog:review-tools:${digest}:code-review`,
              id: "code-review",
              source: { kind: "catalog", catalogId: "octant", entryId: "review-tools" },
            },
            displayName: "Code review",
            effectiveState: { kind: "effective" },
            scope: { mode, projectId, threadRef: threadId },
          },
        ],
      } as unknown as ExtensionSnapshot,
      effective,
    };
  }

  it("reads the mode from the thread rather than assuming Chat", () => {
    const { snapshot, effective } = skillCatalog("code");

    const chatScoped = buildCatalogs(snapshot, effective, {
      mode: "chat",
      threadId,
      projectId,
      threadVersion: 1,
      providerInstanceId: providerInstanceId as never,
      modelId: "model-a" as never,
    });
    const codeScoped = buildCatalogs(snapshot, effective, {
      mode: "code",
      threadId,
      projectId,
      threadVersion: 1,
      providerInstanceId: providerInstanceId as never,
      modelId: "model-a" as never,
    });

    expect(chatScoped.addressing.skills).toHaveLength(0);
    expect(codeScoped.addressing.skills.map((skill) => String(skill.skillId))).toEqual([
      `catalog:review-tools:${digest}:code-review`,
    ]);
  });

  it("names the thread's own mode in the scope a capability is offered against", () => {
    const { snapshot, effective } = skillCatalog("work");

    const catalogs = buildCatalogs(snapshot, effective, {
      mode: "work",
      threadId,
      projectId: null,
      threadVersion: 1,
      providerInstanceId: providerInstanceId as never,
      modelId: "model-a" as never,
    });

    expect(catalogs.request.activeScope.mode.referenceId).toBe("mode:work");
  });
});

describe("standalone skill material", () => {
  it("loads the exact reviewed filesystem skill into Chat context", async () => {
    const state = snapshots({ kind: "effective" });
    const qualifiedId = `agents-skills-directory:project:review:${digest}`;
    const snapshot = decodeExtensionSnapshot({
      ...state.snapshot,
      packages: [],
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
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: () => ({ ...state.effective, packages: [] }),
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      materialLoader: createStoredExtensionMaterialLoader({
        readVerifiedComponentText: async () => {
          throw new Error("No installed package");
        },
      }),
      toolExecution: UNAVAILABLE_EXTENSION_TOOL_EXECUTION,
    });
    const result = await resolver({
      phase: "send",
      thread: thread(),
      selections: [
        Schema.decodeUnknownSync(ExtensionSelection)({
          kind: "skill",
          skillId: qualifiedId,
          packageDigest: digest,
          catalogEpoch,
          origin: { kind: "draft", reference: "review" },
        }),
      ],
    });
    expect(result.entries.map((entry) => entry.providerContext)).toEqual([
      { kind: "skill-instructions", text: "Use the synthetic checklist." },
    ]);
  });

  it("includes skill directory and companion folders in folder and checkout turns, never in folderless turns", async () => {
    const qualifiedId = "agents:user-global:deploy-guide@sha256:0000" as never;
    const digest = `sha256:${"b".repeat(64)}` as never;
    const skillRecord = {
      skill: {
        qualifiedId,
        name: "deploy-guide",
        sourceKind: "agents-skills-directory",
        digest,
        available: true,
      },
      source: { kind: "agents-skills-directory", sourceRef: "user-global" },
      displayName: "deploy-guide",
      provenance: { reviewed: true },
      contentBytes: 24,
      reviewed: true,
      desiredEnabled: true,
      effectiveState: { kind: "effective" as const },
      instructions: "Follow the release runbook.",
    };
    const loader = createStoredExtensionMaterialLoader(
      { readVerifiedComponentText: vi.fn() },
      {
        skillDirectoryContext: (id) =>
          id === String(qualifiedId)
            ? {
                directory: "/home/ada/.agents/skills/deploy-guide",
                companionDirectories: ["references", "scripts"],
              }
            : undefined,
      },
    );
    const snapshot = {
      sequence: 1 as never,
      snapshotAt: "2026-07-28T12:00:00.000Z" as never,
      packages: [],
      skills: [skillRecord],
      collisions: [],
    } as never;
    const entry = {
      source: { kind: "agents-skills-directory" as const, referenceId: String(qualifiedId) },
    } as never;

    const workLoaded = await loader.load({
      entry,
      snapshot,
      effectiveSnapshot: {
        scope: {
          hostId: "local",
          mode: "work",
          projectId: null,
          threadId: null,
          providerFamily: "codex",
        },
        packages: [],
      } as never,
    });
    expect(workLoaded.context).toEqual({
      kind: "skill-instructions",
      text: "Follow the release runbook.\n\n---\nSkill directory: /home/ada/.agents/skills/deploy-guide\nCompanion directories: references/, scripts/",
    });

    const codeLoaded = await loader.load({
      entry,
      snapshot,
      effectiveSnapshot: {
        scope: {
          hostId: "local",
          mode: "code",
          projectId: null,
          threadId: null,
          providerFamily: "codex",
        },
        packages: [],
      } as never,
    });
    expect(codeLoaded.context?.text).toContain(
      "Skill directory: /home/ada/.agents/skills/deploy-guide",
    );

    const chatLoaded = await loader.load({
      entry,
      snapshot,
      effectiveSnapshot: {
        scope: {
          hostId: "local",
          mode: "chat",
          projectId: null,
          threadId: null,
          providerFamily: "codex",
        },
        packages: [],
      } as never,
    });
    expect(chatLoaded.context).toEqual({
      kind: "skill-instructions",
      text: "Follow the release runbook.",
    });
    expect(chatLoaded.context?.text).not.toContain("/home/ada");
  });

  it("populates attachedServers snapshot for Chat turns when inspectScope is wired", async () => {
    const base = snapshots({ kind: "effective" });
    const mcpSnapshot = {
      ...base.snapshot,
      packages: base.snapshot.packages.map((pkg) => ({
        ...pkg,
        components: pkg.components.map((entry) => ({
          ...entry,
          component: {
            ...entry.component,
            kind: "mcp-server" as const,
            declaredCapabilities: ["mcp" as const],
            entryPoint: "mcp.json",
          },
        })),
      })),
    } as typeof base.snapshot;
    const mcpEffective = {
      ...base.effective,
      packages: base.effective.packages.map((pkg) => ({
        ...pkg,
        components: pkg.components.map((entry) => ({
          ...entry,
          component: {
            ...entry.component,
            kind: "mcp-server" as const,
            declaredCapabilities: ["mcp" as const],
            entryPoint: "mcp.json",
          },
        })),
      })),
    } as typeof base.effective;
    const pkg = mcpSnapshot.packages[0]!;
    const comp = pkg.components[0]!;
    const resolver = createFolderlessExtensionResolver({
      snapshot: () => mcpSnapshot,
      resolveEffectiveState: () => mcpEffective,
      reconcileEffectiveState: async (effective) => effective,
      providerFamily: () => "openai-compatible" as never,
      materialLoader: {
        load: async () => ({
          tools: [{ name: "selected_tool", inputSchema: { type: "object" } }],
        }),
      },
      toolExecution: {
        availability: () => "available",
        execute: async () => ({ result: { ok: true } }),
      },
      inspectScope: (_scope, targets) =>
        targets.map((target) => ({
          extensionId: target.extensionId,
          packageId: target.packageId,
          componentId: target.componentId,
          runtimeState: "live-connected" as const,
          toolsSource: "live" as const,
          toolNames: ["selected_tool"],
        })),
    });

    const result = await resolver({
      phase: "send",
      thread: thread(),
      selections: [selection()],
    });
    expect(result.attachedServers).toEqual([
      {
        extensionId: String(pkg.extensionId),
        packageId: String(pkg.packageId),
        componentId: String(comp.component.id),
        packageName: pkg.displayName ?? pkg.slug ?? String(pkg.packageId),
        serverName: comp.component.displayName,
        source: "explicit",
        runtimeAtStart: "live-connected",
        toolNames: ["selected_tool"],
      },
    ]);
  });
});
