import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import type { ConnectorAppCapture } from "../persistence/threadConnectorAppStore";
import type {
  ThreadWithoutFolder,
  ProviderContextBlock,
  ProviderToolDefinition,
  ShieldWatcherLabel,
  WindowId,
  ProviderInstanceId,
  ProviderModelId,
} from "@octant/contracts";
import type {
  ExtensionEffectiveSnapshot,
  ExtensionEffectiveStateQuery,
  ExtensionSnapshot,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionComponent,
  ExtensionEffectiveState,
  ExtensionSelection,
  ExtensionProviderFamily,
  SourceQualifiedSkillId,
} from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import {
  filterSkillCatalogForScope,
  sourceQualifiedSkillId,
  type ExtensionAddressingCatalog,
} from "@octant/plugin-host";
import type { FolderlessExtensionSelectionContextResolver } from "../folderless/folderlessThreadService";
import { FolderlessThreadServiceError } from "../folderless/folderlessThreadService";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import {
  deriveCatalogEpoch,
  type CapabilityActiveScope,
  type CapabilityCatalog,
  type CapabilityCatalogEntry,
  type CapabilityComponentKind,
  type CapabilitySelectionRequest,
} from "../context/capabilityCatalog";
import { ROUTINE_HOST_SCOPE_ID } from "../routineHostScope";
import type { ExtensionPackageStore } from "./extensionPackageStore";
import { composeSelectedExtensionCapabilities } from "./extensionAddressingService";
import type { SkillDirectoryContext } from "./skillDiscoveryService";
import type { LiveTurnMcpServerAttachment } from "../liveTurn/liveTurnRegistry";
import type { ExtensionInstallInfo } from "../persistence/extensionProjection";
import type { McpScopeComponentInspection } from "./agentPluginMcpSessionManager";
import { planThreadMcpOffers } from "./threadMcpOfferPlanner";

export interface ExtensionMaterialLoaderPort {
  load(input: {
    readonly entry: CapabilityCatalogEntry;
    readonly effectiveSnapshot: ExtensionEffectiveSnapshot;
    readonly snapshot?: ExtensionSnapshot;
  }): Promise<{
    readonly context?: ProviderContextBlock;
    readonly tools: ReadonlyArray<ProviderToolDefinition>;
  }>;
}

/**
 * The thread an extension tool call answers to. Text, folder and checkout threads
 * all carry these, and a call is refused when they do not match the scope its
 * MCP session was connected for.
 */
export interface ExtensionToolThread {
  readonly id: string;
  readonly projectId?: string | undefined;
  readonly toolConstraints?: ReadonlyArray<string>;
  /**
   * The turn runs under Plan, the read-only posture. A remembered tool
   * approval never covers a call from such a turn; a person is asked.
   */
  readonly planTurn?: boolean;
  /**
   * The thread runs at Full access, where a tool call asks nobody. Chat has
   * no such level, so a text thread never carries this.
   */
  readonly fullAccessTurn?: boolean;
}

export interface ExtensionToolExecutionPort {
  /** Keep stable aliases bound to the exact session that provided this turn's listing. */
  captureSession?(name: string): (() => boolean) | undefined;
  /** Local reference pages bound to the selected folder or checkout turn's tool set. */
  references?(input: {
    readonly mode: FolderBoundRoute;
    readonly thread: ExtensionToolThread;
    readonly windowId: WindowId;
    readonly definitions: ReadonlyArray<ProviderToolDefinition>;
    readonly stillEffective: () => boolean;
  }): AppManagedToolSet | undefined;
  availability(input: {
    readonly thread: ExtensionToolThread;
    readonly definitions: ReadonlyArray<ProviderToolDefinition>;
  }): "available" | "unavailable" | "waiting";
  execute(input: {
    /** The scope the turn runs under: a window, a paired device, or the host's own. */
    readonly windowId: WindowId;
    readonly thread: ExtensionToolThread;
    readonly name: string;
    readonly inputJson: string;
    readonly signal?: AbortSignal;
    readonly selectionCurrent?: () => boolean;
  }): Promise<{
    readonly result: unknown;
    readonly isError?: boolean;
    /** What Octant Shield's Watcher found in the result; the tool row carries the mark. */
    readonly outsideContent?: { readonly labels: ReadonlyArray<ShieldWatcherLabel> };
    /** The app the call's tool named, read and marked; the turn keeps it with its step. */
    readonly connectorApp?: ConnectorAppCapture;
  }>;
}

