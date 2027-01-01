import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
  CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
  CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
  DEFAULT_COORDINATOR_ROUNDS,
  DEFAULT_COORDINATOR_WAKES_PER_HOUR,
  DEFAULT_THREAD_WAKEUPS_WAITING,
  DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN,
  DEFAULT_WORKFLOW_RUNS_ACTIVE,
  DEFAULT_WORKFLOW_SCRIPT_SECONDS,
  DEFAULT_WORKFLOW_STEPS_PER_RUN,
  MAX_COORDINATORS_PER_PROJECT,
} from "@octant/contracts";
import {
  DEFAULT_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES,
  DEFAULT_BROWSER_RECORDING_FRAME_RATE,
  DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES,
  DEFAULT_BROWSER_WAIT_LIMIT_MINUTES,
  MAX_BROWSER_HELD_DOWNLOADS,
  MAX_BROWSER_UPLOAD_FILES,
} from "@octant/contracts/browser-automation";
import { DEFAULT_PAIRED_DEVICE_LIFETIME } from "@octant/contracts/remote-access";
import {
  DEFAULT_PICK_COMPONENT_DEPTH,
  DEFAULT_PICK_COMPONENT_PROPERTY_READS,
} from "@octant/contracts/product-feedback";
import {
  type MobileThreadViews,
  DEFAULT_AUTO_COMPACT_OCTANT_WINDOW_PERCENT,
  DEFAULT_COMPLETED_THREAD_ARCHIVE_AFTER_DAYS,
  DEFAULT_OPEN_IN_APPLICATIONS,
  DEFAULT_ENVIRONMENT_PRESENTATION_BY_MODE,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES,
  DEFAULT_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES,
  DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS,
  DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS,
  DEFAULT_SHIELD_DENIALS_IN_A_ROW,
  DEFAULT_SHIELD_DENIALS_PER_THREAD,
  DEFAULT_TOOLING_COMMAND_CONFIRM_MINUTES,
  DEFAULT_SIBLING_THREAD_READS_PER_TURN,
  DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
  DEFAULT_STALLED_TURN_LIMIT_MINUTES,
  DEFAULT_THREAD_MESSAGES_PER_TURN,
  LOCAL_HOST_ID,
  MAX_CONTEXT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MAX_SPLIT_RATIO,
  MAX_STOWED_WORKSPACE_LAYOUTS,
  MIN_CONTEXT_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  MIN_SPLIT_RATIO,
  decodeLayoutNodeId,
  decodePaneId,
  decodeWorkspaceTabId,
  type EnvironmentCompactIdentity,
  type EnvironmentPresentationByMode,
  type EnvironmentPresentationState,
  type EnvironmentSectionDescriptor,
  type EnvironmentSectionId,
  type EnvironmentTabPresentation,
  type FirstRunOnboardingStatus,
  type HomeSections,
  type HostId,
  type LayoutNodeId,
  type PaneId,
  type RememberedBrowserTransfer,
  type RememberedComputerUseApp,
  type RememberedDesktopFileTransfer,
  type ShellSettings,
  type SplitRatio,
  type StowedWorkspaceLayout,
  type WindowId,
  type WindowWorkspace,
  type WorkspaceContextKey,
  type WorkspaceLayoutNode,
  type WorkspaceOperation,
  type WorkspacePane,
  type WorkspaceSurfaceCatalog,
  type WorkspaceSurfaceDescriptor,
  type WorkspaceTab,
  type WorkspaceTabId,
} from "@octant/contracts/shell";
import { DEFAULT_BROWSER_CAPTURES_PER_THREAD } from "@octant/contracts/browser-capture";
import {
  DEFAULT_RUNTIME_TURNS_PER_TURN,
  DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
} from "@octant/contracts/thread-tool-steps";
import { DEFAULT_SIDEBAR_BACKGROUND } from "@octant/contracts/theme";
import { DEFAULT_AVATAR_ACCENT, DEFAULT_USER_AVATAR } from "@octant/contracts/user-profile";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectId } from "@octant/contracts/projects";
import type { ThreadId, CheckoutEnvironmentObservation } from "@octant/contracts";
import { browserProfileKey, resolveRememberedBrowserProfileSites } from "./browserProfilePolicy";
import { trimTrailingSlashes } from "./trimTrailing";
import { resolveAvailableMode } from "./modePolicy";
import { DEFAULT_SETTLE_AFTER_INACTIVE_DAYS } from "./threadCompletionPolicy";
import { NEW_THREAD_TITLE } from "./threadScopeLabels";

export const MAX_LAYOUT_DEPTH = 6;
export const MAX_WORKSPACE_PANES = 8;

export type ShellPolicyRejectionCode =
  | "cross-context"
  | "duplicate-id"
  | "invalid-active-pane"
  | "invalid-settings"
  | "invalid-focus"
  | "invalid-layout"
  | "limit-exceeded"
  | "missing-node"
  | "missing-pane"
  | "redundant-split";

export class ShellPolicyRejected extends Error {
  override readonly name = "ShellPolicyRejected";

