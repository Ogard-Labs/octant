import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ExtensionProjectOfferMode } from "@octant/contracts/extension-events";
import type {
  ExtensionEffectiveSnapshot,
  ExtensionSnapshot,
  ThreadConnectorOfferSource,
  ThreadConnectorReasonCode,
} from "@octant/contracts/extension-rpc";
import type {
  ExtensionBlockReason,
  ExtensionComponent,
  ExtensionEffectiveState,
  ExtensionSelection,
} from "@octant/contracts/extensions";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ExtensionAddressingCatalog } from "@octant/plugin-host";
import type { ExtensionInstallInfo } from "../persistence/extensionProjection";

export type PlannedMcpTransport = "stdio" | "streamable-http" | "unknown";

export interface PlanThreadMcpOffersInput {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly projectId: string | null;
  readonly threadCreatedAt?: string;
  readonly threadCreatedSequence?: number;
  readonly addressing: ExtensionAddressingCatalog;
  readonly snapshot: ExtensionSnapshot;
  readonly effectiveSnapshot: ExtensionEffectiveSnapshot;
  /** Already validated/rebound explicit `@` selections for the send or draft. */
  readonly explicitSelections: ReadonlyArray<ExtensionSelection>;
  /** Unresolved `@` references in the draft that point at an MCP server component. */
  readonly draftReferences?: ReadonlyArray<{
    readonly reference: string;
    readonly extensionId: string;
    readonly componentId: string;
  }>;
  /** Per-Project overrides (`pin` | `suppress`); ignored in Chat (`mode === "chat"`). */
  readonly projectOverrides?: ReadonlyMap<string, ExtensionProjectOfferMode>;
  /** Captured `thread.offeredExtensionIds` from thread creation. */
  readonly offeredExtensionIds?: ReadonlyArray<string>;
  /** Chat may explicitly skip inherited offers on a turn. */
  readonly skipOffered?: boolean;
  /**
   * Whether the thread's model/provider carries Octant's app-managed tools.
   * `false` skips standing offers (`pin` and `inherited`); `"unknown"` keeps
   * standing offers eligible during pre-observation inspection.
   */
  readonly carriesTools: boolean | "unknown";
  readonly toolsOff?: boolean;
  readonly windowsStrict?: boolean;
  readonly onServer?: boolean;
  /** Keyed by `${extensionId}/${componentId}`. */
  readonly transportByComponent?: ReadonlyMap<string, PlannedMcpTransport>;
  /** Keyed by `${extensionId}/${componentId}`. */
  readonly agentAccessOffByComponent?: ReadonlyMap<string, boolean>;
  /** Reinstall generation metadata keyed by `extensionId`. */
  readonly installInfoByExtension?: ReadonlyMap<string, ExtensionInstallInfo>;
}

export interface PlannedThreadMcpItem {
  readonly extensionId: string;
  readonly packageId: string;
  readonly componentId: string;
  readonly packageName: string;
  readonly serverName: string;
  readonly transport: PlannedMcpTransport;
  readonly source: ThreadConnectorOfferSource;
  readonly projectOverride: ExtensionProjectOfferMode;
  readonly offeredInThisThread: boolean;
  readonly eligible: boolean;
  readonly reasonCode: ThreadConnectorReasonCode;
  readonly reason: string;
  readonly draftReferences: ReadonlyArray<string>;
  /**
   * True when the underlying installation/component is uninstalled, disabled,
   * untrusted, or has Agent access Off — tracked independently of `reasonCode`
   * so agent inspection never leaks hidden Project-suppressed installations.
   */
  readonly hiddenFromAgent?: boolean;
}