export const UNAVAILABLE_EXTENSION_TOOL_EXECUTION: ExtensionToolExecutionPort = {
  availability: () => "unavailable",
  execute: async () => ({ result: { error: "extension-tool-unavailable" }, isError: true }),
};

export function createStoredExtensionMaterialLoader(
  store: Pick<ExtensionPackageStore, "readVerifiedComponentText">,
  options: {
    readonly mcpToolsForComponent?: (input: {
      readonly packageId: string;
      readonly componentId: string;
      readonly scope: ExtensionEffectiveSnapshot["scope"];
    }) => ReadonlyArray<ProviderToolDefinition>;
    /**
     * Host-internal skill package directory lookup. Appended to skill
     * instructions in folder and checkout turns so agents can read sibling
     * `references/`, `scripts/`, and `assets/` files; never included in Chat.
     */
    readonly skillDirectoryContext?: (skillId: string) => SkillDirectoryContext | undefined;
  } = {},
): ExtensionMaterialLoaderPort {
  return {
    async load({ entry, effectiveSnapshot, snapshot }) {
      const source = entry.source;
      if (source.kind === "agents-skills-directory" || source.kind === "skill-package") {
        const skillId = source.referenceId;
        const record = snapshot?.skills?.find(
          (candidate) => String(candidate.skill.qualifiedId) === skillId,
        );
        if (record?.instructions === undefined || record.effectiveState.kind !== "effective") {
          throw new Error("Standalone skill instructions are unavailable.");
        }
        const dirContext =
          effectiveSnapshot.scope.mode === THREAD_ROUTE.folder ||
          effectiveSnapshot.scope.mode === THREAD_ROUTE.checkout
            ? options.skillDirectoryContext?.(skillId)
            : undefined;
        const text =
          dirContext === undefined
            ? record.instructions
            : formatSkillInstructionsWithDirectory(record.instructions, dirContext);
        return { context: { kind: "skill-instructions", text }, tools: [] };
      }
      if (source.kind !== "plugin-package") {
        throw new Error("Extension material source is unavailable.");
      }
      const packageState = effectiveSnapshot.packages.find(
        (candidate) => String(candidate.packageId) === source.packageId,
      );
      if (packageState === undefined) throw new Error("Extension package is unavailable.");
      const componentState = packageState.components.find(
        (candidate) => candidate.component.id === source.componentId,
      );
      if (componentState === undefined) {
        throw new Error("Extension component material is unavailable.");
      }
      if (componentState.component.kind === "mcp-server") {
        const tools =
          options.mcpToolsForComponent?.({
            packageId: source.packageId,
            componentId: source.componentId,
            scope: effectiveSnapshot.scope,
          }) ?? [];
        if (tools.length === 0) {
          throw new Error("Selected MCP component exposes no provider-compatible tools.");
        }
        return { tools };
      }
      if (componentState.component.kind !== "skill-instructions") {
        throw new Error("Extension component material is unavailable.");
      }
      const text = await store.readVerifiedComponentText(
        {
          extensionId: packageState.extensionId,
          packageId: packageState.packageId,
          version: packageState.version,
          digest: packageState.digest,
        },
        source.componentId,
      );
      return { context: { kind: "skill-instructions", text }, tools: [] };
    },
  };
}

function formatSkillInstructionsWithDirectory(
  instructions: string,
  context: SkillDirectoryContext,
): string {
  const lines = [`Skill directory: ${context.directory}`];
  if (context.companionDirectories.length > 0) {
    lines.push(
      `Companion directories: ${context.companionDirectories.map((name) => `${name}/`).join(", ")}`,
    );
  }
  return `${instructions.trimEnd()}\n\n---\n${lines.join("\n")}`;
}

/**
 * The facts a selection resolves against, whatever mode the thread is in.
 *
 * Skills declare the modes they apply to, and the host filters the catalog by
 * that declaration. Reading the mode from the thread rather than from a literal
 * is what keeps that filter honest: a resolver that always says "chat" would
 * hand a folder or checkout thread the Chat catalog and call it scoped.
 */
export interface ExtensionSelectionSubject {
  readonly mode: ThreadRoute;
  readonly threadId: string | null;
  readonly projectId: string | null;
  readonly threadVersion: number;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
}