  constructor(
    readonly code: ShellPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

const DEFAULT_IDS = {
  [THREAD_ROUTE.text]: {
    nodeId: decodeLayoutNodeId("01000000-0000-4000-8000-000000000001"),
    paneId: decodePaneId("01000000-0000-4000-8000-000000000002"),
    tabId: decodeWorkspaceTabId("01000000-0000-4000-8000-000000000003"),
  },
  [THREAD_ROUTE.folder]: {
    nodeId: decodeLayoutNodeId("02000000-0000-4000-8000-000000000001"),
    paneId: decodePaneId("02000000-0000-4000-8000-000000000002"),
    tabId: decodeWorkspaceTabId("02000000-0000-4000-8000-000000000003"),
  },
  [THREAD_ROUTE.checkout]: {
    nodeId: decodeLayoutNodeId("03000000-0000-4000-8000-000000000001"),
    paneId: decodePaneId("03000000-0000-4000-8000-000000000002"),
    tabId: decodeWorkspaceTabId("03000000-0000-4000-8000-000000000003"),
  },
} as const;

export function defaultContextKey(mode: ThreadRoute): WorkspaceContextKey {
  return {
    host: LOCAL_HOST_ID,
    mode,
    projectId: null,
    boundRoot: null,
  };
}

export function contextKeyForProject(
  mode: ThreadRoute,
  host: HostId,
  projectId: ProjectId,
  boundRoot: string | null,
): WorkspaceContextKey {
  return { host, mode, projectId, boundRoot };
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function reject(code: ShellPolicyRejectionCode, message: string): never {
  throw new ShellPolicyRejected(code, message);
}

function defaultLayout(mode: ThreadRoute): WorkspacePane {
  const ids = DEFAULT_IDS[mode];
  return {
    kind: "pane",
    nodeId: ids.nodeId,
    paneId: ids.paneId,
    surface: workspaceWelcomeSurface(mode, ids.tabId),
  };
}

/**
 * The welcome surface a pane falls back to. Restore renders this in place of a
 * surface that no longer resolves, reusing the old surface's id so the pane
 * keeps a stable identity instead of presenting a dead view with a Retry.
 */
export function workspaceWelcomeSurface(mode: ThreadRoute, id: WorkspaceTabId): WorkspaceTab {
  return { kind: "welcome", id, mode, title: NEW_THREAD_TITLE };
}

export { workspaceWelcomeTitle } from "./workspaceTitleMigration";

/**
 * Whether replies in this mode predict the person's next message. Absent
 * settings mean on everywhere, so an install that never opened the setting
 * keeps the composer's Tab suggestion in every mode.
 */
export function nextMessageSuggestionsOn(
  settings:
    | { readonly nextMessageSuggestions?: ShellSettings["nextMessageSuggestions"] | undefined }
    | undefined,
  mode: ThreadRoute,
): boolean {
  const setting = settings?.nextMessageSuggestions;
  if (setting === undefined) return true;
  return setting.enabled && setting.modes.includes(mode);
}

export function defaultShellSettings(): ShellSettings {
  return {
    textThreadsEnabled: true,
    folderThreadsEnabled: true,
    // Wide enough for a thread's title to be read rather than guessed: at 232px
    // a two-line row showed about twenty characters of it.
    sidebarWidth: 280,
    // Wide enough for a Browser page to lay out as a desktop site and for the
    // dock's tabs to carry their names; 420px showed a phone layout.
    contextSidebarWidth: 640,
    lastContextSurface: null,
    sidebarMaterial: "system",
    workspaceMaterial: "opaque",
    modeSwitcherPresentation: "buttons",
    projectViewSwitcherPresentation: "inline",
    sidebarBackground: DEFAULT_SIDEBAR_BACKGROUND,
    sidebarDestinations: { order: [], visibility: [] },
    sidebarPinnedProjects: [],
    sidebarMoreEnabled: true,
    sidebarCountTiles: true,
    threadFoldersEnabled: false,
    threadFoldersAgentProposalsEnabled: true,
    threadFoldersAutoFileEnabled: false,
    spendCeilingShown: false,
    sidebarSearchPresentation: "icon",
    sidebarUsagePresentation: "ring",
    sidebarCollapsedPresentation: "always",
    environmentPresentationByMode: defaultEnvironmentPresentationByMode(),
    firstRunOnboarding: "pending",
    // Off by default: an unrecorded preference decodes to no update traffic.
    automaticUpdateChecks: false,
    quitShortcutNeedsSecondPress: true,
    computerUse: { enabled: true, automaticUpdates: true },
    marketplaceFetchesEnabled: true,
    completedThreadArchiveAfterDays: DEFAULT_COMPLETED_THREAD_ARCHIVE_AFTER_DAYS,
    putAwayThreadsWhenDone: true,
    threadSettleRules: { afterInactiveDays: DEFAULT_SETTLE_AFTER_INACTIVE_DAYS },
    autoCompactOctantWindowPercent: DEFAULT_AUTO_COMPACT_OCTANT_WINDOW_PERCENT,
    autoCompactRuntimeWindowPercent: null,
    autoCompactIdleMinutes: null,
    autoCompactLimitPercent: null,
    stalledTurnLimitMinutes: DEFAULT_STALLED_TURN_LIMIT_MINUTES,
    fullAccessStalledTurnLimitMinutes: null,
    providerToolCallPauseLimitMinutes: DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES,
    backgroundSessionIdleLimitMinutes: DEFAULT_BACKGROUND_SESSION_IDLE_LIMIT_MINUTES,
    providerTelemetry: false,
    providerSelfUpdate: false,
    providerCredentialPassThrough: {},
    threadWakeupsWaitingLimit: DEFAULT_THREAD_WAKEUPS_WAITING,
    threadWakeupsRunMissedOnReturn: true,
    messageWakesPerHour: DEFAULT_COORDINATOR_WAKES_PER_HOUR,
    messageWakeRounds: DEFAULT_COORDINATOR_ROUNDS,
    coordinatorsPerProject: MAX_COORDINATORS_PER_PROJECT,
    pullRequestWatchWakeLimit: CODE_PROJECT_PULL_REQUEST_WATCH_MAX_WAKES,
    pullRequestWatchDays: CODE_PROJECT_PULL_REQUEST_WATCH_LIFETIME_DAYS,
    autoFixAttemptsPerFailure: CODE_PROJECT_PULL_REQUEST_AUTO_FIX_MAX_ATTEMPTS,
    threadMessagesPerTurn: DEFAULT_THREAD_MESSAGES_PER_TURN,
    siblingThreadReadsPerTurn: DEFAULT_SIBLING_THREAD_READS_PER_TURN,
    siblingThreadWaitsPerTurn: DEFAULT_SIBLING_THREAD_WAITS_PER_TURN,
    browserWaitLimitMinutes: DEFAULT_BROWSER_WAIT_LIMIT_MINUTES,
    browserRecordingFrameRate: DEFAULT_BROWSER_RECORDING_FRAME_RATE,
    browserRecordingSizeLimitMegabytes: DEFAULT_BROWSER_RECORDING_SIZE_LIMIT_MEGABYTES,
    pickComponentPropertyReads: DEFAULT_PICK_COMPONENT_PROPERTY_READS,
    pickComponentDepth: DEFAULT_PICK_COMPONENT_DEPTH,
    childRunWaitLimitSeconds: DEFAULT_CHILD_RUN_WAIT_LIMIT_SECONDS,
    siblingThreadWaitLimitSeconds: DEFAULT_SIBLING_THREAD_WAIT_LIMIT_SECONDS,
    shieldDenialsInARow: DEFAULT_SHIELD_DENIALS_IN_A_ROW,
    shieldDenialsPerThread: DEFAULT_SHIELD_DENIALS_PER_THREAD,
    followUpLatenessLimitHours: DEFAULT_FOLLOW_UP_LATENESS_LIMIT_HOURS,
    toolingCommandConfirmMinutes: DEFAULT_TOOLING_COMMAND_CONFIRM_MINUTES,
    browserPageToolsEnabled: false,
    cloudMachineProvisioningEnabled: false,
    botsEnabled: false,
    workflowsEnabled: false,
    workflowRunsActiveLimit: DEFAULT_WORKFLOW_RUNS_ACTIVE,
    workflowStepsPerRunLimit: DEFAULT_WORKFLOW_STEPS_PER_RUN,
    workflowAgentTurnsPerRunLimit: DEFAULT_WORKFLOW_AGENT_TURNS_PER_RUN,
    workflowScriptSeconds: DEFAULT_WORKFLOW_SCRIPT_SECONDS,
    agentRoutinesStartActiveAtFullAccess: true,
    agentInThreadRoutinesWaitForCard: false,
    openInApplications: [...DEFAULT_OPEN_IN_APPLICATIONS],
    transcriptTextSize: "medium",
    transcriptWidth: "medium",
    usageBars: "smooth",
    replyDetail: "low",
    threadReplyDetail: [],
    showThreadProviderIcons: true,
    showThreadStats: true,
    homeCards: { order: [], visibility: [] },
    sidebarRowProperties: {
      projects: { ...DEFAULT_SIDEBAR_ROW_PROPERTIES.projects },
      activity: { ...DEFAULT_SIDEBAR_ROW_PROPERTIES.activity },
    },
    navigatorAssistant: {},
    voice: {},
    imageGeneration: { customSources: [] },
    videoGeneration: {},
    userProfile: { accent: DEFAULT_AVATAR_ACCENT, avatar: DEFAULT_USER_AVATAR },
    standaloneSkillActivations: {},
    skillFolders: { providers: [], folders: [] },
    rememberedBrowserOrigins: [],
    rememberedBrowserProfileSites: [],
    agentBrowserDownloads: false,
    browserCapturesPerThread: DEFAULT_BROWSER_CAPTURES_PER_THREAD,
    keepToolCallRecords: true,
    toolStepsPerTurn: DEFAULT_THREAD_TOOL_STEPS_PER_TURN,
    fullAccessToolStepsPerTurn: 0,
    runtimeTurnsPerTurn: DEFAULT_RUNTIME_TURNS_PER_TURN,
    browserTransferFileLimitMegabytes: DEFAULT_BROWSER_TRANSFER_FILE_LIMIT_MEGABYTES,
    browserHeldDownloadLimit: MAX_BROWSER_HELD_DOWNLOADS,
    browserUploadFileCountLimit: MAX_BROWSER_UPLOAD_FILES,
    rememberedBrowserTransfers: [],
    rememberedComputerUseApps: [],
    rememberedDesktopFileTransfers: [],
    persistentBrowserOwner: false,
    pairedDeviceLifetime: DEFAULT_PAIRED_DEVICE_LIFETIME,
  };
}

export function defaultEnvironmentPresentationByMode(): EnvironmentPresentationByMode {
  return { ...DEFAULT_ENVIRONMENT_PRESENTATION_BY_MODE };
}

export function defaultEnvironmentPresentationState(): EnvironmentPresentationState {
  return { byTab: [], byMode: defaultEnvironmentPresentationByMode() };
}

export type EnvironmentPresentationInput = EnvironmentTabPresentation;

export function replaceEnvironmentPresentation(
  state: EnvironmentPresentationState,
  entry: EnvironmentPresentationInput,
): EnvironmentPresentationState {
  const without = state.byTab.filter((existing) => existing.tabId !== entry.tabId);
  const next: EnvironmentTabPresentation = {
    tabId: entry.tabId,
    presentation: entry.presentation,
  };
  return { ...state, byTab: [...without, next] };
}

export function removeEnvironmentPresentation(
  state: EnvironmentPresentationState,
  tabId: WorkspaceTabId,
): EnvironmentPresentationState {
  return { ...state, byTab: state.byTab.filter((entry) => entry.tabId !== tabId) };
}

export function normalizeEnvironmentPresentationState(
  state: EnvironmentPresentationState,
): EnvironmentPresentationState {
  const seen = new Set<WorkspaceTabId>();
  const byTab: EnvironmentTabPresentation[] = [];
  for (const entry of state.byTab) {
    if (seen.has(entry.tabId)) continue;
    seen.add(entry.tabId);
    byTab.push({ tabId: entry.tabId, presentation: entry.presentation });
  }
  return { byTab, byMode: state.byMode };
}

export interface EnvironmentSectionCapabilities {
  readonly hasBoundRoot: boolean;
  readonly hasGitCheckout?: boolean;
  readonly hasAuthoritativeContext?: boolean;
  readonly hasProjectMemory?: boolean;
}

export function filterEnvironmentSections(
  mode: ThreadRoute,
  capabilities: EnvironmentSectionCapabilities,
): ReadonlyArray<EnvironmentSectionDescriptor> {
  if (mode === THREAD_ROUTE.text) {
    const hasAuthoritativeContext = capabilities.hasAuthoritativeContext ?? true;
    const hasProjectMemory = capabilities.hasProjectMemory ?? true;
    const contextUnavailableReason = "Thread context is unavailable.";
    return [
      section(
        "project-context",
        "Project context",
        hasAuthoritativeContext,
        contextUnavailableReason,
      ),
      section(
        "memory",
        "Memory",
        hasAuthoritativeContext && hasProjectMemory,
        hasAuthoritativeContext
          ? "File this thread in a Project to use shared memory."
          : contextUnavailableReason,
      ),
      section("attachments", "Attachments", hasAuthoritativeContext, contextUnavailableReason),
      section("sources", "Sources", hasAuthoritativeContext, contextUnavailableReason),
      section("recap", "Recap", hasAuthoritativeContext, contextUnavailableReason),
    ];
  }
  if (mode === THREAD_ROUTE.folder) {
    return [
      section(
        "confined-root",
        "Confined root",
        capabilities.hasBoundRoot,
        "Open a folder Project to view the confined root.",
      ),
      section(
        "artifacts",
        "Artifacts",
        capabilities.hasBoundRoot,
        "Open a folder Project to view artifacts.",
      ),
      section(
        "approvals",
        "Approvals",
        capabilities.hasBoundRoot,
        "Open a folder Project to view approvals.",
      ),
      section("sources", "Sources", true),
      section("recap", "Recap", true),
    ];
  }
  const hasGitCheckout = capabilities.hasBoundRoot && capabilities.hasGitCheckout !== false;
  return [
    section("git", "Git", hasGitCheckout, "Open a repository Project to view Git facts."),
    section("changes", "Changes", hasGitCheckout, "Open a repository Project to view changes."),
    section(
      "checkout",
      "Checkout",
      hasGitCheckout,
      "Open a repository Project to view the checkout.",
    ),
    section("branch", "Branch", hasGitCheckout, "Open a repository Project to view the branch."),
    section(
      "commit-readiness",
      "Commit readiness",
      hasGitCheckout,
      "Open a repository Project to view commit readiness.",
    ),
    section(
      "local-servers",
      "Local servers",
      capabilities.hasBoundRoot,
      "Open a repository Project to view local servers.",
    ),
    section(
      "repository",
      "Repository",
      hasGitCheckout,
      "Open a repository Project to view the repository.",
    ),
    section(
      "editor-handoff",
      "Editor handoff",
      capabilities.hasBoundRoot,
      "Open a repository Project to view editor handoff.",
    ),
    section("notepad", "Notepad", true),
    section("project-instructions", "Project instructions", true),
    section("browser-sessions", "Browser sessions", true),
    section("sources", "Sources", true),
    section("recap", "Recap", true),
  ];
}

function section(
  id: EnvironmentSectionId,
  label: string,
  available: boolean,
  unavailableReason?: string,
): EnvironmentSectionDescriptor {
  return available
    ? { id, label, available: true }
    : { id, label, available: false, unavailableReason };
}

export function buildCompactIdentity(input: {
  readonly host: HostId;
  readonly label: string;
  readonly detail: string;
  readonly status: EnvironmentCompactIdentity["status"];
}): EnvironmentCompactIdentity {
  return { host: input.host, label: input.label, detail: input.detail, status: input.status };
}

export type FolderlessThreadEnvironmentControllerStatus =
  | "loading"
  | "ready"
  | "disconnected"
  | "conflict-reload";

export interface FolderlessThreadEnvironmentProjectionInput {
  readonly controllerStatus: FolderlessThreadEnvironmentControllerStatus;
  readonly hasAuthoritativeThread: boolean;
  readonly projectName?: string;
  readonly threadHasProject: boolean;
}

export interface FolderlessThreadEnvironmentProjection {
  readonly identity: EnvironmentCompactIdentity;
  readonly sections: ReadonlyArray<EnvironmentSectionDescriptor>;
}

/**
 * Project authoritative text thread context into the thread-local Environment.
 * Chat never gains filesystem, Git, terminal, artifact, or approval authority.
 * A missing referenced Project fails closed; an unfiled thread remains an
 * explicit virtual context without Project-scoped memory.
 */
export function deriveFolderlessThreadEnvironmentProjection(
  input: FolderlessThreadEnvironmentProjectionInput,
): FolderlessThreadEnvironmentProjection {
  const identity = deriveFolderlessThreadEnvironmentIdentity(input);
  const hasAuthoritativeContext = identity.status === "available";
  return {
    identity,
    sections: filterEnvironmentSections(THREAD_ROUTE.text, {
      hasBoundRoot: false,
      hasAuthoritativeContext,
      hasProjectMemory:
        hasAuthoritativeContext && input.threadHasProject && input.projectName !== undefined,
    }),
  };
}

function deriveFolderlessThreadEnvironmentIdentity(
  input: FolderlessThreadEnvironmentProjectionInput,
): EnvironmentCompactIdentity {
  if (input.controllerStatus === "disconnected") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: input.projectName ?? "Thread",
      detail: "Reconnecting",
      status: "disconnected",
    });
  }
  if (input.controllerStatus === "loading") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: "Thread",
      detail: "Loading context",
      status: "recovery",
    });
  }
  if (input.controllerStatus === "conflict-reload") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: input.projectName ?? "Thread",
      detail: "Refreshing context",
      status: "recovery",
    });
  }
  if (!input.hasAuthoritativeThread) {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: "Thread",
      detail: "Context unavailable",
      status: "unavailable",
    });
  }
  if (input.threadHasProject && input.projectName === undefined) {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: "Thread",
      detail: "Project unavailable",
      status: "unavailable",
    });
  }
  if (input.projectName !== undefined) {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: input.projectName,
      detail: "No folder",
      status: "available",
    });
  }
  return buildCompactIdentity({
    host: LOCAL_HOST_ID,
    label: "No Project",
    detail: "No folder",
    status: "available",
  });
}

