import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ExtensionActivationState,
  ExtensionComponent,
  ExtensionEffectiveState,
} from "@octant/contracts/extensions";
import type { ThreadRoute } from "@octant/contracts/thread-route";

const rendererKinds = ["ui-surface", "appearance-pack", "preview-viewer"] as const;
// Chat never leases a desktop: a memory Project has no root to send an artifact from.
const desktopProviderKind = ["desktop-provider"] as const;

const modeKinds: Readonly<Record<ThreadRoute, ReadonlySet<ExtensionComponent["kind"]>>> = {
  [THREAD_ROUTE.text]: new Set([
    "skill-instructions",
    "mcp-server",
    "mcp-tool",
    "mcp-prompt",
    "mcp-resource",
    "provider-driver",
    ...rendererKinds,
  ]),
  [THREAD_ROUTE.folder]: new Set([
    "skill-instructions",
    "mcp-server",
    "mcp-tool",
    "mcp-prompt",
    "mcp-resource",
    "provider-driver",
    ...rendererKinds,
    ...desktopProviderKind,
  ]),
  [THREAD_ROUTE.checkout]: new Set([
    "skill-instructions",
    "mcp-server",
    "mcp-tool",
    "mcp-prompt",
    "mcp-resource",
    "provider-driver",
    "board",
    "integration",
    // Code only: Work has no developer environment and Chat has no folder.
    "language-server",
    "debug-adapter",
    "pull-request-reviewer",
    "pull-request-guide-writer",
    "ship-target",
    ...rendererKinds,
    ...desktopProviderKind,
  ]),
};

const modeProhibitedCapabilities: Readonly<
  Record<ThreadRoute, ReadonlySet<ExtensionComponent["declaredCapabilities"][number]>>
> = {
  [THREAD_ROUTE.text]: new Set([
    "filesystem",
    "shell",
    "credentials",
    "external-application",
    "hooks",
    "apps",
    "agents",
    "apple-development",
  ]),
  [THREAD_ROUTE.folder]: new Set(["shell", "hooks", "agents", "apple-development"]),
  [THREAD_ROUTE.checkout]: new Set(),
};

export function isExtensionComponentModeSafe(
  mode: ThreadRoute,
  component: ExtensionComponent,
): boolean {
  return (
    modeKinds[mode].has(component.kind) &&
    component.declaredCapabilities.every(
      (capability) => !modeProhibitedCapabilities[mode].has(capability),
    )
  );
}

/** Retired stored component kinds remain decodable on replay but are never admitted at runtime. */
const RETIRED_STORED_COMPONENT_KINDS: ReadonlySet<ExtensionComponent["kind"]> = new Set([
  "provider-driver",
  "language-server",
  "debug-adapter",
  "canvas-export-target",
  "cloud-machine-target",
  "media-tool",
  "theme",
  "ground",
  "home-widget",
  "code-tool",
  "ship-target",
  "pull-request-reviewer",
  "pull-request-guide-writer",
  "hook",
  "app",
  "agent",
  "apple-development-adapter",
]);

/**
 * Whether a stored component belongs to a retired third-party kind. Retired
 * declarations stay decodable on replay for cleanup and history, never activate.
 */
export function isRetiredStoredComponent(component: Pick<ExtensionComponent, "kind">): boolean {
  return RETIRED_STORED_COMPONENT_KINDS.has(component.kind);
}

/**
 * Whether a host may run or expose a stored component. Retired third-party
 * component kinds always resolve as host-prohibited while historical journal
 * records still decode losslessly.
 */
export function isExtensionComponentHostAdmitted(component: ExtensionComponent): boolean {
  return !isRetiredStoredComponent(component);
}

export interface ExtensionActivationContext extends ExtensionActivationState {
  readonly hostAllowed: boolean;
  readonly modeAllowed: boolean;
  readonly projectAllowed: boolean;
  readonly threadAllowed: boolean;
  readonly catalogCurrent: boolean;
}

export function resolveExtensionActivation(
  state: ExtensionActivationContext,
): ExtensionEffectiveState {
  if (!state.hostAllowed) return { kind: "blocked", reason: "host-prohibited" };
  if (!state.modeAllowed) return { kind: "blocked", reason: "mode-prohibited" };
  if (!state.projectAllowed || !state.policyAllowed) {
    return { kind: "blocked", reason: "project-prohibited" };
  }
  if (!state.threadAllowed) return { kind: "blocked", reason: "thread-prohibited" };
  if (!state.catalogCurrent) return { kind: "blocked", reason: "stale-catalog-epoch" };
  if (!state.installed) return { kind: "blocked", reason: "not-installed" };
  if (state.quarantined) return { kind: "blocked", reason: "quarantined" };
  if (!state.trusted) return { kind: "blocked", reason: "untrusted" };
  if (!state.pluginDesired) return { kind: "blocked", reason: "plugin-disabled" };
  if (!state.componentDesired) return { kind: "blocked", reason: "component-disabled" };
  if (!state.compatible) return { kind: "blocked", reason: "incompatible" };
  if (state.draining) return { kind: "blocked", reason: "draining" };
  if (state.broken) return { kind: "blocked", reason: "broken" };
  if (state.unavailable) return { kind: "blocked", reason: "unavailable" };
  if (state.interrupted) return { kind: "blocked", reason: "interrupted" };
  if (state.waiting) return { kind: "blocked", reason: "waiting" };
  return { kind: "effective" };
}