export interface ThreadMcpOfferPlan {
  /**
   * Standing selections (`pin` + `inherited`) that passed every gate and should
   * be combined with `explicitSelections` for turn placement (preserving
   * whole-package pin/offer semantics and deduplicating against `explicitSelections`).
   */
  readonly standingSelections: ReadonlyArray<ExtensionSelection>;
  /**
   * Thread-relevant MCP server items (explicit `@`, draft references, Project
   * pins/suppressions, and captured `thread.offeredExtensionIds`), in stable
   * precedence order. Never includes unrelated installed connectors.
   */
  readonly items: ReadonlyArray<PlannedThreadMcpItem>;
  /** Set of `${extensionId}/${componentId}` keys for placed MCP servers (explicit + standing). */
  readonly placedServerKeys: ReadonlySet<string>;
}

/**
 * Whether an inherited offer captured when a thread was created has been
 * invalidated by a subsequent uninstall and reinstall of the same deterministic
 * `extensionId`. Checks journal sequences first (clock-independent) and falls
 * back to timestamps when journal sequences are absent.
 */
export function isInheritedOfferInvalidatedByReinstall(input: {
  readonly info: ExtensionInstallInfo | undefined;
  readonly threadCreatedAt?: string;
  readonly threadCreatedSequence?: number;
}): boolean {
  const { info, threadCreatedAt, threadCreatedSequence } = input;
  if (info === undefined) return false;
  if (info.reinstalledSequence !== undefined && threadCreatedSequence !== undefined) {
    return threadCreatedSequence < info.reinstalledSequence;
  }
  if (info.reinstalledAt !== undefined && threadCreatedAt !== undefined) {
    const createdMs = Date.parse(threadCreatedAt);
    const reinstalledMs = Date.parse(info.reinstalledAt);
    if (Number.isFinite(createdMs) && Number.isFinite(reinstalledMs)) {
      return createdMs < reinstalledMs;
    }
  }
  return false;
}

const HOST_BLOCK_REASON_TEXT: Readonly<Record<ThreadConnectorReasonCode, string>> = {
  attached: "Available on this turn.",
  eligible: "Will be offered on the next turn.",
  "eligible-cold-cache": "Eligible · tools known after first connection.",
  "project-suppressed": "Set to Only with @ for this Project. Mention it with @ to use it.",
  "reinstalled-since-thread-created":
    "Reinstalled after this thread started. Use @ or set Always offer in this Project.",
  "needs-sign-in": "Sign in before the next turn to use this connector.",
  "client-setup-required": "Finish client setup in Settings before signing in.",
  "agent-access-off": "Agent access is Off for this connector.",
  "model-incompatible": "The chosen model cannot carry Octant's connector tools.",
  "server-project-stdio-unsupported":
    "Server Projects only support connectors reached over a web address.",
  "windows-strict": "Turned off under Strict on Windows.",
  "tools-off": "Tools are turned off for this thread.",
  "plugin-disabled": "Turned off in Settings.",
  "component-disabled": "This server is turned off in Settings.",
  untrusted: "Not trusted yet in Settings.",
  "review-required": "Waiting for review in Settings.",
  incompatible: "Not compatible with this computer or Octant version.",
  quarantined: "Quarantined in Settings.",
  broken: "The package is broken and needs reinstalling.",
  unavailable: "Unavailable on this computer right now.",
  "host-prohibited": "Blocked by this computer's policy.",
  "scope-prohibited": "Not allowed in this thread or Project.",
  "connection-failed": "Last connection attempt in this thread failed.",
  "catalog-setup-changed": "This connector needs to be set up again in Settings.",
  "not-installed": "No longer installed.",
};

export function hostReasonSentence(code: ThreadConnectorReasonCode): string {
  return HOST_BLOCK_REASON_TEXT[code];
}

export function blockReasonToCode(reason: ExtensionBlockReason): ThreadConnectorReasonCode {
  switch (reason) {
    case "plugin-disabled":
      return "plugin-disabled";
    case "component-disabled":
      return "component-disabled";
    case "untrusted":
      return "untrusted";
    case "review-required":
      return "review-required";
    case "incompatible":
      return "incompatible";
    case "quarantined":
      return "quarantined";
    case "broken":
      return "broken";
    case "host-prohibited":
      return "host-prohibited";
    case "mode-prohibited":
    case "project-prohibited":
    case "thread-prohibited":
      return "scope-prohibited";
    case "not-installed":
      return "not-installed";
    default:
      return "unavailable";
  }
}