/**
 * Controller status for a thread environment, mirroring the renderer-side
 * `useCheckoutEnvironmentController` status without coupling the pure domain layer
 * to React. The domain only needs to know whether facts are loading, ready,
 * unreachable, or idle (no project bound).
 */
export type CheckoutEnvironmentControllerStatus = "idle" | "loading" | "ready" | "error";

export interface CheckoutEnvironmentProjectionInput {
  readonly observation: CheckoutEnvironmentObservation | undefined;
  readonly projectName: string;
  readonly controllerStatus: CheckoutEnvironmentControllerStatus;
}

export interface CheckoutEnvironmentProjection {
  readonly identity: EnvironmentCompactIdentity;
  readonly sections: ReadonlyArray<EnvironmentSectionDescriptor>;
  readonly verifiedPlainFolder: boolean;
}

/**
 * Project an authoritative {@link CheckoutEnvironmentObservation} into the compact
 * identity and capability-valid Code sections consumed by the thread
 * Environment panel. The identity follows the authoritative thread
 * environment/worktree: `local` host (Code is local-only for now), the project
 * name as the label, and the branch/worktree as the detail. Status maps from
 * the controller + observation so unavailable, stale, disconnected, and
 * recovery states stay distinguishable in the compact control.
 */
export function deriveCheckoutEnvironmentProjection(
  input: CheckoutEnvironmentProjectionInput,
): CheckoutEnvironmentProjection {
  const identity = deriveCheckoutEnvironmentIdentity(input);
  const hasGitCheckout = input.observation?.status === "ready";
  const verifiedPlainFolder =
    input.observation?.status === "unavailable" && input.observation.verifiedPlainFolder === true;
  const sections = filterEnvironmentSections(THREAD_ROUTE.checkout, {
    hasBoundRoot: hasGitCheckout || verifiedPlainFolder,
    hasGitCheckout,
  });
  return { identity, sections, verifiedPlainFolder };
}

export interface FolderEnvironmentProjectionInput {
  readonly projectName: string;
  readonly boundRoot?: string;
}

export interface FolderEnvironmentProjection {
  readonly identity: EnvironmentCompactIdentity;
  readonly sections: ReadonlyArray<EnvironmentSectionDescriptor>;
}

/**
 * Project a folder Project binding into a compact identity and capability-valid
 * Environment sections. Artifact and approval bodies remain gated by their
 * owning contracts; this projection only exposes the confined root.
 */
export function deriveFolderEnvironmentProjection(
  input: FolderEnvironmentProjectionInput,
): FolderEnvironmentProjection {
  const boundRoot = input.boundRoot?.trim();
  const hasBoundRoot = boundRoot !== undefined && boundRoot.length > 0;
  const sections = filterEnvironmentSections(THREAD_ROUTE.folder, { hasBoundRoot });
  if (!hasBoundRoot || boundRoot === undefined) {
    return {
      identity: buildCompactIdentity({
        host: LOCAL_HOST_ID,
        label: input.projectName,
        detail: "No folder Project",
        status: "unavailable",
      }),
      sections,
    };
  }
  return {
    identity: buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: input.projectName,
      detail: confinedRootDetail(boundRoot),
      status: "available",
    }),
    sections,
  };
}

function confinedRootDetail(boundRoot: string): string {
  const trimmed = trimTrailingSlashes(boundRoot);
  const segments = trimmed.split("/").filter((segment) => segment.length > 0);
  return segments.at(-1) ?? trimmed;
}

function deriveCheckoutEnvironmentIdentity(
  input: CheckoutEnvironmentProjectionInput,
): EnvironmentCompactIdentity {
  const { controllerStatus, observation, projectName } = input;
  if (controllerStatus === "loading") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: projectName,
      detail: "Loading environment",
      status: "recovery",
    });
  }
  if (controllerStatus === "error") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: projectName,
      detail: "Reconnecting",
      status: "disconnected",
    });
  }
  if (controllerStatus === "idle" || observation === undefined) {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: projectName,
      detail: "No Project",
      status: "unavailable",
    });
  }
  if (observation.status === "unavailable") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: projectName,
      detail: observation.verifiedPlainFolder ? "Plain folder" : "Environment unavailable",
      status: observation.verifiedPlainFolder ? "available" : "unavailable",
    });
  }
  if (observation.status === "failed") {
    return buildCompactIdentity({
      host: LOCAL_HOST_ID,
      label: projectName,
      detail: "Environment inspection failed",
      status: "recovery",
    });
  }
  return buildCompactIdentity({
    host: LOCAL_HOST_ID,
    label: projectName,
    detail: checkoutEnvironmentDetail(observation),
    status: "available",
  });
}

function checkoutEnvironmentDetail(
  observation: Extract<CheckoutEnvironmentObservation, { status: "ready" }>,
): string {
  if (observation.branch.kind === "detached") {
    return `detached ${observation.branch.oid.slice(0, 12)}`;
  }
  return observation.branch.name;
}

