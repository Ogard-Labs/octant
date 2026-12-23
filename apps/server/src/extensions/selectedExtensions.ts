import { resolveDraftExtensionReference, revalidateExtensionSelection } from "@octant/plugin-host";
import { MAX_PROVIDER_TOOLS } from "@octant/contracts";
import type {
  ExtensionSnapshot,
  ExtensionEffectiveSnapshot,
  ExtensionEffectiveStateQuery,
} from "@octant/contracts/extension-rpc";
import type { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import {
  buildCatalogs,
  pinnedSelections,
  placedMcpServers,
  type ExtensionSelectionSubject,
  type PlacedMcpServer,
  type ExtensionMaterialLoaderPort,
  type ExtensionToolExecutionPort,
  type ExtensionToolThread,
} from "./extensionChatResolver";
import { composeSelectedExtensionCapabilities } from "./extensionAddressingService";
import type {
  CodeThread,
  ProjectId,
  ProviderContextBlock,
  ProviderToolDefinition,
  WindowId,
  WorkThread,
} from "@octant/contracts";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import type { ExtensionAddressingCatalog } from "@octant/plugin-host";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";
import { combineAppManagedToolSets } from "../providers/appManagedToolSet";
import type {
  CodeToolContribution,
  CodeToolHostPort,
  CodeToolSet,
} from "@octant/plugin-api/code-tools";
import { contributedCodeToolName, createContributedCodeTool } from "@octant/plugin-host/code-tools";

/** Host-created adapter input; this is never supplied by installed package code. */
export type CodeToolHostFactory = (input: {
  readonly windowId: WindowId;
  readonly thread: CodeThread;
  readonly contribution: CodeToolContribution;
  readonly toolName: string;
  readonly current: () => boolean;
}) => CodeToolHostPort | undefined;

/**
 * Why a thread in a Project on a server refuses a skill, a command connector,
 * or another plugin part: each runs on this computer, and its program or files
 * are not on the server. A connector reached over an address is offered there.
 */
export const SERVER_CONNECTORS_UNAVAILABLE =
  "A thread in a Project on a server can use connectors reached over an address. Skills, plugins and connectors that run a program on this computer are not offered there. Send the message without them.";

/** How an MCP server's installed entry is reached, as its `mcp.json` names it. */
export type McpServerTransport = "stdio" | "streamable-http" | "unknown";

export type SelectedExtensionResolver = (input: {
  readonly mode: "work" | "code";
  /**
   * The connectors in its `offeredExtensionIds`, captured when it was created
   * because the person had marked them for every new thread, are placed the
   * way pins are.
   */
  readonly thread: WorkThread | CodeThread;
  readonly selections: ReadonlyArray<ExtensionSelection>;
  /**
   * The plugins pinned to the thread's Project. Each is offered as if named
   * this turn, once; a pin whose package is not in the Project's current
   * catalog, or not fully effective there, is skipped rather than refused.
   */
  readonly pinnedExtensionIds?: ReadonlyArray<string>;
  /**
   * The thread works in a Project on a server. Only MCP servers reached over
   * an address are offered: a named selection of anything else is refused,
   * and a pin of anything else is skipped.
   */
  readonly onServer?: true;
  /** The window a person answers this turn's tool approvals in. */
  readonly windowId: WindowId;
}) => Promise<
  | {
      readonly kind: "resolved";
      readonly context: ReadonlyArray<ProviderContextBlock>;
      /** The selected MCP servers' tools; absent when no selection offers any. */
      readonly tools?: AppManagedToolSet;
      /**
       * Whether every extension this result resolved is still installed,
       * trusted and enabled, read from the catalog now and synchronously. A
       * caller whose admission waits for something other than the resolver,
       * as a workflow's does, asks it where it admits. Absent when nothing
       * the result holds can be checked.
       */
      readonly stillEffective?: () => boolean;
    }
  | { readonly kind: "unavailable"; readonly message: string }
>;

/**
 * Selected skills and MCP servers for a Work or Code turn, through the same
 * catalog and activation checks as Chat. An MCP server's tools run in Octant's
 * supervised session for this thread's scope, and every call waits for a
 * person's approval in the turn's window unless a remembered approval of that
 * tool in the thread's Project covers it.
 */
export function createSelectedExtensionResolver(options: {
  readonly snapshot: () => Promise<ExtensionSnapshot>;
  readonly resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  readonly providerFamily: (thread: WorkThread | CodeThread) => ExtensionProviderFamily | undefined;
  /** Connects the MCP sessions of the servers the turn places, and reports which stayed effective. */
  readonly reconcileEffectiveState?: (
    snapshot: ExtensionEffectiveSnapshot,
    placed: ReadonlyArray<PlacedMcpServer>,
  ) => Promise<ExtensionEffectiveSnapshot | void>;
  readonly materialLoader: ExtensionMaterialLoaderPort;
  /** Absent on a host that runs no MCP sessions; a selected server is then refused. */
  readonly toolExecution?: ExtensionToolExecutionPort;
  /**
   * Whether the thread's provider and model carry Octant's tools at all. A
   * selected server's tools are refused rather than dropped from a turn that
   * could never call them.
   */
  readonly carriesAppManagedTools?: (thread: WorkThread | CodeThread) => boolean;
  readonly codeToolHost?: CodeToolHostFactory;
  readonly currentEffectiveState?: (
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  /** The catalog as it is now, without reconciling, for `stillEffective`'s standalone skills. */
  readonly currentSnapshot?: () => ExtensionSnapshot;
  /**
   * How an installed MCP server is reached, read from its verified package.
   * Absent, no server counts as reached over an address, so a server thread
   * is offered none.
   */
  readonly mcpServerTransport?: (server: {
    readonly extensionId: string;
    readonly packageId: string;
    readonly version: string;
    readonly digest: string;
    readonly componentId: string;
    readonly displayName: string;
  }) => Promise<McpServerTransport>;
  /**
   * Whether the person set this connection's Agent access to Off. A pin or a
   * mark for every new thread is then not offered at all, rather than offered
   * with every call refused. Absent, nothing counts as Off here.
   */
  readonly connectorOff?: (target: {
    readonly extensionId: string;
    readonly componentId: string;
  }) => Promise<boolean>;
}): SelectedExtensionResolver {
  // A server thread's turn reaches only MCP servers the host calls over an
  // address: the call runs from this computer with its sign-in and approvals,
  // and only the tool's answer goes to the runtime on the server. A command
  // server, a skill, or a Code tool would act on this computer's programs or
  // files on behalf of work that happens on the server.
  const reachedOverAddress = async (
    snapshot: ExtensionSnapshot,
    selection: ExtensionSelection,
  ): Promise<boolean> => {
    if (selection.kind !== "plugin") return false;
    const pkg = snapshot.packages.find(
      (candidate) => String(candidate.packageId) === String(selection.packageId),
    );
    const component = pkg?.components.find(
      (candidate) => String(candidate.component.id) === String(selection.componentId),
    )?.component;
    if (pkg === undefined || component === undefined) return false;
    // A tool, prompt or resource of a server is reached as its server is.
    const server =
      component.kind === "mcp-server"
        ? component
        : component.parentComponentId === undefined
          ? undefined
          : pkg.components.find(
              (candidate) =>
                String(candidate.component.id) === String(component.parentComponentId) &&
                candidate.component.kind === "mcp-server",
            )?.component;
    if (server === undefined || options.mcpServerTransport === undefined) return false;
    const transport = await options
      .mcpServerTransport({
        extensionId: String(pkg.extensionId),
        packageId: String(pkg.packageId),
        version: pkg.version,
        digest: pkg.digest,
        componentId: String(server.id),
        displayName: server.displayName,
      })
      .catch((): McpServerTransport => "unknown");
    return transport === "streamable-http";
  };
  return async ({ mode, thread, selections, pinnedExtensionIds, onServer, windowId }) => {
    const unavailable = (message: string) => ({ kind: "unavailable" as const, message });
    const codeSets: CodeToolSet[] = [];
    let delivered = false;
    try {
      const providerFamily = options.providerFamily(thread);
      if (providerFamily === undefined)
        return unavailable("Selected extension provider is unavailable.");
      const snapshot = await options.snapshot();
      // Refused before any session is reconciled, so a server thread's turn
      // never starts a program here for a selection it cannot use.
      if (onServer === true) {
        for (const selection of selections) {
          if (!(await reachedOverAddress(snapshot, selection)))
            return unavailable(SERVER_CONNECTORS_UNAVAILABLE);
        }
      }
      let effectiveSnapshot = options.resolveEffectiveState(snapshot, {
        scope: {
          hostId: LOCAL_HOST_ID,
          mode,
          projectId: thread.projectId,
          threadId: String(thread.id),
          providerFamily,
        },
      });
      const subject = {
        mode,
        threadId: String(thread.id),
        projectId: String(thread.projectId),
        threadVersion: Number(thread.version),
        providerInstanceId: thread.providerInstanceId,
        modelId: thread.modelId,
      };
      // A new-task draft is selected before its thread exists. Validate that
      // original Project/mode/provider catalog first, then the actual thread;
      // arbitrary stale epochs still refuse and no activation is carried over.
      // Reconciling keeps the catalog epoch, so this runs before it.
      const rebound = rebindDraftSelections(selections, effectiveSnapshot.catalogEpoch, () =>
        draftAddressing(options.resolveEffectiveState, snapshot, effectiveSnapshot, thread, mode),
      );
      const refused = rebound.find((result) => result.kind === "blocked");
      if (refused?.kind === "blocked")
        return unavailable(`Selected extension is unavailable (${refused.reason}).`);
      const named = rebound.flatMap((result) =>
        result.kind === "selected" ? [result.selection] : [],
      );
      // A pin is resolved here, against the same catalog the turn's own
      // selections are checked against, so it carries the package identity
      // and epoch a selection needs (observed: a pin built from the id alone
      // was refused as stale on every turn).
      const carriesTools = options.carriesAppManagedTools?.(thread) === true;
      const standingIn = (addressing: ExtensionAddressingCatalog) => {
        const pinned = pinnedSelections(
          pinnedExtensionIds ?? [],
          named,
          addressing,
          `pin:${String(thread.projectId)}`,
        );
        // A connector both pinned and marked is offered once, as its pin.
        const offered = pinnedSelections(
          (thread.offeredExtensionIds ?? []).map(String),
          [...named, ...pinned],
          addressing,
          `offer:${String(thread.id)}`,
        );
        // A mark is the person's choice for every thread, whatever its model.
        // A thread whose provider cannot carry Octant's tools starts without
        // the marked connectors rather than refusing every turn because of them.
        return [...pinned, ...(carriesTools ? offered : [])];
      };
      const candidates = standingIn(buildCatalogs(snapshot, effectiveSnapshot, subject).addressing);
      const off = new Set<string>();
      if (options.connectorOff !== undefined) {
        for (const selection of candidates) {
          if (selection.kind !== "plugin") continue;
          const turnedOff = await options
            .connectorOff({
              extensionId: String(selection.extensionId),
              componentId: String(selection.componentId),
            })
            .catch(() => true);
          if (turnedOff) off.add(String(selection.extensionId));
        }
      }
      const standingKey = (selection: ExtensionSelection) =>
        selection.kind === "plugin"
          ? `${String(selection.extensionId)}\u0000${String(selection.componentId)}`
          : undefined;
      const placeable = new Set<string>();
      for (const selection of candidates) {
        if (selection.kind === "plugin" && off.has(String(selection.extensionId))) continue;
        if (onServer !== true || (await reachedOverAddress(snapshot, selection))) {
          const key = standingKey(selection);
          if (key !== undefined) placeable.add(key);
        }
      }
      // Only the MCP servers this turn places are started, so a server thread
      // never launches a command connector's program and one mark does not
      // start every enabled connector in each new thread.
      const reconciled = await options.reconcileEffectiveState?.(
        effectiveSnapshot,
        placedMcpServers(effectiveSnapshot, [
          ...named,
          ...candidates.filter((selection) => placeable.has(standingKey(selection) ?? "")),
        ]),
      );
      if (reconciled !== undefined) effectiveSnapshot = reconciled;
      const catalogs = buildCatalogs(snapshot, effectiveSnapshot, subject);
      // Read again after reconciling: a pin or mark whose server failed to
      // start is skipped rather than refusing the turn.
      const placedStanding = standingIn(catalogs.addressing).filter((selection) =>
        placeable.has(standingKey(selection) ?? ""),
      );
      const scopedSelections = [...named, ...placedStanding];
      if (scopedSelections.length === 0) return { kind: "resolved", context: [] };
      const stillEffective = stillEffectiveCheck({
        selections: scopedSelections,
        effective: effectiveSnapshot,
        ...(options.currentEffectiveState === undefined
          ? {}
          : { current: options.currentEffectiveState }),
        ...(options.currentSnapshot === undefined
          ? {}
          : { currentSnapshot: options.currentSnapshot }),
      });
      const withCheck = stillEffective === undefined ? {} : { stillEffective };
      const codeBindings = new Map<string, CodeToolSet>();
      for (const selection of scopedSelections) {
        if (selection.kind !== "plugin") continue;
        const pkg = effectiveSnapshot.packages.find(
          (candidate) => candidate.packageId === selection.packageId,
        );
        const component = pkg?.components.find(
          (candidate) => candidate.component.id === selection.componentId,
        );
        const contribution = component?.component.codeTool;
        if (pkg === undefined || component === undefined || contribution === undefined) continue;
        if (mode !== "code" || !("executionPolicy" in thread))
          return unavailable("Code tool contributions are unavailable outside Code.");
        const scope = effectiveSnapshot.scope;
        const epoch = effectiveSnapshot.catalogEpoch;
        const current = () => {
          const latest = options.currentEffectiveState?.({ scope });
          const candidate = latest?.packages.find((value) => value.packageId === pkg.packageId);
          const state = candidate?.components.find(
            (value) => value.component.id === component.component.id,
          );
          return (
            latest?.catalogEpoch === epoch &&
            candidate?.digest === pkg.digest &&
            candidate.version === pkg.version &&
            candidate.extensionId === pkg.extensionId &&
            state?.effectiveState.kind === "effective"
          );
        };
        const name = contributedCodeToolName(String(pkg.packageId), contribution.id);
        const port = options.codeToolHost?.({
          windowId,
          thread,
          contribution,
          toolName: name,
          current,
        });
        if (port === undefined) return unavailable("The selected Code capability is unavailable.");
        const set = createContributedCodeTool({ name, contribution, port });
        codeSets.push(set);
        codeBindings.set(`${pkg.packageId}/${component.component.id}`, set);
      }
      const composed = await composeSelectedExtensionCapabilities({
        phase: "provider-handoff",
        selections: scopedSelections,
        addressingCatalog: catalogs.addressing,
        authoritativeCatalogEpoch: effectiveSnapshot.catalogEpoch,
        capabilityCatalog: catalogs.capabilities,
        capabilityRequest: catalogs.request,
        loadMaterial: (entry) => {
          const key =
            entry.source.kind === "plugin-package"
              ? `${entry.source.packageId}/${entry.source.componentId}`
              : undefined;
          const code = key === undefined ? undefined : codeBindings.get(key);
          if (code !== undefined) {
            if (code.definitions.length === 0)
              return Promise.reject(
                new Error("The selected Code capability has no admitted operation."),
              );
            return Promise.resolve({ tools: code.definitions });
          }
          return options.materialLoader.load({ entry, effectiveSnapshot, snapshot });
        },
      });
      if (composed.status === "blocked")
        return unavailable(`Selected extension is unavailable (${composed.reasons.join(", ")}).`);
      if (composed.providerContext.some((block) => block.kind !== "skill-instructions")) {
        return unavailable("Selected skill instructions are unavailable.");
      }
      if (composed.tools.length === 0) {
        return { kind: "resolved", context: composed.providerContext, ...withCheck };
      }
      if (options.carriesAppManagedTools?.(thread) !== true) {
        return unavailable(
          "This provider cannot carry the selected extension's tools. Choose a model that supports Octant's tools, or remove the selection.",
        );
      }
      const codeNames = new Set(
        codeSets.flatMap((set) => set.definitions.map((definition) => definition.name)),
      );
      const mcpDefinitions = composed.tools.filter((definition) => !codeNames.has(definition.name));
      // Each thread carries the level this turn actually runs under.
      const level = "executionPolicy" in thread ? thread.executionPolicy : thread.access;
      const toolThread = {
        id: String(thread.id),
        projectId: String(thread.projectId),
        ...("toolConstraints" in thread && thread.toolConstraints !== undefined
          ? { toolConstraints: thread.toolConstraints }
          : {}),
        planTurn: level === "plan",
        fullAccessTurn: level === "full-access",
      };
      const mcp =
        mcpDefinitions.length === 0
          ? undefined
          : selectedToolSet({
              execution: options.toolExecution,
              thread: toolThread,
              definitions: mcpDefinitions,
              windowId,
              stillEffective,
            });
      if (mcpDefinitions.length > 0 && mcp === undefined) {
        return unavailable("Selected extension tools are not available for execution.");
      }
      const references =
        mcp && stillEffective && composed.tools.length < MAX_PROVIDER_TOOLS
          ? options.toolExecution?.references?.({
              mode,
              thread: toolThread,
              windowId,
              definitions: mcpDefinitions,
              stillEffective,
            })
          : undefined;
      const combined = combineAppManagedToolSets(mcp, references, ...codeSets);
      const selectedNames = new Set(combined.definitions.map((definition) => definition.name));
      const tools: AppManagedToolSet = {
        ...combined,
        execute: (call) =>
          selectedNames.has(call.name)
            ? combined.execute(call)
            : Promise.resolve({ result: { error: "extension-tool-not-selected" }, isError: true }),
      };
      delivered = true;
      return { kind: "resolved", context: composed.providerContext, tools, ...withCheck };
    } catch {
      return unavailable("Selected extension could not be verified.");
    } finally {
      if (!delivered) await Promise.allSettled(codeSets.map((set) => set.close()));
    }
  };
}

interface PlannedPackage {
  readonly packageId: string;
  readonly extensionId: string;
  readonly version: string;
  readonly digest: string;
  readonly components: ReadonlyArray<string>;
}

/**
 * The check behind `stillEffective`: every plugin package the selections
 * resolved is still in the catalog with the digest, version and extension it
 * had, with the selected components effective,
 * and every standalone skill is still there at its digest and effective. A
 * trust change, a disabled component and a removed package each fail it, and
 * a catalog that cannot be read fails it too.
 */
function stillEffectiveCheck(input: {
  readonly selections: ReadonlyArray<ExtensionSelection>;
  readonly effective: ExtensionEffectiveSnapshot;
  readonly current?: (query: ExtensionEffectiveStateQuery) => ExtensionEffectiveSnapshot;
  readonly currentSnapshot?: () => ExtensionSnapshot;
}): (() => boolean) | undefined {
  const { effective, current, currentSnapshot } = input;
  const packages = current === undefined ? [] : input.selections.flatMap(planned);
  function planned(selection: ExtensionSelection): PlannedPackage[] {
    if (selection.kind !== "plugin") return [];
    const pkg = effective.packages.find(
      (candidate) => String(candidate.packageId) === String(selection.packageId),
    );
    if (pkg === undefined) return [];
    const components =
      selection.componentId === undefined
        ? pkg.components
            .filter((component) => component.effectiveState.kind === "effective")
            .map((component) => String(component.component.id))
        : [String(selection.componentId)];
    return [
      {
        packageId: String(pkg.packageId),
        extensionId: String(pkg.extensionId),
        version: pkg.version,
        digest: pkg.digest,
        components,
      },
    ];
  }
  const skills =
    currentSnapshot === undefined
      ? []
      : input.selections.flatMap((selection) =>
          selection.kind === "skill"
            ? [{ id: String(selection.skillId), digest: String(selection.packageDigest) }]
            : [],
        );
  if (packages.length === 0 && skills.length === 0) return undefined;
  return () => {
    try {
      if (packages.length > 0 && current !== undefined) {
        const latest = current({ scope: effective.scope });
        for (const expected of packages) {
          const candidate = latest.packages.find(
            (value) => String(value.packageId) === expected.packageId,
          );
          if (
            candidate === undefined ||
            String(candidate.extensionId) !== expected.extensionId ||
            candidate.version !== expected.version ||
            candidate.digest !== expected.digest
          ) {
            return false;
          }
          for (const id of expected.components) {
            const state = candidate.components.find((value) => String(value.component.id) === id);
            if (state?.effectiveState.kind !== "effective") return false;
          }
        }
      }
      if (skills.length > 0 && currentSnapshot !== undefined) {
        const latest = currentSnapshot();
        for (const skill of skills) {
          const entry = latest.skills?.find(
            (value) => String(value.skill.qualifiedId) === skill.id,
          );
          if (
            entry === undefined ||
            String(entry.skill.digest) !== skill.digest ||
            entry.effectiveState.kind !== "effective"
          ) {
            return false;
          }
        }
      }
      return true;
    } catch {
      return false;
    }
  };
}

/**
 * Only the tools this turn selected answer; any other name the provider calls
 * is refused rather than reaching another session in the same scope.
 */
function selectedToolSet(input: {
  readonly execution: ExtensionToolExecutionPort | undefined;
  readonly thread: ExtensionToolThread;
  readonly definitions: ReadonlyArray<ProviderToolDefinition>;
  readonly windowId: WindowId;
  readonly stillEffective: (() => boolean) | undefined;
}): AppManagedToolSet | undefined {
  const { execution, thread, definitions, windowId } = input;
  if (execution?.availability({ thread, definitions }) !== "available") return undefined;
  const selectedNames = new Set(definitions.map((definition) => definition.name));
  const captured = new Map<string, () => boolean>();
  for (const name of selectedNames) {
    const current = execution.captureSession?.(name);
    if (current) captured.set(name, current);
  }
  const turn = captured.size > 0 ? new AbortController() : undefined;
  return {
    definitions,
    ...(turn ? { close: async () => turn.abort() } : {}),
    execute: async (call) => {
      if (!selectedNames.has(call.name))
        return { result: { error: "extension-tool-not-selected" }, isError: true };
      const current = captured.get(call.name);
      if (!turn || !current) return execution.execute({ thread, windowId, ...call });
      const signal = call.signal ? AbortSignal.any([call.signal, turn.signal]) : turn.signal;
      return execution.execute({
        thread,
        windowId,
        ...call,
        signal,
        selectionCurrent: () => !signal.aborted && current() && input.stillEffective?.() === true,
      });
    },
  };
}

/**
 * A new-task draft is selected before its thread exists. A selection made
 * under the draft's scope is validated against that original Project, mode and
 * provider catalog and then bound to the thread's; any other stale epoch is
 * refused, and no activation is carried over.
 */
export function rebindDraftSelections(
  selections: ReadonlyArray<ExtensionSelection>,
  epoch: ExtensionAddressingCatalog["epoch"],
  draftCatalog: () => ExtensionAddressingCatalog,
): ReadonlyArray<
  | { readonly kind: "selected"; readonly selection: ExtensionSelection }
  | { readonly kind: "blocked"; readonly reason: string }
> {
  let catalog: ExtensionAddressingCatalog | undefined;
  return selections.map((selection) => {
    if (selection.catalogEpoch === epoch) return { kind: "selected", selection };
    catalog ??= draftCatalog();
    const result = revalidateExtensionSelection(selection, catalog, "provider-handoff");
    return result.kind === "blocked"
      ? { kind: "blocked", reason: result.reason }
      : { kind: "selected", selection: { ...selection, catalogEpoch: epoch } };
  });
}

/** The addressing catalog of a thread's scope as its new-task draft saw it. */
export function draftAddressing(
  resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot,
  snapshot: ExtensionSnapshot,
  effective: ExtensionEffectiveSnapshot,
  thread: Pick<ExtensionSelectionSubject, "providerInstanceId" | "modelId"> & {
    readonly projectId: string | null;
  },
  mode: ExtensionSelectionSubject["mode"],
): ExtensionAddressingCatalog {
  const draft = resolveEffectiveState(snapshot, { scope: { ...effective.scope, threadId: null } });
  return buildCatalogs(snapshot, draft, {
    mode,
    threadId: null,
    projectId: thread.projectId === null ? null : String(thread.projectId),
    threadVersion: 0,
    providerInstanceId: thread.providerInstanceId,
    modelId: thread.modelId,
  }).addressing;
}

/** A refusal the reader returns instead of throwing; its message is for the model. */
interface EffectiveSkillRefusal {
  readonly status: "refused";
  readonly reason: string;
  readonly message: string;
}

export interface EffectiveSkillReader {
  readonly list: () => Promise<
    | {
        readonly status: "listed";
        readonly skills: ReadonlyArray<{ readonly name: string; readonly description?: string }>;
      }
    | EffectiveSkillRefusal
  >;
  readonly load: (
    name: string,
  ) => Promise<
    | { readonly status: "loaded"; readonly name: string; readonly instructions: string }
    | EffectiveSkillRefusal
  >;
}

/**
 * The skills effective for one thread, read on demand. It resolves the same
 * catalog a turn's selections are checked against and loads a skill as a `$`
 * selection of it would, through the activation ladder, so a skill that is
 * not effective for this thread is refused rather than loaded. It connects no
 * MCP session and changes no install, trust, enablement, or activation.
 */
export function createEffectiveSkillReader(options: {
  readonly snapshot: () => Promise<ExtensionSnapshot>;
  readonly resolveEffectiveState: (
    snapshot: ExtensionSnapshot,
    query: ExtensionEffectiveStateQuery,
  ) => ExtensionEffectiveSnapshot;
  readonly providerFamily: (
    providerInstanceId: ExtensionSelectionSubject["providerInstanceId"],
  ) => ExtensionProviderFamily | undefined;
  readonly materialLoader: ExtensionMaterialLoaderPort;
}): (
  subject: ExtensionSelectionSubject & {
    readonly threadId: string;
    readonly projectId: ProjectId | null;
  },
) => EffectiveSkillReader {
  return (subject) => {
    const unavailable: EffectiveSkillRefusal = {
      status: "refused",
      reason: "skills-unavailable",
      message: "Octant could not read this thread's skills.",
    };
    const resolve = async () => {
      const providerFamily = options.providerFamily(subject.providerInstanceId);
      if (providerFamily === undefined) return undefined;
      const snapshot = await options.snapshot();
      const effectiveSnapshot = options.resolveEffectiveState(snapshot, {
        scope: {
          hostId: LOCAL_HOST_ID,
          mode: subject.mode,
          projectId: subject.projectId,
          threadId: subject.threadId,
          providerFamily,
        },
      });
      return {
        snapshot,
        effectiveSnapshot,
        catalogs: buildCatalogs(snapshot, effectiveSnapshot, subject),
      };
    };
    return {
      list: async () => {
        try {
          const resolved = await resolve();
          if (resolved === undefined) return unavailable;
          const effective = resolved.catalogs.addressing.skills.filter(
            (skill) => skill.effectiveState.kind === "effective",
          );
          return {
            status: "listed",
            skills: effective.map((skill) => {
              const description = resolved.snapshot.skills?.find(
                (record) => String(record.skill.qualifiedId) === String(skill.skillId),
              )?.description;
              // Two effective skills sharing a name are told apart by the
              // qualified id, which `load` also accepts.
              const shared = effective.filter((other) => other.name === skill.name).length > 1;
              return {
                name: shared ? String(skill.skillId) : skill.name,
                ...(description === undefined ? {} : { description }),
              };
            }),
          };
        } catch {
          return unavailable;
        }
      },
      load: async (name) => {
        try {
          const resolved = await resolve();
          if (resolved === undefined) return unavailable;
          const { snapshot, effectiveSnapshot, catalogs } = resolved;
          const reference = resolveDraftExtensionReference(
            `$${name}`,
            catalogs.addressing,
            "harness-skill-tool",
          );
          if (reference.kind === "ambiguous") {
            return {
              status: "refused",
              reason: "skill-ambiguous",
              message: `More than one skill is named ${name}: ${reference.candidates.join(", ")}. Load one of them by that name.`,
            };
          }
          if (reference.kind !== "selected") {
            const reason = reference.kind === "blocked" ? reference.reason : "not-found";
            return reason === "not-found"
              ? {
                  status: "refused",
                  reason: "skill-not-found",
                  message: `No skill named ${name} is active for this thread. Call skill with operation list to see the ones that are.`,
                }
              : {
                  status: "refused",
                  reason: "skill-not-effective",
                  message: `${name} is not active for this thread (${reason}). Loading never turns a skill on; the person decides that in Settings.`,
                };
          }
          const composed = await composeSelectedExtensionCapabilities({
            phase: "provider-handoff",
            selections: [reference.selection],
            addressingCatalog: catalogs.addressing,
            authoritativeCatalogEpoch: effectiveSnapshot.catalogEpoch,
            capabilityCatalog: catalogs.capabilities,
            capabilityRequest: catalogs.request,
            loadMaterial: (entry) =>
              options.materialLoader.load({ entry, effectiveSnapshot, snapshot }),
          });
          const block =
            composed.status === "blocked"
              ? undefined
              : composed.providerContext.find(
                  (candidate) => candidate.kind === "skill-instructions",
                );
          if (block === undefined) {
            return {
              status: "refused",
              reason: "skill-not-effective",
              message: `${name} is not active for this thread. Loading never turns a skill on; the person decides that in Settings.`,
            };
          }
          return { status: "loaded", name, instructions: block.text };
        } catch {
          return unavailable;
        }
      },
    };
  };
}