export function folderlessSelectionSubject(thread: ThreadWithoutFolder): ExtensionSelectionSubject {
  return {
    mode: THREAD_ROUTE.text,
    threadId: String(thread.id),
    projectId: thread.projectId === undefined ? null : String(thread.projectId),
    threadVersion: Number(thread.version),
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
  };
}

export function createFolderlessExtensionResolver(options: {
  readonly snapshot: () => ExtensionSnapshot;
  readonly resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  /** Connects the MCP sessions of the servers the turn places, and reports which stayed effective. */
  readonly reconcileEffectiveState?: (
    snapshot: ExtensionEffectiveSnapshot,
    placed: ReadonlyArray<PlacedMcpServer>,
  ) => Promise<ExtensionEffectiveSnapshot | void>;
  readonly providerFamily: (thread: ThreadWithoutFolder) => ExtensionProviderFamily;
  readonly materialLoader: ExtensionMaterialLoaderPort;
  readonly toolExecution: ExtensionToolExecutionPort;
  /**
   * Whether the person set this connection's Agent access to Off. A connector
   * the thread was created with because it was marked for every new thread is
   * then not offered. Absent, nothing counts as Off here.
   */
  readonly connectorOff?: (target: {
    readonly extensionId: string;
    readonly componentId: string;
  }) => Promise<boolean>;
  /** Reinstall generation metadata, so reinstalling an extension does not revive old Chat offers. */
  readonly extensionInstallInfo?: (extensionId: string) => ExtensionInstallInfo | undefined;
  /** Thread creation journal sequence, for clock-independent reinstall checks. */
  readonly threadCreatedSequence?: (threadId: string) => number | undefined;
  /** Optional read-only scope inspection for freezing active-turn attachment snapshots. */
  readonly inspectScope?: (
    scope: ExtensionEffectiveSnapshot["scope"],
    targets: ReadonlyArray<{
      readonly extensionId: string;
      readonly packageId: string;
      readonly componentId: string;
      readonly version: string;
      readonly digest: string;
    }>,
  ) => ReadonlyArray<McpScopeComponentInspection>;
}): FolderlessExtensionSelectionContextResolver {
  return async ({ phase, thread, selections, windowId, skipOffered }) => {
    const snapshot = options.snapshot();
    const subject = folderlessSelectionSubject(thread);
    const scope: ExtensionEffectiveStateQuery["scope"] = {
      hostId: LOCAL_HOST_ID,
      mode: subject.mode,
      projectId: thread.projectId ?? null,
      threadId: thread.id,
      providerFamily: options.providerFamily(thread),
    };
    let effectiveSnapshot = options.resolveEffectiveState(snapshot, { scope });
    const offeredIds = (thread.offeredExtensionIds ?? []).map(String);
    const installInfoByExtension = new Map<string, ExtensionInstallInfo>();
    if (options.extensionInstallInfo !== undefined) {
      for (const extId of offeredIds) {
        const info = options.extensionInstallInfo(extId);
        if (info !== undefined) installInfoByExtension.set(extId, info);
      }
    }
    const threadCreatedSequence = options.threadCreatedSequence?.(String(thread.id));
    const initialCatalogs = buildCatalogs(snapshot, effectiveSnapshot, subject);
    const prePlan = planThreadMcpOffers({
      mode: THREAD_ROUTE.text,
      threadId: String(thread.id),
      projectId: thread.projectId === undefined ? null : String(thread.projectId),
      threadCreatedAt: thread.createdAt,
      ...(threadCreatedSequence === undefined ? {} : { threadCreatedSequence }),
      addressing: initialCatalogs.addressing,
      snapshot,
      effectiveSnapshot,
      explicitSelections: selections,
      offeredExtensionIds: offeredIds,
      ...(skipOffered === true ? { skipOffered: true } : {}),
      carriesTools: true,
      installInfoByExtension,
    });
    const agentAccessOffByComponent = new Map<string, boolean>();
    if (options.connectorOff !== undefined) {
      for (const selection of prePlan.standingSelections) {
        if (selection.kind !== "plugin" || selection.componentId === undefined) continue;
        const key = `${String(selection.extensionId)}/${String(selection.componentId)}`;
        if (agentAccessOffByComponent.has(key)) continue;
        const turnedOff = await options
          .connectorOff({
            extensionId: String(selection.extensionId),
            componentId: String(selection.componentId),
          })
          .catch(() => true);
        agentAccessOffByComponent.set(key, turnedOff);
      }
    }
    const beforeReconcile = planThreadMcpOffers({
      mode: THREAD_ROUTE.text,
      threadId: String(thread.id),
      projectId: thread.projectId === undefined ? null : String(thread.projectId),
      threadCreatedAt: thread.createdAt,
      ...(threadCreatedSequence === undefined ? {} : { threadCreatedSequence }),
      addressing: initialCatalogs.addressing,
      snapshot,
      effectiveSnapshot,
      explicitSelections: selections,
      offeredExtensionIds: offeredIds,
      ...(skipOffered === true ? { skipOffered: true } : {}),
      carriesTools: true,
      agentAccessOffByComponent,
      installInfoByExtension,
    });
    // Only the MCP servers this turn places are started, so one mark does not
    // start every enabled connector in each new thread.
    const reconciled = await options.reconcileEffectiveState?.(
      effectiveSnapshot,
      placedMcpServers(effectiveSnapshot, [...selections, ...beforeReconcile.standingSelections]),
    );
    if (reconciled !== undefined) effectiveSnapshot = reconciled;
    const catalogs = buildCatalogs(snapshot, effectiveSnapshot, subject);
    // Read again after reconciling, so a mark whose server failed to start is
    // skipped rather than refusing the turn.
    const afterReconcile = planThreadMcpOffers({
      mode: THREAD_ROUTE.text,
      threadId: String(thread.id),
      projectId: thread.projectId === undefined ? null : String(thread.projectId),
      threadCreatedAt: thread.createdAt,
      ...(threadCreatedSequence === undefined ? {} : { threadCreatedSequence }),
      addressing: catalogs.addressing,
      snapshot,
      effectiveSnapshot,
      explicitSelections: selections,
      offeredExtensionIds: offeredIds,
      ...(skipOffered === true ? { skipOffered: true } : {}),
      carriesTools: true,
      agentAccessOffByComponent,
      installInfoByExtension,
    });
    const composed = await composeSelectedExtensionCapabilities({
      phase,
      selections: [...selections, ...afterReconcile.standingSelections],
      addressingCatalog: catalogs.addressing,
      authoritativeCatalogEpoch: effectiveSnapshot.catalogEpoch,
      capabilityCatalog: catalogs.capabilities,
      capabilityRequest: catalogs.request,
      loadMaterial: (entry) => options.materialLoader.load({ entry, effectiveSnapshot, snapshot }),
    });
    if (composed.status === "blocked") {
      throw new FolderlessThreadServiceError({
        category: "unavailable",
        message: `Selected extension is unavailable (${composed.reasons.join(", ")}).`,
      });
    }
    const toolSet = extensionToolSet(options.toolExecution, thread, composed.tools, windowId);
    const attachedServers = buildAttachedServerSnapshot({
      items: afterReconcile.items,
      effectiveSnapshot,
      ...(options.inspectScope === undefined ? {} : { inspectScope: options.inspectScope }),
    });
    return {
      selections,
      entries: composed.contextBindings,
      ...(toolSet === undefined ? {} : { toolSet }),
      ...(attachedServers === undefined ? {} : { attachedServers }),
    };
  };
}