export function defaultWindowWorkspace(windowId: WindowId): WindowWorkspace {
  return {
    windowId,
    activeMode: THREAD_ROUTE.text,
    layouts: {
      [THREAD_ROUTE.text]: defaultLayout(THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: defaultLayout(THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: defaultLayout(THREAD_ROUTE.checkout),
    },
    activePaneIds: {
      [THREAD_ROUTE.text]: DEFAULT_IDS[THREAD_ROUTE.text].paneId,
      [THREAD_ROUTE.folder]: DEFAULT_IDS[THREAD_ROUTE.folder].paneId,
      [THREAD_ROUTE.checkout]: DEFAULT_IDS[THREAD_ROUTE.checkout].paneId,
    },
    contextByMode: {
      [THREAD_ROUTE.text]: defaultContextKey(THREAD_ROUTE.text),
      [THREAD_ROUTE.folder]: defaultContextKey(THREAD_ROUTE.folder),
      [THREAD_ROUTE.checkout]: defaultContextKey(THREAD_ROUTE.checkout),
    },
    stowedLayouts: [],
    version: 0 as WindowWorkspace["version"],
  };
}

/**
 * Resolve the host's first-run onboarding state for a settings replacement.
 *
 * Onboarding is a one-way host fact: a renderer may report that the walkthrough
 * finished or was skipped, but it can never reopen it. Enforcing the transition
 * beside the rest of the settings policy means a replayed or forged settings
 * document cannot make first run reappear on the next launch, and cannot
 * un-resolve a host that has already answered.
 */
export function resolveFirstRunOnboarding(
  current: FirstRunOnboardingStatus,
  requested: FirstRunOnboardingStatus,
): FirstRunOnboardingStatus {
  return current === "pending" ? requested : current;
}

function resolveRememberedBrowserOrigins(
  current: ReadonlyArray<string>,
  replacement: ReadonlyArray<string> | undefined,
): ReadonlyArray<string> {
  if (replacement === undefined) return current;
  const added = replacement.find((origin) => !current.includes(origin));
  if (added !== undefined) {
    reject(
      "invalid-settings",
      "Remembered browser origins can only be added by the approval decision.",
    );
  }
  return replacement;
}

/**
 * Home's sections after a replacement. One without them keeps the stored ones,
 * and a main placement that says no width keeps the one stored for the same
 * section: a client built before widths writes the order without them. Side
 * placements have no width to keep.
 */
function replacedHomeSections(
  stored: HomeSections | null,
  written: HomeSections | null | undefined,
): HomeSections | null {
  if (written === undefined) return stored;
  if (written === null || stored === null) return written;
  const widths = new Map(stored.map(({ id, width }) => [id, width]));
  return written.map((section) => {
    const width = section.width ?? widths.get(section.id);
    return section.column === "side" || width === undefined ? section : { ...section, width };
  });
}

export function replaceShellSettings(
  current: ShellSettings,
  replacement: ShellSettings,
): ShellSettings {
  const { avatar, avatarColor } = current.navigatorAssistant;
  const navigator = replacement.navigatorAssistant;
  return {
    ...replacement,
    // Older clients may omit either choice when saving the model. A reset
    // writes null for just the choice the person cleared.
    navigatorAssistant: {
      ...navigator,
      ...(navigator.avatar === undefined && avatar !== undefined ? { avatar } : {}),
      ...(navigator.avatarColor === undefined && avatarColor !== undefined ? { avatarColor } : {}),
    },
    ...(replacement.threadTitles === undefined && current.threadTitles !== undefined
      ? { threadTitles: current.threadTitles }
      : {}),
    ...(replacement.sidebarRowLayouts === undefined && current.sidebarRowLayouts !== undefined
      ? { sidebarRowLayouts: current.sidebarRowLayouts }
      : {}),
    ...(replacement.mobileThreadViews === undefined && current.mobileThreadViews !== undefined
      ? { mobileThreadViews: current.mobileThreadViews }
      : {}),
    // A client older than the harness's switch must not turn the harness off
    // or put its limits back by saving something else.
    ...(replacement.octantHarness === undefined && current.octantHarness !== undefined
      ? { octantHarness: current.octantHarness }
      : {}),
    ...(replacement.sidebarListHeadings === undefined && current.sidebarListHeadings !== undefined
      ? { sidebarListHeadings: current.sidebarListHeadings }
      : {}),
    // An older client replacing the whole document writes order and
    // visibility but no activity section; dropping the stored choices would
    // silently reset pins the person made on a newer client.
    // The same holds for Home's sections, and for the board they came from.
    // Only an absent one keeps what is stored: Reset writes null, and a Reset
    // read as absent would do nothing.
    // A stale renderer bundle decodes without the settle rules and posts the
    // whole document back; dropping them would silently re-enable a merge
    // settle the person turned off.
    ...(replacement.threadSettleRules === undefined && current.threadSettleRules !== undefined
      ? { threadSettleRules: current.threadSettleRules }
      : {}),
    // An older window must not turn history reads back on. An explicit empty list does.
    ...(replacement.disabledUsageHistoryDrivers === undefined &&
    current.disabledUsageHistoryDrivers !== undefined
      ? { disabledUsageHistoryDrivers: current.disabledUsageHistoryDrivers }
      : {}),
    homeCards: {
      ...replacement.homeCards,
      ...(replacement.homeCards.activity !== undefined || current.homeCards.activity === undefined
        ? {}
        : { activity: current.homeCards.activity }),
      ...(replacement.homeCards.board !== undefined || current.homeCards.board === undefined
        ? {}
        : { board: current.homeCards.board }),
      ...(current.homeCards.sections === undefined
        ? {}
        : {
            sections: replacedHomeSections(
              current.homeCards.sections,
              replacement.homeCards.sections,
            ),
          }),
      ...(replacement.homeCards.customWidgets !== undefined ||
      current.homeCards.customWidgets === undefined
        ? {}
        : { customWidgets: current.homeCards.customWidgets }),
    },
    firstRunOnboarding: resolveFirstRunOnboarding(
      current.firstRunOnboarding,
      replacement.firstRunOnboarding,
    ),
    sidebarWidth: clamp(
      replacement.sidebarWidth,
      MIN_SIDEBAR_WIDTH,
      MAX_SIDEBAR_WIDTH,
    ) as ShellSettings["sidebarWidth"],
    contextSidebarWidth: clamp(
      replacement.contextSidebarWidth,
      MIN_CONTEXT_SIDEBAR_WIDTH,
      MAX_CONTEXT_SIDEBAR_WIDTH,
    ) as ShellSettings["contextSidebarWidth"],
    standaloneSkillActivations:
      replacement.standaloneSkillActivations ?? current.standaloneSkillActivations,
    // Remembered browser grants grow only through the approval decision path —
    // a replacement may revoke entries but a settings client cannot grant itself
    // an origin the prompt never showed.
    rememberedBrowserOrigins: resolveRememberedBrowserOrigins(
      current.rememberedBrowserOrigins,
      replacement.rememberedBrowserOrigins,
    ),
    rememberedBrowserProfileSites: resolveProfileSites(
      current.rememberedBrowserProfileSites,
      replacement.rememberedBrowserProfileSites,
    ),
    rememberedBrowserTransfers: resolveRememberedBrowserTransfers(
      current.rememberedBrowserTransfers,
      replacement.rememberedBrowserTransfers,
    ),
    rememberedComputerUseApps: resolveRememberedComputerUseApps(
      current.rememberedComputerUseApps,
      replacement.rememberedComputerUseApps,
    ),
    rememberedDesktopFileTransfers: resolveRememberedDesktopFileTransfers(
      current.rememberedDesktopFileTransfers,
      replacement.rememberedDesktopFileTransfers,
    ),
  };
}

/**
 * The page a remembered transfer answer is for: one stored profile, Private
 * pages, or `any` for an answer remembered before the page was recorded.
 */
function rememberedTransferPage(transfer: RememberedBrowserTransfer): string {
  if (transfer.profile !== undefined) return browserProfileKey(transfer.profile);
  return transfer.privatePage === true ? "private" : "any";
}

function sameTransferRoute(a: RememberedBrowserTransfer, b: RememberedBrowserTransfer): boolean {
  return (
    a.direction === b.direction && a.origin === b.origin && a.workspaceRoot === b.workspaceRoot
  );
}

/**
 * Whether an "Always allow" answer covers this direction, site, workspace
 * and page. The page is part of it because a site's signed-in session
 * differs by profile: an answer about files sent from a Private page says
 * nothing about the same site signed in as the person. `transfer` names the
 * page the transfer happens on: its profile, or `privatePage`.
 *
 * An answer remembered before the page was recorded covered the site and the
 * folder on every page, and keeps covering that (maintainer decision,
 * 2026-11-13): it grants nothing the person had not already been given.
 */
export function browserTransferRemembered(
  remembered: ReadonlyArray<RememberedBrowserTransfer>,
  transfer: RememberedBrowserTransfer,
): boolean {
  return remembered.some(
    (entry) =>
      sameTransferRoute(entry, transfer) &&
      (rememberedTransferPage(entry) === "any" ||
        rememberedTransferPage(entry) === rememberedTransferPage(transfer)),
  );
}

function resolveRememberedBrowserTransfers(
  current: ReadonlyArray<RememberedBrowserTransfer>,
  replacement: ReadonlyArray<RememberedBrowserTransfer> | undefined,
): ReadonlyArray<RememberedBrowserTransfer> {
  if (replacement === undefined) return current;
  // Exactly an entry that is stored, never one a stored entry merely
  // covers: a replacement could otherwise swap an answer for one profile
  // for an answer for every page.
  if (
    replacement.some(
      (entry) =>
        !current.some(
          (stored) =>
            sameTransferRoute(stored, entry) &&
            rememberedTransferPage(stored) === rememberedTransferPage(entry),
        ),
    )
  ) {
    reject(
      "invalid-settings",
      "Remembered Browser uploads and downloads can only be added by the approval decision.",
    );
  }
  return replacement;
}

function resolveRememberedComputerUseApps(
  current: ReadonlyArray<RememberedComputerUseApp>,
  replacement: ReadonlyArray<RememberedComputerUseApp> | undefined,
): ReadonlyArray<RememberedComputerUseApp> {
  if (replacement === undefined) return current;
  const seen = new Set<string>();
  for (const entry of replacement) {
    const key = `${String(entry.projectId)}\0${entry.appId}`;
    if (seen.has(key)) {
      reject(
        "invalid-settings",
        "Remembered Computer use approvals cannot contain duplicate entries.",
      );
    }
    seen.add(key);
    const stored = current.find(
      (candidate) =>
        String(candidate.projectId) === String(entry.projectId) && candidate.appId === entry.appId,
    );
    if (
      stored === undefined ||
      stored.grantedAt !== entry.grantedAt ||
      JSON.stringify(stored.grantedBy) !== JSON.stringify(entry.grantedBy)
    ) {
      reject(
        "invalid-settings",
        "Remembered Computer use approvals can only be added by the approval decision.",
      );
    }
  }
  return replacement;
}

/**
 * A replacement may forget remembered sent-file answers, never add one: an
 * entry is kept only exactly as the approval decision stored it.
 */
function resolveRememberedDesktopFileTransfers(
  current: ReadonlyArray<RememberedDesktopFileTransfer>,
  replacement: ReadonlyArray<RememberedDesktopFileTransfer> | undefined,
): ReadonlyArray<RememberedDesktopFileTransfer> {
  if (replacement === undefined) return current;
  const seen = new Set<string>();
  for (const entry of replacement) {
    const key = String(entry.projectId);
    const stored = current.find((candidate) => String(candidate.projectId) === key);
    if (
      seen.has(key) ||
      stored === undefined ||
      stored.grantedAt !== entry.grantedAt ||
      JSON.stringify(stored.grantedBy) !== JSON.stringify(entry.grantedBy)
    ) {
      reject(
        "invalid-settings",
        "Remembered desktop file answers can only be added by the approval decision.",
      );
    }
    seen.add(key);
  }
  return replacement;
}

function resolveProfileSites(
  current: ShellSettings["rememberedBrowserProfileSites"],
  replacement: ShellSettings["rememberedBrowserProfileSites"] | undefined,
): ShellSettings["rememberedBrowserProfileSites"] {
  const resolved = resolveRememberedBrowserProfileSites(current, replacement);
  if (resolved.kind === "rejected") {
    reject(
      "invalid-settings",
      "Remembered signed-in sites can only be added by the approval decision.",
    );
  }
  return resolved.sites;
}

interface LayoutStats {
  readonly panes: number;
  readonly paneIds: ReadonlySet<PaneId>;
}

function validateLayout(
  mode: ThreadRoute,
  context: WorkspaceContextKey,
  layout: WorkspaceLayoutNode,
  seenNodeIds: Set<LayoutNodeId>,
  seenPaneIds: Set<PaneId>,
  seenTabIds: Set<WorkspaceTabId>,
  depth = 1,
): LayoutStats {
  if (depth > MAX_LAYOUT_DEPTH) {
    reject("limit-exceeded", `layout depth exceeds ${MAX_LAYOUT_DEPTH}`);
  }
  if (seenNodeIds.has(layout.nodeId)) reject("duplicate-id", "layout node IDs must be unique");
  seenNodeIds.add(layout.nodeId);

  if (layout.kind === "split") {
    if (
      !Number.isFinite(layout.ratio) ||
      layout.ratio < MIN_SPLIT_RATIO ||
      layout.ratio > MAX_SPLIT_RATIO
    ) {
      reject("invalid-layout", "split ratio is outside the supported range");
    }
    const first = validateLayout(
      mode,
      context,
      layout.first,
      seenNodeIds,
      seenPaneIds,
      seenTabIds,
      depth + 1,
    );
    const second = validateLayout(
      mode,
      context,
      layout.second,
      seenNodeIds,
      seenPaneIds,
      seenTabIds,
      depth + 1,
    );
    return {
      panes: first.panes + second.panes,
      paneIds: new Set([...first.paneIds, ...second.paneIds]),
    };
  }

  if (seenPaneIds.has(layout.paneId)) reject("duplicate-id", "pane IDs must be unique");
  seenPaneIds.add(layout.paneId);
  const surface = layout.surface;
  if ("mode" in surface && surface.mode !== mode) {
    reject("invalid-layout", `${surface.kind} surface mode must match the ${mode} layout`);
  }
  const paneContext = layout.context ?? context;
  if (paneContext.host !== context.host) {
    reject("invalid-layout", "a pane's context must name its layout's host");
  }
  validateTabContext(surface, mode, paneContext);
  if (seenTabIds.has(surface.id)) reject("duplicate-id", "workspace surface IDs must be unique");
  seenTabIds.add(surface.id);
  return { panes: 1, paneIds: new Set([layout.paneId]) };
}

function validateTabContext(
  tab: WorkspaceTab,
  mode: ThreadRoute,
  context: WorkspaceContextKey,
): void {
  if (context.mode !== mode) {
    reject("invalid-layout", `workspace context mode must match the ${mode} layout`);
  }
  if (tab.kind === "browser" || tab.kind === "files") {
    if (context.boundRoot === null) {
      reject(
        "invalid-layout",
        `${tab.kind} tabs require a bound Project root in the ${mode} workspace context`,
      );
    }
    return;
  }
  if (tab.kind === "preview") {
    // Preview tabs carry their own opaque Project binding. The one-Project
    // invariant (tab.projectId === context.projectId when a Project is bound)
    // is enforced by resolveWorkspaceContext at the server boundary so a
    // cross-Project open surfaces the cross-context failure instead of being
    // rejected during the renderer's optimistic application. Here we only fail
    // closed when the layout's mode context has no bound Project at all: a
    // preview tab cannot rest in a workspace whose mode has no Project
    // authority, because the host cannot reauthorize it on restore.
    if (context.projectId === null) {
      reject(
        "invalid-layout",
        `preview tabs require a bound Project in the ${mode} workspace context`,
      );
    }
  }
  if (tab.kind === "canvas") {
    // A tab naming no Project shows a Canvas owned by a text thread outside
    // every Project; it rests in Chat whatever Project the context binds,
    // because the Canvas itself has none to match.
    if (tab.projectId === null) {
      if (mode !== THREAD_ROUTE.text) {
        reject("invalid-layout", "an artifact tab naming no Project rests only in the chat layout");
      }
    } else if (context.projectId === null) {
      reject(
        "invalid-layout",
        `artifact tabs require a bound Project in the ${mode} workspace context`,
      );
    }
  }
  // Project-tab context binding is enforced by resolveWorkspaceContext at the
  // server boundary so cross-Project opens can surface the cross-context failure
  // instead of being rejected during the renderer's optimistic application.
}

export function validateWorkspace(workspace: WindowWorkspace): WindowWorkspace {
  const seenNodeIds = new Set<LayoutNodeId>();
  const seenPaneIds = new Set<PaneId>();
  const seenTabIds = new Set<WorkspaceTabId>();
  const activeModePaneIds = new Set<PaneId>();
  let totalPanes = 0;

  for (const mode of THREAD_ROUTES) {
    const context = workspace.contextByMode[mode];
    const stats = validateLayout(
      mode,
      context,
      workspace.layouts[mode],
      seenNodeIds,
      seenPaneIds,
      seenTabIds,
    );
    totalPanes += stats.panes;
    if (mode === workspace.activeMode) {
      for (const paneId of stats.paneIds) activeModePaneIds.add(paneId);
    }
    if (!stats.paneIds.has(workspace.activePaneIds[mode])) {
      reject("invalid-active-pane", `active pane must be reachable in the ${mode} layout`);
    }
  }

  if (totalPanes > MAX_WORKSPACE_PANES) {
    reject("limit-exceeded", `workspace panes exceed ${MAX_WORKSPACE_PANES}`);
  }

  if (workspace.focusedPaneId !== undefined && !activeModePaneIds.has(workspace.focusedPaneId)) {
    reject("invalid-focus", "focused pane must be reachable in the active mode");
  }

  // Stowed layouts are inactive per-Project snapshots: they are validated
  // against their own recorded context with independent identity sets (their
  // surfaces are not part of the active workspace identity space), and they do
  // not count against the active pane limit.
  if (workspace.stowedLayouts.length > MAX_STOWED_WORKSPACE_LAYOUTS) {
    reject("limit-exceeded", `stowed layouts exceed ${MAX_STOWED_WORKSPACE_LAYOUTS}`);
  }
  const seenStowedContexts = new Set<string>();
  for (const stowed of workspace.stowedLayouts) {
    const key = `${stowed.context.host}:${stowed.context.mode}:${String(
      stowed.context.projectId,
    )}:${String(stowed.context.boundRoot)}`;
    if (seenStowedContexts.has(key)) {
      reject("duplicate-id", "stowed layouts must have unique workspace contexts");
    }
    seenStowedContexts.add(key);
    validateLayout(
      stowed.context.mode,
      stowed.context,
      stowed.layout,
      new Set<LayoutNodeId>(),
      new Set<PaneId>(),
      new Set<WorkspaceTabId>(),
    );
    if (findPane(stowed.layout, stowed.activePaneId) === undefined) {
      reject("invalid-active-pane", "stowed active pane must be reachable in its layout");
    }
  }
  return workspace;
}

export function reconcileWorkspaceWithSettings(
  workspace: WindowWorkspace,
  settings: ShellSettings,
): WindowWorkspace {
  validateWorkspace(workspace);
  const activeMode = resolveAvailableMode(workspace.activeMode, settings);
  if (activeMode === workspace.activeMode) return workspace;
  const { focusedPaneId: _focusedPaneId, ...unfocused } = workspace;
  return validateWorkspace({ ...unfocused, activeMode });
}

export interface WorkspaceContextResolves {
  readonly tabContext: (tab: WorkspaceTab) => WorkspaceContextKey | undefined;
  /**
   * Whether a thread tab names a thread that moved to another computer and
   * was erased here, which the host recorded as a departure. Such a tab opens
   * as the thread's tombstone and binds no Project: the thread's record is
   * gone, so it resolves no context and carries no thread authority.
   */
  readonly departedThread?: (tab: WorkspaceTab) => boolean;
}

export class WorkspaceContextRejected extends Error {
  override readonly name = "WorkspaceContextRejected";
  readonly offerNewWindow = true as const;

  constructor(message: string) {
    super(message);
  }
}

function sameProject(left: ProjectId | null, right: ProjectId | null): boolean {
  return left === null ? right === null : right !== null && left === right;
}

function sameWorkspaceContext(left: WorkspaceContextKey, right: WorkspaceContextKey): boolean {
  return (
    left.host === right.host &&
    left.mode === right.mode &&
    sameProject(left.projectId, right.projectId) &&
    left.boundRoot === right.boundRoot
  );
}

function isWelcomeOnlyLayout(layout: WorkspaceLayoutNode): layout is WorkspacePane {
  return layout.kind === "pane" && layout.surface.kind === "welcome";
}

function stowOutgoingLayout(workspace: WindowWorkspace, mode: ThreadRoute): WindowWorkspace {
  const layout = workspace.layouts[mode];
  if (isWelcomeOnlyLayout(layout)) return workspace;
  const context = workspace.contextByMode[mode];
  const entry: StowedWorkspaceLayout = {
    context,
    layout,
    activePaneId: workspace.activePaneIds[mode],
  };
  const rest = workspace.stowedLayouts.filter(
    (stowed) => !sameWorkspaceContext(stowed.context, context),
  );
  return {
    ...workspace,
    stowedLayouts: [entry, ...rest].slice(0, MAX_STOWED_WORKSPACE_LAYOUTS),
  };
}

function restoreDestinationLayout(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  candidate: WorkspaceContextKey,
  surface: WorkspaceTab,
): WindowWorkspace {
  // A thread that sat in a mixed layout brings that whole layout back, so a
  // click on any of its threads returns the person to the view they left.
  // Stowed layouts are most recent first, so a thread stowed in two places
  // returns to the one the person saw last.
  const entry =
    workspace.stowedLayouts.find(
      (stowed) => findSurfacePane(stowed.layout, surface) !== undefined,
    ) ?? workspace.stowedLayouts.find((stowed) => sameWorkspaceContext(stowed.context, candidate));
  const stowedLayouts = workspace.stowedLayouts.filter((stowed) => stowed !== entry);
  const layout =
    entry === undefined
      ? defaultLayout(mode)
      : rebaseLayout(entry.layout, entry.context, candidate);
  const activePaneId = entry === undefined ? firstPane(layout).paneId : entry.activePaneId;
  const next: WindowWorkspace = {
    ...workspace,
    layouts: { ...workspace.layouts, [mode]: layout },
    activePaneIds: { ...workspace.activePaneIds, [mode]: activePaneId },
    stowedLayouts,
  };
  if (
    next.focusedPaneId !== undefined &&
    mode === next.activeMode &&
    findPane(layout, next.focusedPaneId) === undefined
  ) {
    const { focusedPaneId: _focusedPaneId, ...unfocused } = next;
    return unfocused;
  }
  return next;
}

/**
 * Moves a layout from one lead to another without changing any pane's
 * authority: a pane that held the old lead implicitly now names it, and a pane
 * of the new lead's Project drops its own, since the lead speaks for it.
 */
function rebaseLayout(
  layout: WorkspaceLayoutNode,
  from: WorkspaceContextKey,
  to: WorkspaceContextKey,
): WorkspaceLayoutNode {
  if (layout.kind === "split") {
    return {
      ...layout,
      first: rebaseLayout(layout.first, from, to),
      second: rebaseLayout(layout.second, from, to),
    };
  }
  // A surface with no Project of its own did not hold the old lead's; giving
  // it that context would keep the old lead in reach through a Settings pane.
  const own = surfaceNamesNoProject(layout.surface) ? undefined : (layout.context ?? from);
  return withPaneContext(layout, own, to);
}

/**
 * The pane's own authority context, if it holds one. A pane showing the
 * welcome holds none: reconciliation turns a pane whose surface lost its
 * authority into the welcome, and such a pane must not keep its Project in reach.
 */
function paneOwnContext(pane: WorkspacePane): WorkspaceContextKey | undefined {
  return surfaceNamesNoProject(pane.surface) ? undefined : pane.context;
}

/**
 * Surfaces that hold no Project of their own: the welcome, Settings, a Side
 * Chat, a subagent, and Files, which follow the lead. A pane showing one
 * carries no context and reaches nothing; a subagent's reads are authorized
 * by its parent thread on every request.
 */
function surfaceNamesNoProject(surface: WorkspaceTab): boolean {
  return (
    surface.kind === "welcome" ||
    surface.kind === "settings" ||
    surface.kind === "side-chat" ||
    surface.kind === "agent-run" ||
    surface.kind === "files"
  );
}

function withPaneContext(
  pane: WorkspacePane,
  context: WorkspaceContextKey | undefined,
  lead: WorkspaceContextKey,
): WorkspacePane {
  const { context: _previous, ...bare } = pane;
  if (context === undefined || sameProject(context.projectId, lead.projectId)) return bare;
  return { ...bare, context };
}

function findPaneHoldingSurface(
  layout: WorkspaceLayoutNode,
  surface: WorkspaceTab,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return String(layout.surface.id) === String(surface.id) ||
      sameWorkspaceSurface(layout.surface, surface)
      ? layout
      : undefined;
  }
  return (
    findPaneHoldingSurface(layout.first, surface) ?? findPaneHoldingSurface(layout.second, surface)
  );
}

/**
 * Writes the authority context of the pane an operation just placed a surface
 * in, from what the host resolves for that surface and never from the
 * operation's own fields. A pane of the lead's Project, a context-free
 * surface, and a surface with no Project of its own (Files) carry none.
 * Previews and Canvases of another Project never reach here: the resolver
 * refuses them, because the pure policy does not know their bound root.
 */
export function recordPaneContext(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
  resolves: WorkspaceContextResolves,
): WindowWorkspace {
  return validateWorkspace(stampPaneContext(workspace, operation, resolves));
}

function stampPaneContext(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
  resolves: WorkspaceContextResolves,
): WindowWorkspace {
  if (
    operation.kind !== "open-surface" &&
    operation.kind !== "replace-pane-surface" &&
    operation.kind !== "split-pane" &&
    operation.kind !== "switch-project-surface"
  ) {
    return workspace;
  }
  const mode = operation.mode;
  const lead = workspace.contextByMode[mode];
  const layout = workspace.layouts[mode];
  const pane = findPaneHoldingSurface(layout, operation.surface);
  if (pane === undefined) return workspace;
  const surface = pane.surface;
  const resolved =
    surface.kind === "preview" || surface.kind === "canvas" || surface.kind === "files"
      ? undefined
      : resolves.tabContext(surface);
  if (resolved !== undefined && (resolved.mode !== mode || resolved.host !== lead.host)) {
    throw new WorkspaceContextRejected(
      "This surface belongs to a different mode or host. Open it in a new window.",
    );
  }
  const next = withPaneContext(pane, resolved, lead);
  if (next.context === pane.context) return workspace;
  const mapped = mapPane(layout, pane.paneId, () => next);
  return replaceLayout(workspace, mode, mapped.layout);
}

/**
 * The Projects one mode of a window reaches: its lead and every visible pane's
 * own. A stowed layout reaches nothing until it is shown again.
 */
export function admissionSet(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
): ReadonlyArray<ProjectId> {
  const projects: Array<ProjectId> = [];
  const lead = workspace.contextByMode[mode].projectId;
  if (lead !== null) projects.push(lead);
  const visit = (layout: WorkspaceLayoutNode): void => {
    if (layout.kind === "split") {
      visit(layout.first);
      visit(layout.second);
      return;
    }
    const own = paneOwnContext(layout)?.projectId;
    if (own != null && !projects.some((id) => String(id) === String(own))) projects.push(own);
  };
  visit(workspace.layouts[mode]);
  return projects;
}

/** The context of a mode's active pane: its own when it holds another Project, else the lead's. */
export function activePaneContext(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
): WorkspaceContextKey {
  const lead = workspace.contextByMode[mode];
  const pane = findPane(workspace.layouts[mode], workspace.activePaneIds[mode]);
  return (pane === undefined ? undefined : paneOwnContext(pane)) ?? lead;
}

/** A thread standing on a window's Zen desk, with the Project it belongs to now. */
export interface DeskThread {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  /** `null` for a text thread outside every Project. */
  readonly projectId: ProjectId | null;
}

/**
 * What a window's reach is judged by: its lead and panes and, while its Zen
 * desk is in front, the threads standing on that desk. A workspace alone is a
 * reach with no desk. This is not a workspace: the host derives the desk half
 * on every read, and nothing stores it.
 */
export interface WindowReach extends Pick<WindowWorkspace, "contextByMode" | "layouts"> {
  readonly deskThreads?: () => ReadonlyArray<DeskThread>;
}

/**
 * Whether one mode of a window reaches a Project: its lead's, a visible
 * pane's, or that of a thread on the Zen desk in front of it.
 * `null` asks about text threads outside every Project, which a window reaches
 * when its lead, one of its panes or a thread on that desk names no Project.
 */
export function windowAdmitsProject(
  reach: WindowReach,
  mode: ThreadRoute,
  projectId: ProjectId | null,
): boolean {
  const lead = reach.contextByMode[mode].projectId;
  if (sameProject(lead, projectId)) return true;
  const visit = (layout: WorkspaceLayoutNode): boolean =>
    layout.kind === "split"
      ? visit(layout.first) || visit(layout.second)
      : (() => {
          const own = paneOwnContext(layout);
          return own !== undefined && sameProject(own.projectId, projectId);
        })();
  // The desk is asked last: only a Project no pane shows costs its read.
  return (
    visit(reach.layouts[mode]) ||
    (reach.deskThreads?.() ?? []).some(
      (thread) => thread.mode === mode && sameProject(thread.projectId, projectId),
    )
  );
}

/**
 * A thread tab whose thread resolved no context and moved away from this
 * host. Only a thread's own pane opens as a tombstone; its files, terminal,
 * and other surfaces stay refused with the thread's record gone.
 */
function opensAsTombstone(tab: WorkspaceTab, resolves: WorkspaceContextResolves): boolean {
  return tab.kind === "thread" && resolves.departedThread?.(tab) === true;
}

export function resolveWorkspaceContext(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
  resolves: WorkspaceContextResolves,
): WindowWorkspace {
  if (operation.kind === "switch-project-surface") {
    const candidate = resolves.tabContext(operation.surface);
    if (candidate === undefined && opensAsTombstone(operation.surface, resolves)) {
      // The moved thread's Project is no longer its own: the tombstone opens
      // in the active pane and the window keeps the Project it reads.
      return workspace;
    }
    if (
      candidate === undefined ||
      (candidate.projectId === null && operation.mode !== THREAD_ROUTE.text) ||
      candidate.mode !== operation.mode ||
      ("mode" in operation.surface && operation.surface.mode !== operation.mode)
    ) {
      throw new WorkspaceContextRejected(
        "The selected surface could not be resolved to an active matching Project.",
      );
    }
    const current = workspace.contextByMode[operation.mode];
    if (candidate.host !== current.host) {
      throw new WorkspaceContextRejected(
        "This surface belongs to a different host. Open it in a new window to switch hosts.",
      );
    }
    const stowed = stowOutgoingLayout(workspace, operation.mode);
    const restored = restoreDestinationLayout(stowed, operation.mode, candidate, operation.surface);
    return {
      ...restored,
      contextByMode: {
        ...restored.contextByMode,
        [operation.mode]: candidate,
      },
    };
  }
  // Every operation that introduces a surface must resolve its context: a
  // sidebar drag lands as split-pane or replace-pane-surface without ever
  // passing through open-surface, and skipping resolution there would journal
  // a surface whose Project authority was never checked.
  if (
    operation.kind !== "open-surface" &&
    operation.kind !== "replace-pane-surface" &&
    operation.kind !== "split-pane"
  ) {
    return workspace;
  }
  const mode = operation.mode;
  const tab = operation.surface;
  const current = workspace.contextByMode[mode];

  if (tab.kind === "files") {
    if (current.boundRoot === null) {
      throw new WorkspaceContextRejected(
        `${tab.kind} surfaces require a bound ${mode === THREAD_ROUTE.folder ? "folder" : "repository"} Project. Open a Project first.`,
      );
    }
    return workspace;
  }

  if (tab.kind === "browser" && tab.threadId === undefined) {
    throw new WorkspaceContextRejected("Open Browser from a thread with access to a folder.");
  }

  if (tab.kind === "preview") {
    // Preview tabs carry their own opaque Project/host/mode identity. The
    // one-Project invariant is enforced here: a preview tab may only join a
    // workspace whose mode context is unbound (the tab binds it) or already
    // bound to the same Project. Cross-Project drops fail before layout
    // mutation and surface the cross-context offer so the user can open the
    // preview in a new window instead. The host still reauthorizes the
    // opaque target on every open/chunk/refresh against the resolved context.
    if (tab.mode !== mode) {
      throw new WorkspaceContextRejected(
        "This preview belongs to a different mode. Open it in a new window to switch modes.",
      );
    }
    const candidate: WorkspaceContextKey = {
      host: current.host,
      mode,
      projectId: tab.projectId,
      // boundRoot is resolved by the host from the Project binding at
      // reauthorization time; the pure policy only needs the Project identity
      // to enforce the one-Project invariant.
      boundRoot: current.boundRoot,
    };
    if (current.projectId === null) {
      return validateWorkspace({
        ...workspace,
        contextByMode: { ...workspace.contextByMode, [mode]: candidate },
      });
    }
    if (sameProject(current.projectId, candidate.projectId)) {
      return workspace;
    }
    throw new WorkspaceContextRejected(
      "This preview belongs to a different Project. Open it in a new window to keep its authority.",
    );
  }

  if (tab.kind === "canvas") {
    if (tab.mode !== mode) {
      throw new WorkspaceContextRejected(
        "This artifact belongs to a different mode. Open it in a new window to switch modes.",
      );
    }
    const candidate: WorkspaceContextKey = {
      host: current.host,
      mode,
      projectId: tab.projectId,
      boundRoot: current.boundRoot,
    };
    if (current.projectId === null) {
      return validateWorkspace({
        ...workspace,
        contextByMode: { ...workspace.contextByMode, [mode]: candidate },
      });
    }
    if (sameProject(current.projectId, candidate.projectId)) {
      return workspace;
    }
    throw new WorkspaceContextRejected(
      "This artifact belongs to a different Project. Open it in a new window to keep its authority.",
    );
  }

  const candidate = resolves.tabContext(tab);
  if (candidate === undefined && opensAsTombstone(tab, resolves)) {
    // A moved thread's old link opens its tombstone. Binding no Project, it
    // leaves the window's context as it was, as a context-free tab does.
    return workspace;
  }
  if (candidate === undefined) {
    // Context-free tabs (welcome, settings, side-chat) carry no Project binding
    // and are always acceptable. Thread/project tabs that fail to resolve a
    // context must fail closed rather than journaling a durable tab with no
    // authoritative Project binding.
    if (
      tab.kind === "thread" ||
      tab.kind === "code-file" ||
      tab.kind === "code-terminal" ||
      tab.kind === "code-test" ||
      tab.kind === "code-git" ||
      tab.kind === "code-pr" ||
      tab.kind === "code-local-review" ||
      tab.kind === "browser" ||
      tab.kind === "project"
    ) {
      throw new WorkspaceContextRejected(
        "This surface could not be resolved to an active Project. Open it again from the sidebar.",
      );
    }
    return workspace;
  }

  if (candidate.host !== current.host) {
    throw new WorkspaceContextRejected(
      "This surface belongs to a different host. Open it in a new window to switch hosts.",
    );
  }
  if (candidate.mode !== mode) {
    throw new WorkspaceContextRejected(
      "This surface belongs to a different mode. Open it in a new window to switch modes.",
    );
  }

  if (current.projectId === null) {
    return validateWorkspace({
      ...workspace,
      contextByMode: { ...workspace.contextByMode, [mode]: candidate },
    });
  }
  if (sameProject(current.projectId, candidate.projectId)) {
    if (candidate.boundRoot !== current.boundRoot) {
      // Same Project, different canonical root: the binding was relinked.
      // Update the context so root-backed tabs operate under the new authority.
      return validateWorkspace({
        ...workspace,
        contextByMode: { ...workspace.contextByMode, [mode]: candidate },
      });
    }
    return workspace;
  }
  // Another Project of this mode and host joins as its own pane: the pane
  // keeps that Project's authority (recordPaneContext writes it once the
  // operation has placed the surface) and the lead stays as it is.
  return workspace;
}

export function resolveSurfaceDescriptors(
  context: WorkspaceContextKey,
): ReadonlyArray<WorkspaceSurfaceDescriptor> {
  const hasBoundRoot = context.boundRoot !== null;
  // terminal, diff, and git-review surfaces require an active checkout thread
  // context and are not independently launchable from the New Tab launcher;
  // they are opened within a checkout thread via the code surface controls.
  return [
    { kind: "thread", label: "Thread", available: true },
    { kind: "side-chat", label: "Side Chat", available: true },
    descriptorForBound(
      "browser",
      "Browser",
      hasBoundRoot,
      "Open a Project to enable Browser surfaces.",
    ),
    descriptorForBound("files", "Files", hasBoundRoot, "Open a Project to enable Files surfaces."),
  ];
}

function descriptorForBound(
  kind: WorkspaceSurfaceDescriptor["kind"],
  label: string,
  available: boolean,
  unavailableReason: string,
): WorkspaceSurfaceDescriptor {
  return available
    ? { kind, label, available: true }
    : { kind, label, available: false, unavailableReason };
}

export function buildSurfaceCatalog(
  contextByMode: WindowWorkspace["contextByMode"],
): WorkspaceSurfaceCatalog {
  return {
    [THREAD_ROUTE.text]: resolveSurfaceDescriptors(contextByMode[THREAD_ROUTE.text]),
    [THREAD_ROUTE.folder]: resolveSurfaceDescriptors(contextByMode[THREAD_ROUTE.folder]),
    [THREAD_ROUTE.checkout]: resolveSurfaceDescriptors(contextByMode[THREAD_ROUTE.checkout]),
  };
}

function findPane(layout: WorkspaceLayoutNode, paneId: PaneId): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId) ? layout : undefined;
  }
  return findPane(layout.first, paneId) ?? findPane(layout.second, paneId);
}