function componentKey(extensionId: string, componentId: string): string {
  return `${extensionId}/${componentId}`;
}

function serverForComponent(
  pkg: ExtensionSnapshot["packages"][number] | ExtensionEffectiveSnapshot["packages"][number],
  component: ExtensionComponent,
): ExtensionComponent | undefined {
  if (component.kind === "mcp-server") return component;
  if (component.parentComponentId === undefined) return undefined;
  return pkg.components.find(
    (entry) =>
      String(entry.component.id) === String(component.parentComponentId) &&
      entry.component.kind === "mcp-server",
  )?.component;
}

function findPackageInSnapshot(
  snapshot: ExtensionSnapshot,
  extensionId: string,
): ExtensionSnapshot["packages"][number] | undefined {
  return snapshot.packages.find((pkg) => String(pkg.extensionId) === extensionId);
}

function findEffectivePackage(
  effective: ExtensionEffectiveSnapshot,
  extensionId: string,
): ExtensionEffectiveSnapshot["packages"][number] | undefined {
  return effective.packages.find((pkg) => String(pkg.extensionId) === extensionId);
}

function packageDisplayName(
  pkg: ExtensionSnapshot["packages"][number] | ExtensionEffectiveSnapshot["packages"][number],
): string {
  return pkg.displayName ?? pkg.slug ?? String(pkg.packageId);
}

function firstBlockedState(
  states: ReadonlyArray<ExtensionEffectiveState>,
): Extract<ExtensionEffectiveState, { readonly kind: "blocked" }> | undefined {
  for (const state of states) {
    if (state.kind === "blocked") return state;
  }
  return undefined;
}