/**
 * Freezes the MCP servers and tools attached when a turn starts, using
 * passive scope-local inspection. Shared by Chat, Work, and Code resolvers.
 */
export function buildAttachedServerSnapshot(input: {
  readonly items: ReturnType<typeof planThreadMcpOffers>["items"];
  readonly effectiveSnapshot: ExtensionEffectiveSnapshot;
  readonly inspectScope?: (
    scope: ExtensionEffectiveSnapshot["scope"],
    targets: ReadonlyArray<{
      readonly extensionId: string;
      readonly packageId: string;
      readonly componentId: string;
      readonly version: string;
      readonly digest: string;
    }>,
  ) => ReadonlyArray<McpScopeComponentInspection>;
}): ReadonlyArray<LiveTurnMcpServerAttachment> | undefined {
  if (input.inspectScope === undefined) return undefined;
  const placedItems = input.items.filter(
    (item) =>
      item.eligible &&
      (item.source === "explicit" || item.source === "project-pin" || item.source === "inherited"),
  );
  if (placedItems.length === 0) return undefined;
  const targets = placedItems.flatMap((item) => {
    const pkg = input.effectiveSnapshot.packages.find(
      (candidate) => String(candidate.packageId) === item.packageId,
    );
    if (pkg === undefined) return [];
    return [
      {
        extensionId: item.extensionId,
        packageId: item.packageId,
        componentId: item.componentId,
        version: pkg.version,
        digest: pkg.digest,
      },
    ];
  });
  if (targets.length === 0) return undefined;
  const inspected = new Map(
    input
      .inspectScope(input.effectiveSnapshot.scope, targets)
      .map((entry) => [`${entry.extensionId}/${entry.componentId}`, entry]),
  );
  const attached: LiveTurnMcpServerAttachment[] = [];
  for (const item of placedItems) {
    const status = inspected.get(`${item.extensionId}/${item.componentId}`);
    if (
      status === undefined ||
      (status.runtimeState !== "live-connected" && status.runtimeState !== "cached-deferred")
    ) {
      continue;
    }
    attached.push({
      extensionId: item.extensionId,
      packageId: item.packageId,
      componentId: item.componentId,
      packageName: item.packageName,
      serverName: item.serverName,
      source:
        item.source === "explicit" || item.source === "project-pin" ? item.source : "inherited",
      runtimeAtStart: status.runtimeState,
      toolNames: status.toolNames,
    });
  }
  return attached.length === 0 ? undefined : attached;
}