function findSurfacePane(
  layout: WorkspaceLayoutNode,
  surface: WorkspaceTab,
): WorkspacePane | undefined {
  if (layout.kind === "pane") {
    return sameWorkspaceSurface(layout.surface, surface) ? layout : undefined;
  }
  return findSurfacePane(layout.first, surface) ?? findSurfacePane(layout.second, surface);
}

function hasSurfaceId(layout: WorkspaceLayoutNode, id: WorkspaceTabId): boolean {
  if (layout.kind === "pane") return String(layout.surface.id) === String(id);
  return hasSurfaceId(layout.first, id) || hasSurfaceId(layout.second, id);
}

function hasSurfaceIdInWorkspace(workspace: WindowWorkspace, id: WorkspaceTabId): boolean {
  return THREAD_ROUTES.some((mode) => hasSurfaceId(workspace.layouts[mode], id));
}

function hasNodeId(layout: WorkspaceLayoutNode, nodeId: LayoutNodeId): boolean {
  if (layout.nodeId === nodeId) return true;
  return layout.kind === "split"
    ? hasNodeId(layout.first, nodeId) || hasNodeId(layout.second, nodeId)
    : false;
}

function hasNodeIdInWorkspace(workspace: WindowWorkspace, nodeId: LayoutNodeId): boolean {
  return THREAD_ROUTES.some((mode) => hasNodeId(workspace.layouts[mode], nodeId));
}