function isHiddenFromAgent(
  pkg: ExtensionSnapshot["packages"][number] | ExtensionEffectiveSnapshot["packages"][number],
  entry:
    | ExtensionSnapshot["packages"][number]["components"][number]
    | ExtensionEffectiveSnapshot["packages"][number]["components"][number],
  accessOff: boolean,
): boolean {
  if (
    !pkg.activation.installed ||
    !pkg.activation.trusted ||
    !pkg.activation.pluginDesired ||
    !entry.activation.componentDesired ||
    accessOff
  ) {
    return true;
  }
  if (entry.effectiveState.kind === "blocked") {
    const { reason } = entry.effectiveState;
    if (
      reason === "plugin-disabled" ||
      reason === "component-disabled" ||
      reason === "untrusted" ||
      reason === "review-required" ||
      reason === "not-installed"
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Pure, read-only planner shared by Work/Code placement, Chat placement,
 * composer sign-in notices, person diagnostics, and `octant_connectors`.
 *
 * Placement precedence:
 * 1. Explicit `@` selections (exact named component(s), placed once; works under `suppress`).
 * 2. Project `"pin"` overrides (Work/Code only; whole-package semantics; skipped when model cannot carry tools).
 * 3. Captured `thread.offeredExtensionIds` minus explicit, pinned, Project `"suppress"`, and reinstall-invalidated offers.
 */
export function planThreadMcpOffers(input: PlanThreadMcpOffersInput): ThreadMcpOfferPlan {
  const isChat = input.mode === THREAD_ROUTE.text;
  const overrides = isChat
    ? new Map<string, ExtensionProjectOfferMode>()
    : new Map(input.projectOverrides ?? []);
  const offeredSet = new Set(
    input.skipOffered === true ? [] : (input.offeredExtensionIds ?? []).map(String),
  );
  const transportOf = (extensionId: string, componentId: string): PlannedMcpTransport =>
    input.transportByComponent?.get(componentKey(extensionId, componentId)) ?? "unknown";
  const isAccessOff = (extensionId: string, componentId: string): boolean =>
    input.agentAccessOffByComponent?.get(componentKey(extensionId, componentId)) === true;

  // Map explicit `@` plugin selections by extensionId and exact componentId.
  const explicitByExtension = new Set<string>();
  const explicitComponents = new Map<string, ExtensionSelection>();
  for (const selection of input.explicitSelections) {
    if (selection.kind !== "plugin") continue;
    const extId = String(selection.extensionId);
    explicitByExtension.add(extId);
    if (selection.componentId !== undefined) {
      explicitComponents.set(componentKey(extId, String(selection.componentId)), selection);
    } else {
      const pkg = findEffectivePackage(input.effectiveSnapshot, extId);
      for (const entry of pkg?.components ?? []) {
        if (entry.component.kind === "mcp-server") {
          explicitComponents.set(componentKey(extId, String(entry.component.id)), selection);
        }
      }
    }
  }

  const draftRefsByComponent = new Map<string, string[]>();
  const draftExtensions = new Set<string>();
  for (const ref of input.draftReferences ?? []) {
    const key = componentKey(ref.extensionId, ref.componentId);
    draftExtensions.add(ref.extensionId);
    const list = draftRefsByComponent.get(key) ?? [];
    if (!list.includes(ref.reference)) list.push(ref.reference);
    draftRefsByComponent.set(key, list);
  }

  const standingSelections: ExtensionSelection[] = [];
  const placedServerKeys = new Set<string>();
  const itemsByComponent = new Map<string, PlannedThreadMcpItem>();

  const overrideMode = (extensionId: string): ExtensionProjectOfferMode =>
    isChat ? "inherit" : (overrides.get(extensionId) ?? "inherit");

  const recordExplicitItems = () => {
    // Include explicit `@` selections reaching an MCP server.
    for (const selection of input.explicitSelections) {
      if (selection.kind !== "plugin") continue;
      const extId = String(selection.extensionId);
      const pkg =
        findEffectivePackage(input.effectiveSnapshot, extId) ??
        findPackageInSnapshot(input.snapshot, extId);
      if (pkg === undefined) continue;
      const matchingServers =
        selection.componentId === undefined
          ? pkg.components.filter((entry) => entry.component.kind === "mcp-server")
          : pkg.components.flatMap((entry) => {
              if (String(entry.component.id) !== String(selection.componentId)) return [];
              const server = serverForComponent(pkg, entry.component);
              if (server === undefined) return [];
              const serverEntry = pkg.components.find(
                (candidate) => String(candidate.component.id) === String(server.id),
              );
              return serverEntry === undefined ? [] : [serverEntry];
            });
      for (const serverEntry of matchingServers) {
        const compId = String(serverEntry.component.id);
        const key = componentKey(extId, compId);
        const transport = transportOf(extId, compId);
        let reasonCode: ThreadConnectorReasonCode = "eligible";
        let eligible = true;
        if (input.toolsOff === true) {
          eligible = false;
          reasonCode = "tools-off";
        } else if (input.windowsStrict === true) {
          eligible = false;
          reasonCode = "windows-strict";
        } else if (serverEntry.effectiveState.kind === "blocked") {
          eligible = false;
          reasonCode = blockReasonToCode(serverEntry.effectiveState.reason);
        } else if (input.onServer === true && transport !== "streamable-http") {
          eligible = false;
          reasonCode = "server-project-stdio-unsupported";
        } else if (input.carriesTools === false) {
          eligible = false;
          reasonCode = "model-incompatible";
        } else if (isAccessOff(extId, compId)) {
          // Explicit `@` keeps selection valid while calls will be refused by Agent access Off;
          // surface that clearly in diagnostics.
          reasonCode = "agent-access-off";
          eligible = false;
        }
        if (eligible) placedServerKeys.add(key);
        itemsByComponent.set(key, {
          extensionId: extId,
          packageId: String(pkg.packageId),
          componentId: compId,
          packageName: packageDisplayName(pkg),
          serverName: serverEntry.component.displayName,
          transport,
          source: "explicit",
          projectOverride: overrideMode(extId),
          offeredInThisThread: offeredSet.has(extId),
          eligible,
          reasonCode,
          reason: hostReasonSentence(reasonCode),
          draftReferences: draftRefsByComponent.get(key) ?? [],
        });
      }
    }

    // Include unresolved `@` draft references pointing to an MCP server (e.g., failed connection or sign-in needed).
    for (const [key, refs] of draftRefsByComponent) {
      if (itemsByComponent.has(key)) continue;
      const [extId, compId] = key.split("/");
      if (extId === undefined || compId === undefined) continue;
      const pkg =
        findEffectivePackage(input.effectiveSnapshot, extId) ??
        findPackageInSnapshot(input.snapshot, extId);
      const serverEntry = pkg?.components.find(
        (entry) => String(entry.component.id) === compId && entry.component.kind === "mcp-server",
      );
      if (pkg === undefined || serverEntry === undefined) continue;
      const transport = transportOf(extId, compId);
      let reasonCode: ThreadConnectorReasonCode = "eligible";
      let eligible = true;
      if (input.toolsOff === true) {
        eligible = false;
        reasonCode = "tools-off";
      } else if (input.windowsStrict === true) {
        eligible = false;
        reasonCode = "windows-strict";
      } else if (serverEntry.effectiveState.kind === "blocked") {
        eligible = false;
        reasonCode = blockReasonToCode(serverEntry.effectiveState.reason);
      } else if (input.onServer === true && transport !== "streamable-http") {
        eligible = false;
        reasonCode = "server-project-stdio-unsupported";
      } else if (input.carriesTools === false) {
        eligible = false;
        reasonCode = "model-incompatible";
      } else if (isAccessOff(extId, compId)) {
        eligible = false;
        reasonCode = "agent-access-off";
      }
      if (eligible) placedServerKeys.add(key);
      itemsByComponent.set(key, {
        extensionId: extId,
        packageId: String(pkg.packageId),
        componentId: compId,
        packageName: packageDisplayName(pkg),
        serverName: serverEntry.component.displayName,
        transport,
        source: "explicit",
        projectOverride: overrideMode(extId),
        offeredInThisThread: offeredSet.has(extId),
        eligible,
        reasonCode,
        reason: hostReasonSentence(reasonCode),
        draftReferences: refs,
      });
    }
  };

  recordExplicitItems();

  /**
   * Evaluates one standing package (`pin` or `inherited`) using whole-package
   * semantics: if any component in the package is not effective or has Agent
   * access Off, the package is skipped as a whole.
   */
  const evaluateStandingPackage = (
    extensionId: string,
    kind: "pin" | "inherited",
    originReference: string,
  ): void => {
    if (explicitByExtension.has(extensionId)) return;
    const mode = overrideMode(extensionId);
    const source: ThreadConnectorOfferSource =
      kind === "pin" ? "project-pin" : mode === "suppress" ? "project-suppressed" : "inherited";
    const effectivePkg = findEffectivePackage(input.effectiveSnapshot, extensionId);
    const snapshotPkg = findPackageInSnapshot(input.snapshot, extensionId);
    const pkg = effectivePkg ?? snapshotPkg;
    const pluginInCatalog = input.addressing.plugins.find(
      (candidate) => String(candidate.extensionId) === extensionId,
    );
    const mcpComponents =
      pkg?.components.filter((entry) => entry.component.kind === "mcp-server") ?? [];

    // Suppressed inherited offer: never placed automatically.
    if (kind === "inherited" && mode === "suppress") {
      if (pkg === undefined) return;
      for (const entry of mcpComponents) {
        const compId = String(entry.component.id);
        const key = componentKey(extensionId, compId);
        if (itemsByComponent.has(key)) continue;
        itemsByComponent.set(key, {
          extensionId,
          packageId: String(pkg.packageId),
          componentId: compId,
          packageName: packageDisplayName(pkg),
          serverName: entry.component.displayName,
          transport: transportOf(extensionId, compId),
          source: "project-suppressed",
          projectOverride: "suppress",
          offeredInThisThread: true,
          eligible: false,
          reasonCode: "project-suppressed",
          reason: hostReasonSentence("project-suppressed"),
          draftReferences: draftRefsByComponent.get(key) ?? [],
        });
      }
      return;
    }

    // Reinstall invalidation applies only to inherited offers from thread creation.
    if (
      kind === "inherited" &&
      isInheritedOfferInvalidatedByReinstall({
        info: input.installInfoByExtension?.get(extensionId),
        ...(input.threadCreatedAt === undefined ? {} : { threadCreatedAt: input.threadCreatedAt }),
        ...(input.threadCreatedSequence === undefined
          ? {}
          : { threadCreatedSequence: input.threadCreatedSequence }),
      })
    ) {
      if (pkg === undefined) return;
      for (const entry of mcpComponents) {
        const compId = String(entry.component.id);
        const key = componentKey(extensionId, compId);
        if (itemsByComponent.has(key)) continue;
        itemsByComponent.set(key, {
          extensionId,
          packageId: String(pkg.packageId),
          componentId: compId,
          packageName: packageDisplayName(pkg),
          serverName: entry.component.displayName,
          transport: transportOf(extensionId, compId),
          source: "inherited",
          projectOverride: mode,
          offeredInThisThread: true,
          eligible: false,
          reasonCode: "reinstalled-since-thread-created",
          reason: hostReasonSentence("reinstalled-since-thread-created"),
          draftReferences: draftRefsByComponent.get(key) ?? [],
        });
      }
      return;
    }

    // Package missing or uninstalled.
    if (pkg === undefined) return;

    // Determine package-wide gate status (whole-package pin semantics).
    let packageBlockCode: ThreadConnectorReasonCode | undefined;
    if (input.toolsOff === true) {
      packageBlockCode = "tools-off";
    } else if (input.windowsStrict === true) {
      packageBlockCode = "windows-strict";
    } else if (input.carriesTools === false) {
      packageBlockCode = "model-incompatible";
    } else if (
      pluginInCatalog === undefined ||
      pluginInCatalog.components.length === 0 ||
      pluginInCatalog.components.some((component) => component.effectiveState.kind !== "effective")
    ) {
      const blocked =
        firstBlockedState(
          (pluginInCatalog?.components ?? []).map((component) => component.effectiveState),
        ) ?? firstBlockedState(pkg.components.map((entry) => entry.effectiveState));
      packageBlockCode = blocked === undefined ? "unavailable" : blockReasonToCode(blocked.reason);
    } else if (
      pluginInCatalog.components.some((component) =>
        isAccessOff(extensionId, String(component.componentId)),
      )
    ) {
      packageBlockCode = "agent-access-off";
    }

    if (packageBlockCode !== undefined) {
      for (const entry of mcpComponents) {
        const compId = String(entry.component.id);
        const key = componentKey(extensionId, compId);
        if (itemsByComponent.has(key)) continue;
        itemsByComponent.set(key, {
          extensionId,
          packageId: String(pkg.packageId),
          componentId: compId,
          packageName: packageDisplayName(pkg),
          serverName: entry.component.displayName,
          transport: transportOf(extensionId, compId),
          source,
          projectOverride: mode,
          offeredInThisThread: offeredSet.has(extensionId),
          eligible: false,
          reasonCode: packageBlockCode,
          reason: hostReasonSentence(packageBlockCode),
          draftReferences: draftRefsByComponent.get(key) ?? [],
        });
      }
      return;
    }

    // Package is whole-package effective and Agent access is not Off.
    // Apply per-component server-Project transport filter (streamable-http only on server Projects).
    if (pluginInCatalog === undefined) return;
    const catalogPlugin = pluginInCatalog;
    for (const component of catalogPlugin.components) {
      const compId = String(component.componentId);
      const pkgComp = pkg.components.find((entry) => String(entry.component.id) === compId);
      const server = pkgComp === undefined ? undefined : serverForComponent(pkg, pkgComp.component);
      const serverCompId = server === undefined ? compId : String(server.id);
      const transport = transportOf(extensionId, serverCompId);
      const serverBlocked =
        input.onServer === true && (server === undefined || transport !== "streamable-http");

      if (!serverBlocked) {
        standingSelections.push({
          kind: "plugin",
          extensionId: catalogPlugin.extensionId,
          packageId: catalogPlugin.packageId,
          componentId: component.componentId,
          packageVersion: catalogPlugin.packageVersion,
          packageDigest: catalogPlugin.packageDigest,
          catalogEpoch: input.addressing.epoch,
          origin: { kind: "turn", reference: originReference },
        });
        if (server !== undefined) {
          placedServerKeys.add(componentKey(extensionId, serverCompId));
        }
      }

      if (pkgComp?.component.kind === "mcp-server") {
        const key = componentKey(extensionId, compId);
        if (!itemsByComponent.has(key)) {
          const code: ThreadConnectorReasonCode = serverBlocked
            ? "server-project-stdio-unsupported"
            : "eligible";
          itemsByComponent.set(key, {
            extensionId,
            packageId: String(pkg.packageId),
            componentId: compId,
            packageName: packageDisplayName(pkg),
            serverName: pkgComp.component.displayName,
            transport,
            source,
            projectOverride: mode,
            offeredInThisThread: offeredSet.has(extensionId),
            eligible: !serverBlocked,
            reasonCode: code,
            reason: hostReasonSentence(code),
            draftReferences: draftRefsByComponent.get(key) ?? [],
          });
        }
      }
    }
  };

  // Precedence 2: Project pins (Work/Code only).
  const pinnedIds: string[] = [];
  if (!isChat) {
    for (const [extId, mode] of overrides) {
      if (mode === "pin") pinnedIds.push(extId);
    }
  }
  const pinnedSet = new Set(pinnedIds);
  for (const extId of pinnedIds) {
    evaluateStandingPackage(extId, "pin", `pin:${String(input.projectId ?? "")}`);
  }

  // Precedence 3: Captured `thread.offeredExtensionIds` (minus explicit & pinned).
  for (const extId of offeredSet) {
    if (pinnedSet.has(extId)) continue;
    evaluateStandingPackage(extId, "inherited", `offer:${input.threadId}`);
  }

  // Include Project-level `suppress` overrides even if the extension is not in
  // `thread.offeredExtensionIds` (so a person or agent inspecting this Project's
  // thread sees applicable Project overrides without exposing unrelated connectors).
  if (!isChat) {
    for (const [extId, mode] of overrides) {
      if (mode !== "suppress" || offeredSet.has(extId) || explicitByExtension.has(extId)) continue;
      const pkg =
        findEffectivePackage(input.effectiveSnapshot, extId) ??
        findPackageInSnapshot(input.snapshot, extId);
      if (pkg === undefined || !pkg.activation.installed) continue;
      for (const entry of pkg.components) {
        if (entry.component.kind !== "mcp-server") continue;
        const compId = String(entry.component.id);
        const key = componentKey(extId, compId);
        if (itemsByComponent.has(key)) continue;
        const hiddenFromAgent = isHiddenFromAgent(pkg, entry, isAccessOff(extId, compId));
        itemsByComponent.set(key, {
          extensionId: extId,
          packageId: String(pkg.packageId),
          componentId: compId,
          packageName: packageDisplayName(pkg),
          serverName: entry.component.displayName,
          transport: transportOf(extId, compId),
          source: "project-suppressed",
          projectOverride: "suppress",
          offeredInThisThread: false,
          eligible: false,
          reasonCode: "project-suppressed",
          reason: hostReasonSentence("project-suppressed"),
          draftReferences: draftRefsByComponent.get(key) ?? [],
          ...(hiddenFromAgent ? { hiddenFromAgent: true } : {}),
        });
      }
    }
  }

  return {
    standingSelections,
    items: [...itemsByComponent.values()],
    placedServerKeys,
  };
}