function extensionToolSet(
  execution: ExtensionToolExecutionPort,
  thread: ThreadWithoutFolder,
  definitions: ReadonlyArray<ProviderToolDefinition>,
  windowId?: WindowId,
): AppManagedToolSet | undefined {
  if (definitions.length === 0) return undefined;
  const availability = execution.availability({ thread, definitions });
  if (availability !== "available") {
    throw new FolderlessThreadServiceError({
      category: availability,
      message: "Selected extension tools are not available for execution.",
    });
  }
  const selectedNames = new Set(definitions.map((definition) => definition.name));
  // A folderless turn with no window is one the host sent itself (a usage-limit
  // retry replaying the turn's selections). Its calls run under the host's own
  // scope, as Work and Code host turns do, so a prompt waits in Needs you for
  // the windows and the person's devices that may drive the thread; with no
  // scope at all it reached nobody and was refused.
  const scope = windowId ?? ROUTINE_HOST_SCOPE_ID;
  return {
    definitions,
    execute: (input) =>
      selectedNames.has(input.name)
        ? execution.execute({ thread, ...input, windowId: scope })
        : Promise.resolve({
            result: { error: "extension-tool-not-selected" },
            isError: true,
          }),
  };
}

export function buildCatalogs(
  snapshot: ExtensionSnapshot,
  effectiveSnapshot: ExtensionEffectiveSnapshot,
  subject: ExtensionSelectionSubject,
): {
  readonly addressing: ExtensionAddressingCatalog;
  readonly capabilities: CapabilityCatalog;
  readonly request: CapabilitySelectionRequest;
} {
  const activeScope: CapabilityActiveScope = {
    mode: { referenceId: `mode:${subject.mode}`, revision: 1 },
    project: {
      referenceId: subject.projectId === null ? "project:none" : `project:${subject.projectId}`,
      revision: subject.threadVersion,
    },
    host: { referenceId: `host:${LOCAL_HOST_ID}`, revision: 1 },
    model: { referenceId: `model:${subject.modelId}`, revision: 1 },
  };
  const entries: CapabilityCatalogEntry[] = [];
  const plugins = effectiveSnapshot.packages.flatMap((packageState) => {
    if (packageState.slug === undefined) return [];
    const [onlyComponent] = packageState.components;
    return [
      {
        extensionId: packageState.extensionId,
        packageId: packageState.packageId,
        slug: packageState.slug,
        packageVersion: packageState.version,
        packageDigest: packageState.digest,
        ...(packageState.components.length === 1 && onlyComponent !== undefined
          ? { primaryComponentId: onlyComponent.component.id }
          : {}),
        components: packageState.components.map((componentState) => {
          const componentKind = capabilityKind(componentState.component);
          const capabilityIds =
            componentKind === undefined
              ? []
              : [
                  addCapability(entries, {
                    id: contextEntryId(
                      `plugin:${packageState.packageId}:${componentState.component.id}`,
                    ),
                    referenceId: `extension:${packageState.extensionId}:${packageState.packageId}`,
                    packageId: String(packageState.packageId),
                    component: componentState.component,
                    componentKind,
                    sourceKind: "plugin-package",
                    label: componentState.component.displayName,
                    providerInstanceId: subject.providerInstanceId,
                    activeScope,
                  }),
                ];
          return {
            componentId: componentState.component.id,
            label: componentState.component.displayName,
            effectiveState: componentState.effectiveState,
            capabilityIds,
          };
        }),
      },
    ];
  });
  const installedSkills = new Map<
    SourceQualifiedSkillId,
    {
      readonly packageState: ExtensionEffectiveSnapshot["packages"][number];
      readonly component: ExtensionEffectiveSnapshot["packages"][number]["components"][number];
    }
  >();
  for (const packageState of effectiveSnapshot.packages) {
    for (const component of packageState.components) {
      if (component.component.kind !== "skill-instructions") continue;
      installedSkills.set(
        sourceQualifiedSkillId(packageState.source, component.component.id, packageState.digest),
        { packageState, component },
      );
    }
  }
  // A new-task draft has no thread yet, so it sees its Project's skills and
  // the shared ones, never a thread's own.
  const scopedSkills = filterSkillCatalogForScope(
    { skills: snapshot.skills ?? [], collisions: snapshot.collisions },
    { mode: subject.mode, projectId: subject.projectId, threadRef: subject.threadId },
  ).skills;
  const skills = scopedSkills.map((skill) => {
    const installed = installedSkills.get(skill.skill.qualifiedId);
    const effectiveState: ExtensionEffectiveState =
      installed?.component.effectiveState ?? skill.effectiveState;
    let capabilityIds: string[] = [];
    if (installed !== undefined) {
      capabilityIds = [
        addCapability(entries, {
          id: contextEntryId(`skill:${skill.skill.qualifiedId}`),
          referenceId: String(skill.skill.qualifiedId),
          packageId: String(installed.packageState.packageId),
          component: installed.component.component,
          componentKind: "plugin-instruction",
          sourceKind: "plugin-package",
          label: skill.displayName,
          providerInstanceId: subject.providerInstanceId,
          activeScope,
        }),
      ];
    } else if (skill.effectiveState.kind === "effective") {
      capabilityIds = [
        addCapability(entries, {
          id: contextEntryId(`skill:${skill.skill.qualifiedId}`),
          referenceId: String(skill.skill.qualifiedId),
          packageId: String(skill.skill.qualifiedId),
          component: {
            id: skill.skill.name as never,
            kind: "skill-instructions",
            displayName: skill.displayName,
            declaredCapabilities: [],
          },
          componentKind: "skill-instruction",
          sourceKind:
            skill.skill.sourceKind === "agents-skills-directory"
              ? "agents-skills-directory"
              : "skill-package",
          label: skill.displayName,
          providerInstanceId: subject.providerInstanceId,
          activeScope,
        }),
      ];
    }
    return {
      skillId: skill.skill.qualifiedId,
      name: skill.skill.name,
      label: skill.displayName,
      ...(skill.version === undefined ? {} : { packageVersion: skill.version }),
      packageDigest: skill.skill.digest,
      effectiveState,
      capabilityIds,
    };
  });
  const capabilities: CapabilityCatalog = {
    entries,
    epoch: deriveCatalogEpoch({
      entries,
      activeFacts: { providerInstanceId: subject.providerInstanceId, activeScope },
      invalidationFacts: [],
    }),
  };
  return {
    addressing: { epoch: effectiveSnapshot.catalogEpoch, plugins, skills },
    capabilities,
    request: {
      providerInstanceId: subject.providerInstanceId,
      activeScope,
      nativeToolSearch: "unsupported",
      taskKeywords: [],
      explicitSelections: [],
    },
  };
}