function hasPaneIdInWorkspace(workspace: WindowWorkspace, paneId: PaneId): boolean {
  return THREAD_ROUTES.some((mode) => findPane(workspace.layouts[mode], paneId) !== undefined);
}

function mapPane(
  layout: WorkspaceLayoutNode,
  paneId: PaneId,
  transform: (pane: WorkspacePane) => WorkspaceLayoutNode,
): { readonly layout: WorkspaceLayoutNode; readonly found: boolean } {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId)
      ? { layout: transform(layout), found: true }
      : { layout, found: false };
  }
  const first = mapPane(layout.first, paneId, transform);
  if (first.found) return { layout: { ...layout, first: first.layout }, found: true };
  const second = mapPane(layout.second, paneId, transform);
  return second.found
    ? { layout: { ...layout, second: second.layout }, found: true }
    : { layout, found: false };
}

function mapSplit(
  layout: WorkspaceLayoutNode,
  nodeId: LayoutNodeId,
  transform: (split: Extract<WorkspaceLayoutNode, { kind: "split" }>) => WorkspaceLayoutNode,
): { readonly layout: WorkspaceLayoutNode; readonly found: boolean } {
  if (layout.kind === "pane") return { layout, found: false };
  if (layout.nodeId === nodeId) return { layout: transform(layout), found: true };
  const first = mapSplit(layout.first, nodeId, transform);
  if (first.found) return { layout: { ...layout, first: first.layout }, found: true };
  const second = mapSplit(layout.second, nodeId, transform);
  return second.found
    ? { layout: { ...layout, second: second.layout }, found: true }
    : { layout, found: false };
}

function removePane(
  layout: WorkspaceLayoutNode,
  paneId: PaneId,
): { readonly layout: WorkspaceLayoutNode | undefined; readonly pane: WorkspacePane | undefined } {
  if (layout.kind === "pane") {
    return String(layout.paneId) === String(paneId)
      ? { layout: undefined, pane: layout }
      : { layout, pane: undefined };
  }
  const first = removePane(layout.first, paneId);
  if (first.pane !== undefined) {
    return {
      layout: first.layout === undefined ? layout.second : { ...layout, first: first.layout },
      pane: first.pane,
    };
  }
  const second = removePane(layout.second, paneId);
  if (second.pane !== undefined) {
    return {
      layout: second.layout === undefined ? layout.first : { ...layout, second: second.layout },
      pane: second.pane,
    };
  }
  return { layout, pane: undefined };
}

type WorkspaceSplit = Extract<WorkspaceLayoutNode, { kind: "split" }>;

/** How many parts a node takes of a row or column: a split the other way is one. */
function partsAlong(
  layout: WorkspaceLayoutNode,
  orientation: WorkspaceSplit["orientation"],
): number {
  return layout.kind === "pane" || layout.orientation !== orientation
    ? 1
    : partsAlong(layout.first, orientation) + partsAlong(layout.second, orientation);
}

function equalRatio(split: WorkspaceSplit): SplitRatio {
  const { orientation } = split;
  return clamp(
    partsAlong(split.first, orientation) / partsAlong(split, orientation),
    MIN_SPLIT_RATIO,
    MAX_SPLIT_RATIO,
  ) as SplitRatio;
}

/** The row or column `paneId` stands in, as its outermost split; none for a pane that shares neither. */
function runOf(
  layout: WorkspaceLayoutNode,
  paneId: PaneId,
  orientation: WorkspaceSplit["orientation"],
  outer?: WorkspaceSplit,
): WorkspaceSplit | undefined {
  if (layout.kind === "pane") return String(layout.paneId) === String(paneId) ? outer : undefined;
  const run = layout.orientation === orientation ? (outer ?? layout) : undefined;
  return (
    runOf(layout.first, paneId, orientation, run) ?? runOf(layout.second, paneId, orientation, run)
  );
}

function sharesEqually(
  layout: WorkspaceLayoutNode,
  orientation: WorkspaceSplit["orientation"],
): boolean {
  return (
    layout.kind === "pane" ||
    layout.orientation !== orientation ||
    (Math.abs(layout.ratio - equalRatio(layout)) < 0.005 &&
      sharesEqually(layout.first, orientation) &&
      sharesEqually(layout.second, orientation))
  );
}

function shareEqually(
  layout: WorkspaceLayoutNode,
  orientation: WorkspaceSplit["orientation"],
): WorkspaceLayoutNode {
  return layout.kind === "pane" || layout.orientation !== orientation
    ? layout
    : {
        ...layout,
        ratio: equalRatio(layout),
        first: shareEqually(layout.first, orientation),
        second: shareEqually(layout.second, orientation),
      };
}

/**
 * Panes in a row or column share it equally for as long as nobody has dragged a
 * line between them: `before` is the run as it was, and `layout` the whole
 * layout after a pane joined or left it.
 */
function keepEqualShares(
  layout: WorkspaceLayoutNode,
  before: WorkspaceSplit | undefined,
): WorkspaceLayoutNode {
  if (before === undefined || !sharesEqually(before, before.orientation)) return layout;
  return mapSplit(layout, before.nodeId, (split) => shareEqually(split, before.orientation)).layout;
}

/** Takes a pane out and gives its room to the others in its row or column. */
function closePane(layout: WorkspaceLayoutNode, paneId: PaneId): ReturnType<typeof removePane> {
  const removed = removePane(layout, paneId);
  if (removed.pane === undefined || removed.layout === undefined) return removed;
  const run = runOf(layout, paneId, "horizontal") ?? runOf(layout, paneId, "vertical");
  return { ...removed, layout: keepEqualShares(removed.layout, run) };
}

function replaceLayout(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  layout: WorkspaceLayoutNode,
): WindowWorkspace {
  return { ...workspace, layouts: { ...workspace.layouts, [mode]: layout } };
}

function firstPane(layout: WorkspaceLayoutNode): WorkspacePane {
  return layout.kind === "pane" ? layout : firstPane(layout.first);
}

function activatePane(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  paneId: PaneId,
): WindowWorkspace {
  const next: WindowWorkspace = {
    ...workspace,
    activePaneIds: { ...workspace.activePaneIds, [mode]: paneId },
  };
  // Focus mode shows exactly one pane, so an activation while focused must move
  // the focus with it — otherwise the newly opened surface would be running
  // behind a zoomed view of some other pane, which is the invisible-work bug
  // the single-surface model exists to remove.
  if (next.focusedPaneId !== undefined && mode === next.activeMode) {
    return { ...next, focusedPaneId: paneId };
  }
  return next;
}

/**
 * Leaves one pane as the mode's whole layout. The other panes close; their
 * threads stay where threads live, in the list. A zoom on one pane has
 * nothing left to hide, so it ends with the split it was zooming.
 */
function keepOnlyPane(
  workspace: WindowWorkspace,
  mode: ThreadRoute,
  paneId: PaneId,
): WindowWorkspace {
  const kept = requirePane(workspace.layouts[mode], paneId);
  const alone = replaceLayout(workspace, mode, kept);
  if (alone.focusedPaneId === undefined || mode !== alone.activeMode) return alone;
  const { focusedPaneId: _focusedPaneId, ...unfocused } = alone;
  return unfocused;
}

function nextVersion(workspace: WindowWorkspace): WindowWorkspace["version"] {
  return (workspace.version + 1) as WindowWorkspace["version"];
}

function finishLayout(workspace: WindowWorkspace, validate: boolean): WindowWorkspace {
  const focusedPaneId = workspace.focusedPaneId;
  const focusReachable =
    focusedPaneId === undefined ||
    findPane(workspace.layouts[workspace.activeMode], focusedPaneId) !== undefined;
  const activePaneIds = { ...workspace.activePaneIds };
  for (const mode of THREAD_ROUTES) {
    if (findPane(workspace.layouts[mode], activePaneIds[mode]) === undefined) {
      activePaneIds[mode] = firstPane(workspace.layouts[mode]).paneId;
    }
  }
  const next: WindowWorkspace = {
    ...workspace,
    activePaneIds,
    ...(focusReachable ? {} : { focusedPaneId: undefined }),
    version: nextVersion(workspace),
  };
  return validate ? validateWorkspace(next) : next;
}

function requirePane(layout: WorkspaceLayoutNode, paneId: PaneId): WorkspacePane {
  return findPane(layout, paneId) ?? reject("missing-pane", "operation references a missing pane");
}

/**
 * Whether two surface values are views of the same thing, ignoring the surface
 * id and title. This is what "already open" means: opening from the sidebar
 * mints a fresh id every time, so identity has to live in what the surface
 * shows, never in which gesture created it. Welcome surfaces are placeholders
 * rather than content, so two of them are never "the same" — a split may hold
 * several.
 */
function samePullRequestIdentity(
  a: Extract<WorkspaceTab, { readonly kind: "code-pr" }>["pullRequest"],
  b: Extract<WorkspaceTab, { readonly kind: "code-pr" }>["pullRequest"],
): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    String(a.projectId) === String(b.projectId) &&
    a.repositoryOwner.toLowerCase() === b.repositoryOwner.toLowerCase() &&
    a.repositoryName.toLowerCase() === b.repositoryName.toLowerCase() &&
    a.number === b.number
  );
}

export function sameWorkspaceSurface(a: WorkspaceTab, b: WorkspaceTab): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "welcome":
      return false;
    case "settings":
      return true;
    case "draft-thread":
      return (
        b.kind === "draft-thread" && a.mode === b.mode && sameOptionalId(a.projectId, b.projectId)
      );
    case "project":
      return (
        b.kind === "project" && a.mode === b.mode && String(a.projectId) === String(b.projectId)
      );
    case "thread":
      return (
        b.kind === "thread" &&
        a.mode === b.mode &&
        a.threadId === b.threadId &&
        // A checkout can move between hosts. Selecting it again activates
        // the committed pane without replacing its host binding.
        (a.mode !== THREAD_ROUTE.folder ||
          (b.mode === THREAD_ROUTE.folder && sameOptionalId(a.hostId, b.hostId)))
      );
    case "code-git":
    case "code-local-review":
      return "threadId" in b && String(a.threadId) === String(b.threadId);
    case "code-pr":
      // One tab per pull request: the thread's own, each it worked on, or a
      // standalone pull request tab opened without a thread in view.
      return (
        b.kind === "code-pr" &&
        sameOptionalId(a.threadId, b.threadId) &&
        samePullRequestIdentity(a.pullRequest, b.pullRequest)
      );
    case "code-file":
      return (
        b.kind === "code-file" &&
        String(a.threadId) === String(b.threadId) &&
        String(a.relativePath) === String(b.relativePath)
      );
    case "code-terminal":
      return (
        b.kind === "code-terminal" &&
        String(a.threadId) === String(b.threadId) &&
        sameOptionalId(a.terminalId, b.terminalId)
      );
    case "code-test":
      return (
        b.kind === "code-test" &&
        String(a.threadId) === String(b.threadId) &&
        sameOptionalId(a.testRunId, b.testRunId)
      );
    case "apple-workbench":
      return (
        b.kind === "apple-workbench" &&
        String(a.threadId) === String(b.threadId) &&
        String(a.projectPath) === String(b.projectPath)
      );
    case "browser":
      return (
        b.kind === "browser" &&
        a.mode === b.mode &&
        sameOptionalId(a.threadId, b.threadId) &&
        sameOptionalId(a.contextId, b.contextId)
      );
    case "files":
      return b.kind === "files" && a.mode === b.mode;
    case "side-chat":
      return b.kind === "side-chat" && String(a.sourceThreadId) === String(b.sourceThreadId);
    case "preview":
      return b.kind === "preview" && String(a.targetId) === String(b.targetId);
    case "canvas":
      return b.kind === "canvas" && String(a.canvasId) === String(b.canvasId);
    case "agent-run":
      return b.kind === "agent-run" && String(a.runId) === String(b.runId);
  }
}