function capabilityKind(component: ExtensionComponent): CapabilityComponentKind | undefined {
  switch (component.kind) {
    case "skill-instructions":
      return "plugin-instruction";
    case "mcp-server":
      return "mcp-tool";
    case "mcp-tool":
    case "mcp-prompt":
    case "mcp-resource":
      return component.kind;
    default:
      return undefined;
  }
}

function addCapability(
  entries: CapabilityCatalogEntry[],
  input: {
    readonly id: string;
    readonly referenceId: string;
    readonly packageId: string;
    readonly component: ExtensionComponent;
    readonly componentKind: CapabilityComponentKind;
    readonly sourceKind: "plugin-package" | "skill-package" | "agents-skills-directory";
    readonly label: string;
    readonly providerInstanceId: ProviderInstanceId;
    readonly activeScope: CapabilityActiveScope;
  },
): string {
  entries.push({
    id: input.id,
    source: {
      kind: input.sourceKind,
      referenceId: input.referenceId,
      packageId: input.packageId,
      componentId: input.component.id,
    },
    componentKind: input.componentKind,
    label: input.label,
    schemaCost: { kind: "known", tokens: 16, accuracy: "exact-tokenizer" },
    availability: "available",
    trust: "trusted",
    enablement: "enabled",
    policy: "allowed",
    providerEligibility: {
      providerInstanceId: input.providerInstanceId,
      status: "eligible",
      reason: "selected-provider",
    },
    scopeEligibility: {
      mode: { ...input.activeScope.mode, status: "eligible" },
      project: { ...input.activeScope.project, status: "eligible" },
      host: { ...input.activeScope.host, status: "eligible" },
      model: { ...input.activeScope.model, status: "eligible" },
    },
    posture: "optional",
    selectionMode: "explicit",
    taskKeywords: [],
    epoch: 1,
    invalidationFacts: [],
  });
  return input.id;
}