function sameOptionalId(a: unknown, b: unknown): boolean {
  return a === undefined ? b === undefined : b !== undefined && String(a) === String(b);
}

export function applyWorkspaceOperation(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
): WindowWorkspace {
  return applyOperation(workspace, operation, true);
}

/**
 * Applies an operation the host has resolved, writing the placed pane's own
 * Project context before the layout is validated. A pane is judged against its
 * own Project: validating first would hold a local Browser pane split into a
 * window led by a server Project (no bound root) to the lead's missing root
 * and refuse it before its own root was known.
 */
export function applyResolvedWorkspaceOperation(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
  resolves: WorkspaceContextResolves,
): WindowWorkspace {
  return validateWorkspace(
    stampPaneContext(applyOperation(workspace, operation, false), operation, resolves),
  );
}

function applyOperation(
  workspace: WindowWorkspace,
  operation: WorkspaceOperation,
  validate: boolean,
): WindowWorkspace {
  const finishOperation = (next: WindowWorkspace) => finishLayout(next, validate);
  // An open that asks for the whole window leaves the pane it landed in as
  // the mode's only pane, in the same step as the placement.
  const finishPlacement = (next: WindowWorkspace, paneId: PaneId) =>
    finishOperation(
      (operation.kind === "open-surface" || operation.kind === "switch-project-surface") &&
        operation.alone === true
        ? keepOnlyPane(next, mode, paneId)
        : next,
    );
  validateWorkspace(workspace);
  const mode = operation.mode;
  const layout = workspace.layouts[mode];

  switch (operation.kind) {
    case "switch-project-surface": {
      if (!("mode" in operation.surface) || operation.surface.mode !== mode) {
        reject("invalid-layout", "Project switch surface mode must match the target layout");
      }
      // resolveWorkspaceContext has already stowed the outgoing Project layout
      // and restored (or reset) the destination layout, so the surface lands in
      // the destination's active pane instead of discarding restored state.
      const activePaneId = workspace.activePaneIds[mode];
      requirePane(layout, activePaneId);
      const visible = findSurfacePane(layout, operation.surface);
      if (visible !== undefined) {
        return finishPlacement(activatePane(workspace, mode, visible.paneId), visible.paneId);
      }
      if (hasSurfaceIdInWorkspace(workspace, operation.surface.id)) {
        reject("duplicate-id", "workspace surface ID already exists");
      }
      const mapped = mapPane(layout, activePaneId, (pane) => ({
        ...pane,
        surface: operation.surface,
      }));
      return finishPlacement(
        activatePane(replaceLayout(workspace, mode, mapped.layout), mode, activePaneId),
        activePaneId,
      );
    }

    case "open-surface": {
      // Open replaces: a surface already visible in some pane gets that pane
      // activated, and anything else replaces the named pane's content. There
      // is no path that mints a second view of the same surface.
      const visible = findSurfacePane(layout, operation.surface);
      if (visible !== undefined) {
        return finishPlacement(activatePane(workspace, mode, visible.paneId), visible.paneId);
      }
      requirePane(layout, operation.paneId);
      if (hasSurfaceIdInWorkspace(workspace, operation.surface.id)) {
        reject("duplicate-id", "workspace surface ID already exists");
      }
      const mapped = mapPane(layout, operation.paneId, (pane) => ({
        ...pane,
        surface: operation.surface,
      }));
      return finishPlacement(
        activatePane(replaceLayout(workspace, mode, mapped.layout), mode, operation.paneId),
        operation.paneId,
      );
    }

    case "replace-pane-surface": {
      requirePane(layout, operation.paneId);
      const source = findSurfacePane(layout, operation.surface);
      if (source !== undefined) {
        if (String(source.paneId) === String(operation.paneId)) {
          return finishOperation(activatePane(workspace, mode, source.paneId));
        }
        // A center drop of a surface that is already visible moves it: the
        // source pane collapses and its surface object survives the move so
        // per-surface state keyed by its id (environment presentation) does.
        const removed = closePane(layout, source.paneId);
        const removedPane = removed.pane;
        const remainingLayout = removed.layout;
        if (removedPane === undefined || remainingLayout === undefined) {
          reject("missing-pane", "source pane could not be removed");
        }
        const mapped = mapPane(remainingLayout, operation.paneId, (pane) => ({
          ...pane,
          surface: removedPane.surface,
        }));
        if (!mapped.found) reject("missing-pane", "target pane became unreachable");
        return finishOperation(
          activatePane(replaceLayout(workspace, mode, mapped.layout), mode, operation.paneId),
        );
      }
      if (hasSurfaceIdInWorkspace(workspace, operation.surface.id)) {
        reject("duplicate-id", "workspace surface ID already exists");
      }
      const mapped = mapPane(layout, operation.paneId, (pane) => ({
        ...pane,
        surface: operation.surface,
      }));
      return finishOperation(
        activatePane(replaceLayout(workspace, mode, mapped.layout), mode, operation.paneId),
      );
    }

    case "split-pane": {
      requirePane(layout, operation.targetPaneId);
      if (hasNodeIdInWorkspace(workspace, operation.splitNodeId)) {
        reject("duplicate-id", "split node ID already exists");
      }
      if (hasNodeIdInWorkspace(workspace, operation.newPaneNodeId)) {
        reject("duplicate-id", "new pane node ID already exists");
      }
      if (hasPaneIdInWorkspace(workspace, operation.newPaneId)) {
        reject("duplicate-id", "new pane ID already exists");
      }
      const source = findSurfacePane(layout, operation.surface);
      let working: WorkspaceLayoutNode = layout;
      let surface = operation.surface;
      if (source !== undefined) {
        if (String(source.paneId) === String(operation.targetPaneId)) {
          reject("redundant-split", "a pane cannot be split off itself");
        }
        // An edge drop of a visible surface moves its pane into the split
        // rather than duplicating the surface; the surface object survives so
        // per-surface state keyed by its id does.
        const removed = closePane(layout, source.paneId);
        if (removed.pane === undefined || removed.layout === undefined) {
          reject("missing-pane", "source pane could not be removed");
        }
        working = removed.layout;
        surface = removed.pane.surface;
      } else if (hasSurfaceIdInWorkspace(workspace, operation.surface.id)) {
        reject("duplicate-id", "workspace surface ID already exists");
      }
      const run = runOf(working, operation.targetPaneId, operation.orientation);
      const newPane: WorkspacePane = {
        kind: "pane",
        nodeId: operation.newPaneNodeId,
        paneId: operation.newPaneId,
        surface,
      };
      const mapped = mapPane(working, operation.targetPaneId, (target) => ({
        kind: "split",
        nodeId: operation.splitNodeId,
        orientation: operation.orientation,
        ratio: clamp(operation.ratio ?? 0.5, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO) as SplitRatio,
        first: operation.placement === "before" ? newPane : target,
        second: operation.placement === "before" ? target : newPane,
      }));
      if (!mapped.found) reject("missing-pane", "target pane became unreachable");
      const laidOut =
        operation.ratio === undefined ? keepEqualShares(mapped.layout, run) : mapped.layout;
      return finishOperation(
        activatePane(replaceLayout(workspace, mode, laidOut), mode, operation.newPaneId),
      );
    }

    case "close-pane": {
      const removed = closePane(layout, operation.paneId);
      if (removed.pane === undefined) reject("missing-pane", "operation references a missing pane");
      // Closing the last pane leaves the mode's default welcome pane rather
      // than an empty tree: a mode always shows something.
      return finishOperation(replaceLayout(workspace, mode, removed.layout ?? defaultLayout(mode)));
    }

    case "resize-split": {
      const mapped = mapSplit(layout, operation.splitNodeId, (split) => ({
        ...split,
        ratio: clamp(operation.ratio, MIN_SPLIT_RATIO, MAX_SPLIT_RATIO) as SplitRatio,
      }));
      if (!mapped.found) reject("missing-node", "operation references a missing split");
      return finishOperation(replaceLayout(workspace, mode, mapped.layout));
    }

    case "focus-pane": {
      if (mode !== workspace.activeMode || findPane(layout, operation.paneId) === undefined) {
        reject("invalid-focus", "focused pane must be reachable in the active mode");
      }
      return finishOperation(
        activatePane({ ...workspace, focusedPaneId: operation.paneId }, mode, operation.paneId),
      );
    }

    case "unfocus-pane": {
      if (mode !== workspace.activeMode) {
        reject("invalid-focus", "unfocus operation must target the active mode");
      }
      const { focusedPaneId: _focusedPaneId, ...unfocused } = workspace;
      return finishOperation(unfocused);
    }

    case "reset-mode": {
      const layout = defaultLayout(mode);
      return finishOperation(
        activatePane(replaceLayout(workspace, mode, layout), mode, layout.paneId),
      );
    }

    case "set-active-mode": {
      const { focusedPaneId: _focusedPaneId, ...unfocused } = workspace;
      return finishOperation({ ...unfocused, activeMode: mode });
    }

    case "set-side-chat-sidecar": {
      const pane = requirePane(layout, operation.paneId);
      if (pane.surface.kind !== "side-chat") {
        reject("invalid-layout", "only Side Chat surfaces record a sidecar identity");
      }
      const mapped = mapPane(layout, operation.paneId, (candidate) => ({
        ...candidate,
        surface: withSideChatSidecar(candidate.surface, operation.sidecarThreadId),
      }));
      return finishOperation(
        activatePane(replaceLayout(workspace, mode, mapped.layout), mode, operation.paneId),
      );
    }
  }
}

/**
 * Record which sidecar a Side Chat tab was showing. A tab that already names a
 * different sidecar is refused: swapping would present a fresh conversation as
 * the restored one. Same-id is a no-op so a later Open of the same sidecar can
 * still activate the tab.
 */
function withSideChatSidecar(tab: WorkspaceTab, sidecarThreadId: ThreadId): WorkspaceTab {
  if (tab.kind !== "side-chat") return tab;
  if (tab.sidecarThreadId !== undefined) {
    if (String(tab.sidecarThreadId) !== String(sidecarThreadId)) {
      reject(
        "invalid-layout",
        "Side Chat tab already records a different sidecar. Close it and open Side Chat again.",
      );
    }
    return tab;
  }
  return { ...tab, sidecarThreadId };
}

function sameSelection(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  const selected = new Set(b);
  return a.length === b.length && a.every((value) => selected.has(value));
}

// The filter list has a display order. The projects and hidden details are selections.
export function sameThreadViews(
  a: MobileThreadViews | undefined,
  b: MobileThreadViews | undefined,
): boolean {
  if (!a || !b) return a === b;
  return (
    sameSelection(a.hidden.projects, b.hidden.projects) &&
    sameSelection(a.hidden.activity, b.hidden.activity) &&
    a.filters.length === b.filters.length &&
    a.filters.every((filter, index) => {
      const other = b.filters[index];
      return (
        other !== undefined &&
        filter.id === other.id &&
        filter.name === other.name &&
        filter.mode === other.mode &&
        sameSelection(filter.projectIds, other.projectIds)
      );
    })
  );
}