function contextEntryId(value: string): string {
  const hex = createHash("sha256").update(value).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(
    17,
    20,
  )}-${hex.slice(20, 32)}`;
}

/** An MCP server a turn places, which only then may start a session. */
export interface PlacedMcpServer {
  readonly packageId: string;
  readonly componentId: string;
}

/**
 * The MCP servers a turn's selections reach: a selected server, the server a
 * selected tool, prompt or resource belongs to, or every server of a plugin
 * selected whole. A skill reaches none.
 */
export function placedMcpServers(
  effective: ExtensionEffectiveSnapshot,
  selections: ReadonlyArray<ExtensionSelection>,
): ReadonlyArray<PlacedMcpServer> {
  const placed = new Map<string, PlacedMcpServer>();
  for (const selection of selections) {
    if (selection.kind !== "plugin") continue;
    const pkg = effective.packages.find(
      (candidate) => String(candidate.packageId) === String(selection.packageId),
    );
    if (pkg === undefined) continue;
    const selected =
      selection.componentId === undefined
        ? undefined
        : pkg.components.find(
            (candidate) => String(candidate.component.id) === String(selection.componentId),
          )?.component;
    const serverId = selected?.kind === "mcp-server" ? selected.id : selected?.parentComponentId;
    for (const candidate of pkg.components) {
      if (candidate.component.kind !== "mcp-server") continue;
      if (
        selection.componentId !== undefined &&
        (serverId === undefined || String(serverId) !== String(candidate.component.id))
      )
        continue;
      const entry = {
        packageId: String(pkg.packageId),
        componentId: String(candidate.component.id),
      };
      placed.set(`${entry.packageId}\u0000${entry.componentId}`, entry);
    }
  }
  return [...placed.values()];
}

/**
 * The selections a standing choice adds to a turn, beside the ones it names
 * itself: a Project's pins (`pin:<projectId>`) or the connectors a thread was
 * created with because they were marked for every new thread
 * (`offer:<threadId>`).
 */
export function pinnedSelections(
  pinnedExtensionIds: ReadonlyArray<string>,
  explicit: ReadonlyArray<ExtensionSelection>,
  catalog: ExtensionAddressingCatalog,
  originReference: string,
): ReadonlyArray<ExtensionSelection> {
  const named = new Set(
    explicit.flatMap((selection) =>
      selection.kind === "plugin" ? [String(selection.extensionId)] : [],
    ),
  );
  // A pin means the whole plugin, so it becomes one selection per component,
  // the way a person naming each would; a plugin the person named this turn
  // keeps exactly the components they chose.
  return pinnedExtensionIds.flatMap((extensionId) => {
    if (named.has(extensionId)) return [];
    const plugin = catalog.plugins.find((entry) => String(entry.extensionId) === extensionId);
    if (
      plugin === undefined ||
      plugin.components.length === 0 ||
      plugin.components.some((component) => component.effectiveState.kind !== "effective")
    ) {
      return [];
    }
    return plugin.components.map((component) => ({
      kind: "plugin" as const,
      extensionId: plugin.extensionId,
      packageId: plugin.packageId,
      componentId: component.componentId,
      packageVersion: plugin.packageVersion,
      packageDigest: plugin.packageDigest,
      catalogEpoch: catalog.epoch,
      origin: { kind: "turn" as const, reference: originReference },
    }));
  });
}
