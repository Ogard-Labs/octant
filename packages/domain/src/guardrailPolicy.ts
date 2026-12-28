import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { isAcpAgentKind } from "@octant/contracts/acp-agent-profiles";
import { DEFAULT_FOLDER_THREAD_ACCESS } from "@octant/contracts";
import type {
  AutoReviewer,
  GuardrailLevel,
  ProviderDriverKind,
  PermissionMode,
  ProjectAccessLimit,
  ProviderExecutionPolicy,
  ToolActionAuthority,
  ToolNetworkEgressPolicy,
  FolderThreadAccess,
  FolderDefaultAccess,
  WorkPlanReturnAccess,
  FolderTurnCapabilityFacts,
} from "@octant/contracts";
import { accessLevelName } from "./accessLevelNames";
import { isNativeHarnessDriverKind } from "./providerPolicy";

/**
 * What a thread stores about its authority. The level is derived from these,
 * never stored beside them, so a journal written before levels existed replays
 * onto the same level every time.
 */
export interface ThreadAccess {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean | undefined;
  readonly autoApprove?: boolean | undefined;
  /**
   * Opt-in sandbox at Full access: when the posture is `full-access` and this
   * is set, confinement and proxied egress stay on while prompts stay off.
   * Absent or false is the default and replays older journals unchanged.
   */
  readonly fullAccessSandbox?: boolean | undefined;
}

/** What the thread's provider can do for itself, as its driver reports it. */
export interface GuardrailCapabilities {
  /** The provider has its own reviewer that can answer approval prompts. */
  readonly providerReview: boolean;
  /** The provider runs its tools inside a sandbox of its own. */
  readonly providerSandbox: boolean;
  /**
   * Whether Octant Shield can review this thread's prompts: the runtime routes
   * its approvals through Octant and a Shield model resolves. Absent means
   * Shield cannot run, which is what every caller from before Shield sees.
   */
  readonly shield?: ShieldAvailability | undefined;
}

export type ShieldAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: string };

export type GuardrailSandbox = "octant" | "provider" | "both" | "none";
export type GuardrailApprover = "person" | "provider-review" | "octant-shield" | "none";

export type GuardrailResolution =
  | {
      readonly status: "supported";
      readonly level: GuardrailLevel;
      readonly mode: PermissionMode;
      /** Plan: the read-only overlay, at whichever level the thread sits. */
      readonly readOnly: boolean;
      /** Project file writes inside the folder go through without asking. */
      readonly folderEditsWaived: boolean;
      readonly sandbox: GuardrailSandbox;
      readonly approver: GuardrailApprover;
      readonly egress: ToolNetworkEgressPolicy;
      /**
       * On: outside content makes irreversible calls ask afresh. At Full
       * access it is recorded only (tagged on the tool row and thread, kept in
       * the journal and export), never a prompt or a block.
       */
      readonly outsideContent: "gates" | "recorded";
    }
  | {
      /**
       * The thread asks for Auto and its provider has no reviewer. Octant
       * never fakes one, so the thread runs as Ask first and says why.
       */
      readonly status: "unsupported";
      readonly mode: "auto";
      readonly reason: string;
      readonly fallback: GuardrailResolution & { readonly status: "supported" };
    };

export const AUTO_UNSUPPORTED_REASON =
  "Auto needs a reviewer, and this provider has none. You are asked instead.";

export const SHIELD_UNAVAILABLE_REASON =
  "Auto needs a reviewer model, and none can run here. You are asked instead.";

/**
 * Who answers a Reviewed thread's prompts. The person's choice (a Project's,
 * else Settings') wins; absent, the provider's own reviewer where it has one
 * and Octant Shield everywhere else. "Provider's own" on a provider without
 * one means Shield, since that choice only ever meant "where it exists". A
 * chosen Shield that cannot run leaves no reviewer: the thread asks first and
 * says why, rather than quietly handing the prompts to a reviewer the person
 * did not pick.
 */
export function resolveAutoReviewer(input: {
  readonly chosen?: AutoReviewer | undefined;
  readonly providerReview: boolean;
  readonly shield?: ShieldAvailability | undefined;
}):
  | { readonly status: "reviewer"; readonly reviewer: AutoReviewer }
  | { readonly status: "none"; readonly reason: string } {
  const preferred = input.chosen ?? (input.providerReview ? "provider" : "octant-shield");
  if (preferred === "provider" && input.providerReview) {
    return { status: "reviewer", reviewer: "provider" };
  }
  const shield = input.shield;
  if (shield?.available === true) return { status: "reviewer", reviewer: "octant-shield" };
  if (shield === undefined) {
    return {
      status: "none",
      reason:
        preferred === "octant-shield" && input.providerReview
          ? SHIELD_UNAVAILABLE_REASON
          : AUTO_UNSUPPORTED_REASON,
    };
  }
  return { status: "none", reason: shield.reason };
}

export const FULL_ACCESS_SANDBOX_UNSUPPORTED =
  "This provider can't keep the sandbox at Full access yet, so the turn did not start. Turn the sandbox off for this thread, or use Codex or an Octant Harness model.";

/**
 * Runtimes that honor the opt-in sandbox at Full access: Codex, whose process
 * stays inside Octant's profile, Claude, whose commands keep its own sandbox
 * and whose file tools keep Octant's path gate, Pi, which launches inside the
 * wall Accept edits has with its approvals off, OpenCode, whose server runs
 * inside that wall under Full access's permission rules, ACP agents, which
 * launch inside it in their own Full access mode, and the Octant Harness,
 * whose commands run on the confined shell. Every other runtime launches unwrapped at Full
 * access, so a sandboxed thread on one of them is refused rather than run
 * open while it says it is sandboxed.
 */
export function fullAccessSandboxSupported(driverKind: ProviderDriverKind): boolean {
  return (
    driverKind === "codex" ||
    driverKind === "claude" ||
    driverKind === "pi" ||
    driverKind === "oh-my-pi" ||
    driverKind === "opencode" ||
    isAcpAgentKind(driverKind) ||
    driverKind === "acp-agent" ||
    isNativeHarnessDriverKind(driverKind)
  );
}

/**
 * Whether a turn must refuse to start: the thread asked for the sandbox at
 * Full access and its runtime cannot keep it. An unknown runtime refuses.
 */
export function refusesFullAccessSandbox(input: {
  readonly access: ThreadAccess;
  readonly driverKind: ProviderDriverKind | undefined;
}): boolean {
  return (
    input.access.executionPolicy === "full-access" &&
    input.access.fullAccessSandbox === true &&
    (input.driverKind === undefined || !fullAccessSandboxSupported(input.driverKind))
  );
}

/**
 * Why Octant-operated tools, terminals, checks, Project actions, and host
 * operations refuse on behalf of a Windows Strict launch or turn.
 */
export const WINDOWS_SANDBOX_OPERATION_REFUSAL =
  "This operation cannot run inside the Windows sandbox yet.";

/**
 * Why a host operation that serves no admitted Windows Strict launch (such as
 * an unconfigured catalog read) refuses on a Windows host.
 */
export const WINDOWS_SANDBOX_MISSING_REASON =
  "This needs Octant's sandbox, which Windows does not have yet for this operation. Turn Strict off, or run it on a Mac or Linux host.";

/**
 * Why one of Octant's own terminals or commands at `access` refuses on this
 * host, or undefined when it may run. The caller passes the level the work
 * runs at (a turn's clamped level, not only the thread's stored one), the
 * thread's resolved Strict value, and the host's own platform. A caller that
 * cannot say whether the work is Strict gets Strict's answer.
 */
export function hostSandboxRefusal(input: {
  readonly platform: string | undefined;
  readonly access: ThreadAccess;
  readonly strict?: boolean | undefined;
}): string | undefined {
  if (input.platform !== "win32") return undefined;
  return input.strict !== false ||
    input.access.strict === true ||
    (input.access.executionPolicy === "full-access" && input.access.fullAccessSandbox === true)
    ? WINDOWS_SANDBOX_OPERATION_REFUSAL
    : undefined;
}

/**
 * Why Strict below Full access refuses on a Windows host. Phase 1 admits
 * verified native Codex at Full access only; every lower level keeps refusing
 * by name until its runtime is verified.
 */
export const WINDOWS_STRICT_REFUSAL =
  "Windows Strict currently works only at Full access with Codex. Switch to Full access with Codex, turn Strict off to use the provider's own approvals, or run on a Mac or Linux host.";

/** Why Chat under Strict refuses on a Windows host. */
export const WINDOWS_STRICT_FOLDERLESS_REFUSAL =
  "Windows Strict does not support text conversations yet. Turn Strict off for this thread, or run it on a Mac or Linux host.";

/** Why a legacy Full-access-only sandbox record without canonical Strict refuses on Windows. */
export const WINDOWS_KEPT_SANDBOX_REFUSAL =
  "The legacy Full access sandbox setting is not supported on Windows. Turn it off, or use Strict with Codex at Full access.";

/** Why a command shim or script executable refuses under Windows Strict. */
export const WINDOWS_STRICT_SHIM_REFUSAL =
  "Command shims and scripts are not verified for Windows Strict yet. Point Settings at the native codex.exe instead, turn Strict off, or run on a Mac or Linux host.";

/** Why proxy-only or relay network limits refuse under Windows Strict. */
export const WINDOWS_STRICT_NETWORK_REFUSAL =
  "The requested network limits are not supported by the Windows sandbox.";

function windowsStrictRuntimeLabel(driverKind: ProviderDriverKind | undefined): string {
  if (driverKind === undefined) return "This runtime";
  if (driverKind === "claude") return "Claude Code";
  if (driverKind === "opencode") return "OpenCode";
  if (driverKind === "pi") return "Pi";
  if (driverKind === "oh-my-pi") return "Oh My Pi";
  if (driverKind === "acp-agent" || isAcpAgentKind(driverKind)) return "ACP agents";
  if (isNativeHarnessDriverKind(driverKind)) return "Octant Harness";
  return "This runtime";
}

/**
 * Why a non-Codex runtime refuses under Windows Strict at Full access. Each
 * runtime keeps refusing by name until its Windows Strict path is verified.
 */
export function windowsStrictRuntimeRefusal(driverKind?: ProviderDriverKind): string {
  const label = windowsStrictRuntimeLabel(driverKind);
  const verb = label === "ACP agents" ? "are" : "is";
  return `${label} ${verb} not verified for Windows Strict yet. Choose a supported Codex installation at Full access, turn Strict off, or run on a Mac or Linux host.`;
}

/**
 * Whether a provider turn is admitted to Windows Strict, phase 1: native
 * Windows, canonical Strict on, Full access, Work or Code, and Codex.
 */
export function isWindowsStrictConfinedTurn(input: {
  readonly platform: string | undefined;
  readonly access: ThreadAccess;
  readonly strict: boolean;
  readonly driverKind?: ProviderDriverKind | undefined;
  readonly mode?: ThreadRoute | undefined;
}): boolean {
  return (
    input.platform === "win32" &&
    (input.strict || input.access.strict === true) &&
    input.access.executionPolicy === "full-access" &&
    input.mode !== THREAD_ROUTE.text &&
    input.driverKind === "codex"
  );
}

/**
 * Why a provider turn at `access` refuses on this host, or undefined when it
 * may start. On Windows outside Strict, every level runs with the provider's
 * own approvals and no Octant sandbox claimed. Under canonical Strict, phase 1
 * admits Full access with Codex (its commands in Codex's own sandbox) and refuses every
 * other provider or level by name. Legacy `fullAccessSandbox` without
 * canonical Strict is refused rather than reused or silently run unconfined.
 * Octant's own terminals and commands keep {@link hostSandboxRefusal}.
 */
export function hostProviderTurnRefusal(input: {
  readonly platform: string | undefined;
  readonly access: ThreadAccess;
  readonly strict: boolean;
  readonly driverKind?: ProviderDriverKind | undefined;
}): string | undefined {
  if (input.platform !== "win32") return undefined;
  if (input.strict || input.access.strict === true) {
    if (input.access.executionPolicy !== "full-access") return WINDOWS_STRICT_REFUSAL;
    return input.driverKind === "codex" ? undefined : windowsStrictRuntimeRefusal(input.driverKind);
  }
  if (input.access.executionPolicy === "full-access") {
    return input.access.fullAccessSandbox === true ? WINDOWS_KEPT_SANDBOX_REFUSAL : undefined;
  }
  return undefined;
}

/**
 * How one provider launch runs on a Windows host, decided from that launch's
 * own mode, level, driver kind and Strict value, so no earlier launch or cached
 * read admits another. `confined` starts verified native Codex at Full access
 * with its commands in Codex's own elevated sandbox; `unconfined` starts
 * outside Strict with no Octant sandbox (at Full access with no approvals, or
 * below it / in Chat with the provider's own rules and approvals). A launch
 * that does not say whether it is Strict is Strict outside open Full access.
 */
export type WindowsProviderLaunch =
  | { readonly status: "unconfined"; readonly approvals: "none" | "provider" }
  | { readonly status: "confined" }
  | { readonly status: "refused"; readonly reason: string };

export function windowsProviderLaunch(input: {
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly fullAccessSandbox?: boolean | undefined;
  readonly strict?: boolean | undefined;
  readonly driverKind?: ProviderDriverKind | undefined;
}): WindowsProviderLaunch {
  if (input.strict === true) {
    if (input.mode === THREAD_ROUTE.text)
      return { status: "refused", reason: WINDOWS_STRICT_FOLDERLESS_REFUSAL };
    if (input.executionPolicy !== "full-access") {
      return { status: "refused", reason: WINDOWS_STRICT_REFUSAL };
    }
    if (input.driverKind === "codex") return { status: "confined" };
    return { status: "refused", reason: windowsStrictRuntimeRefusal(input.driverKind) };
  }
  if (input.fullAccessSandbox === true) {
    return { status: "refused", reason: WINDOWS_KEPT_SANDBOX_REFUSAL };
  }
  if (input.mode === THREAD_ROUTE.text) {
    return input.strict === false
      ? { status: "unconfined", approvals: "provider" }
      : { status: "refused", reason: WINDOWS_STRICT_FOLDERLESS_REFUSAL };
  }
  if (input.executionPolicy === "full-access") {
    return { status: "unconfined", approvals: "none" };
  }
  if (input.strict !== false) return { status: "refused", reason: WINDOWS_STRICT_REFUSAL };
  return { status: "unconfined", approvals: "provider" };
}

/**
 * Whether a provider launch below Full access on a host with Octant's sandbox
 * runs without it, as on Windows: the provider's own permission modes and the
 * approvals it asks Octant for hold the thread's level (maintainer decision,
 * 2026-11-21). It holds for Work and Code outside Strict, unless the thread
 * keeps the sandbox, a sandbox policy is chosen, or the launch is a readiness
 * check. Chat (no folder) and Plan (writes nothing) keep Octant's sandbox,
 * since there it enforces the mode itself rather than an approval. Other ACP
 * clients and coding workspaces run providers this way.
 */
export function providerHoldsLevelWithoutSandbox(input: {
  readonly mode: ThreadRoute;
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly strict?: boolean | undefined;
  readonly fullAccessSandbox?: boolean | undefined;
  readonly sandboxPolicySelected?: boolean | undefined;
  readonly purpose?: "probe" | "session" | undefined;
}): boolean {
  return (
    input.strict === false &&
    input.fullAccessSandbox !== true &&
    input.sandboxPolicySelected !== true &&
    input.purpose !== "probe" &&
    (input.mode === THREAD_ROUTE.folder || input.mode === THREAD_ROUTE.checkout) &&
    input.executionPolicy !== "plan"
  );
}

/**
 * Whether a Windows host reads a provider's version and model catalog with no
 * Octant sandbox, for a read that serves no one thread: while new threads start
 * at open Full access, or while neither the checkout nor the folder default in
 * Settings is Strict, since the turns such a read serves then run unconfined.
 */
export function hostReadsProviderCatalogUnconfined(input: {
  readonly [THREAD_ROUTE.checkout]?:
    | {
        readonly defaultExecutionPolicy: ProviderExecutionPolicy;
        readonly defaultFullAccessSandbox?: boolean | undefined;
        readonly defaultStrict?: boolean | undefined;
      }
    | undefined;
  readonly [THREAD_ROUTE.folder]?:
    | {
        readonly defaultAccess: FolderThreadAccess;
        readonly defaultFullAccessSandbox?: boolean | undefined;
        readonly defaultStrict?: boolean | undefined;
      }
    | undefined;
}): boolean {
  return (
    hostStartsThreadsAtOpenFullAccess(input) ||
    (input[THREAD_ROUTE.checkout]?.defaultStrict !== true &&
      input[THREAD_ROUTE.folder]?.defaultStrict !== true)
  );
}

/**
 * Whether this host starts new threads at Full access with the sandbox off:
 * The default access on Settings › Threads, for general or for folder threads, with
 * the sandbox not kept. Choosing either shows the one-time Full access
 * warning. A Windows host reads a provider's model catalog unconfined only
 * then, because that catalog serves turns that run unconfined.
 */
export function hostStartsThreadsAtOpenFullAccess(input: {
  readonly [THREAD_ROUTE.checkout]?:
    | {
        readonly defaultExecutionPolicy: ProviderExecutionPolicy;
        readonly defaultFullAccessSandbox?: boolean | undefined;
      }
    | undefined;
  readonly [THREAD_ROUTE.folder]?:
    | {
        readonly defaultAccess: FolderThreadAccess;
        readonly defaultFullAccessSandbox?: boolean | undefined;
      }
    | undefined;
}): boolean {
  const checkout = input[THREAD_ROUTE.checkout];
  const folder = input[THREAD_ROUTE.folder];
  return (
    (checkout?.defaultExecutionPolicy === "full-access" &&
      checkout.defaultFullAccessSandbox !== true) ||
    (folder?.defaultAccess === "full-access" && folder.defaultFullAccessSandbox !== true)
  );
}

/** The picker's words for a stored posture. */
export function permissionModeOf(access: ThreadAccess): PermissionMode {
  switch (access.executionPolicy) {
    case "plan":
      return "plan";
    case "full-access":
      return "full-access";
    case "auto-accept-edits":
      return "accept-edits";
    case "approval-gated":
      return access.autoApprove === true ? "auto" : "ask-first";
  }
}

/** The posture a picker choice stores. */
export function threadAccessOf(mode: PermissionMode): {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly autoApprove: boolean;
} {
  switch (mode) {
    case "auto":
      return { executionPolicy: "approval-gated", autoApprove: true };
    case "ask-first":
      return { executionPolicy: "approval-gated", autoApprove: false };
    case "accept-edits":
      return { executionPolicy: "auto-accept-edits", autoApprove: false };
    case "plan":
      return { executionPolicy: "plan", autoApprove: false };
    case "full-access":
      return { executionPolicy: "full-access", autoApprove: false };
  }
}

/**
 * The posture a folder thread's access stores. Work and Code share one
 * capability set, so a Work level runs a session exactly as the same Code
 * mode does, Plan included.
 */
export function folderAccessOf(access: FolderThreadAccess): {
  readonly executionPolicy: ProviderExecutionPolicy;
  readonly autoApprove: boolean;
} {
  switch (access) {
    case "ask-first":
      return { executionPolicy: "approval-gated", autoApprove: false };
    case "auto":
      return { executionPolicy: "approval-gated", autoApprove: true };
    case "auto-accept-edits":
      return { executionPolicy: "auto-accept-edits", autoApprove: false };
    case "full-access":
      return { executionPolicy: "full-access", autoApprove: false };
    case "plan":
      return { executionPolicy: "plan", autoApprove: false };
  }
}

/**
 * Whether `access` asks for no more than `ceiling`. Plan is within every
 * level and holds only itself; Ask first is within every other level and
 * Full access holds every level; Auto and Accept edits widen different things
 * (who answers, and which writes ask), so neither holds the other.
 */
export function folderThreadAccessWithin(
  access: FolderThreadAccess,
  ceiling: FolderThreadAccess,
): boolean {
  if (access === ceiling || access === "plan") return true;
  if (ceiling === "plan") return false;
  return access === "ask-first" || ceiling === "full-access";
}

/**
 * The level a turn runs at when its caller's authority (a goal-loop round, a
 * routine, a delegation) is `ceiling`: the thread's own when the ceiling
 * holds it, else the ceiling when the thread holds that, else Ask first.
 */
export function clampFolderThreadAccess(
  thread: FolderThreadAccess,
  ceiling: FolderThreadAccess,
): FolderThreadAccess {
  if (folderThreadAccessWithin(thread, ceiling)) return thread;
  if (folderThreadAccessWithin(ceiling, thread)) return ceiling;
  return "ask-first";
}

/**
 * Whether a Project whose highest level is `limit` lets a thread run at
 * `mode`. No limit allows every level. Plan and Ask first are always allowed,
 * and Auto and Accept edits stand or fall together, since neither holds the
 * other.
 */
export function levelWithinProjectLimit(
  mode: PermissionMode,
  limit: ProjectAccessLimit | undefined,
): boolean {
  switch (limit) {
    case undefined:
      return true;
    case "no-full-access":
      return mode !== "full-access";
    case "ask-first":
      return mode === "ask-first" || mode === "plan";
  }
}

/**
 * The level a thread runs at under its Project's highest level: its own when
 * the limit allows it, else Ask first, so nothing is granted in its place.
 */
export function clampToProjectLimit(
  mode: PermissionMode,
  limit: ProjectAccessLimit | undefined,
): PermissionMode {
  return levelWithinProjectLimit(mode, limit) ? mode : "ask-first";
}

/**
 * A thread, or a turn of it, held to its Project's highest level: unchanged
 * when the limit allows its level, else at Ask first, where neither a
 * reviewer nor the Full access choices apply.
 */
export function accessWithinProjectLimit<T extends ThreadAccess>(
  access: T,
  limit: ProjectAccessLimit | undefined,
): T {
  if (levelWithinProjectLimit(permissionModeOf(access), limit)) return access;
  return { ...access, executionPolicy: "approval-gated", autoApprove: false };
}

/** A Work level held to its Project's highest level, as `clampToProjectLimit` does for a mode. */
export function folderThreadAccessWithinProjectLimit(
  access: FolderThreadAccess,
  limit: ProjectAccessLimit | undefined,
): FolderThreadAccess {
  return levelWithinProjectLimit(permissionModeOfFolderThreadAccess(access), limit)
    ? access
    : "ask-first";
}

/** What a Project's highest level is called, where it is set and where it refuses. */
export function projectAccessLimitName(limit: ProjectAccessLimit | undefined): string {
  switch (limit) {
    case undefined:
      return "Any level";
    case "no-full-access":
      return `${accessLevelName("auto")} or ${accessLevelName("accept-edits")}`;
    case "ask-first":
      return accessLevelName("ask-first");
  }
}

/** Why a level above the Project's highest cannot be chosen; absent when it can. */
export function projectLimitRefusal(
  mode: PermissionMode,
  limit: ProjectAccessLimit | undefined,
): string | undefined {
  return levelWithinProjectLimit(mode, limit)
    ? undefined
    : `${accessLevelName(mode)} is above this Project's highest level, ${projectAccessLimitName(limit)}. Change it on the Project's page.`;
}

/**
 * The Work default (Settings › Threads, a folder Project's start mode) a Code mode
 * picker choice stands for, Plan included.
 */
export function folderThreadAccessOfPermissionMode(mode: PermissionMode): FolderDefaultAccess {
  switch (mode) {
    case "auto":
      return "auto";
    case "ask-first":
      return "ask-first";
    case "accept-edits":
      return "auto-accept-edits";
    case "full-access":
      return "full-access";
    case "plan":
      return "plan";
  }
}

/** The level a folder thread's mode picker choice sets, Plan included. */
export function folderAccessOfMode(mode: PermissionMode): FolderThreadAccess {
  return folderThreadAccessOfPermissionMode(mode);
}

/**
 * The level a folder Project's new threads start at: the Project's own mode,
 * else Settings › Threads, which reads as Ask first until it is first
 * saved, as a new folder thread itself does.
 */
export function folderProjectNewThreadAccess(
  project: {
    readonly defaultPermissionMode?: PermissionMode | undefined;
    readonly accessLimit?: ProjectAccessLimit | undefined;
  },
  folderDefaultAccess: FolderThreadAccess | undefined,
): FolderThreadAccess {
  const mode =
    project.defaultPermissionMode ??
    permissionModeOfFolderThreadAccess(folderDefaultAccess ?? DEFAULT_FOLDER_THREAD_ACCESS);
  return folderAccessOfMode(clampToProjectLimit(mode, project.accessLimit));
}

/** The Code mode picker choice a Work access stands for. */
export function permissionModeOfFolderThreadAccess(access: FolderThreadAccess): PermissionMode {
  switch (access) {
    case "auto":
      return "auto";
    case "ask-first":
      return "ask-first";
    case "auto-accept-edits":
      return "accept-edits";
    case "full-access":
      return "full-access";
    case "plan":
      return "plan";
  }
}

/**
 * Where an agent's ask to change a folder thread's level takes it, as
 * `levelChangeTarget` does for Code: entering Plan remembers the level it
 * left, never Full access, which only the person chooses; leaving Plan
 * returns there, or to Ask first when nothing guarded was recorded.
 */
export function workLevelChangeTarget(
  thread: {
    readonly access: FolderThreadAccess;
    readonly planReturnAccess?: FolderThreadAccess | undefined;
  },
  kind: "enter-plan" | "exit-plan",
): { readonly to: FolderThreadAccess; readonly planReturnAccess?: WorkPlanReturnAccess } {
  if (kind === "enter-plan")
    return { to: "plan", planReturnAccess: workPlanReturnOf(thread.access) };
  return { to: workPlanReturnOf(thread.planReturnAccess ?? "ask-first") };
}

/** The guarded level a thread leaving `access` for Plan comes back to. */
export function workPlanReturnOf(access: FolderThreadAccess): WorkPlanReturnAccess {
  return access === "full-access" || access === "plan" ? "ask-first" : access;
}

/**
 * What a folder turn records about the level it ran at: shell and Git follow
 * the level as they do in Code (Plan grants neither; at most a sandbox holds
 * a shell to read-only programs), and a Full access turn runs with no OS
 * sandbox. Worktrees, pull requests and Code checkouts stay Code's.
 */
export function folderTurnCapabilityFacts(
  access: FolderThreadAccess,
  fullAccessSandbox = false,
): FolderTurnCapabilityFacts {
  const level = guardrailLevelOf(folderAccessOf(access));
  const shell = access === "plan" ? "denied" : level;
  return {
    workspace: "project-backed",
    confinement:
      level === "full-access" && !fullAccessSandbox ? "unconfined" : "project-root-confined",
    shell,
    git: shell,
    worktree: "denied",
    pullRequest: "denied",
    code: "denied",
  };
}

/**
 * The level a stored posture is at. Today's postures map onto it:
 * approval-gated and auto-accept-edits are Guarded, either one with the
 * provider's reviewer delegated is Provider review, and `full-access` is Full
 * access, whichever retired form (Trusted, or Off with its `sandboxOff`
 * stamp) a journal wrote it in. Plan is read-only at Guarded.
 */
export function guardrailLevelOf(access: ThreadAccess): GuardrailLevel {
  if (access.executionPolicy === "full-access") return "full-access";
  if (access.executionPolicy === "plan") return "guarded";
  return access.autoApprove === true ? "provider-review" : "guarded";
}

/**
 * The one answer to "how is this thread guarded?" for a given provider: who
 * sandboxes it, who approves, what network it gets, and whether outside
 * content gates irreversible calls. Every surface that prints or enforces a
 * level reads it from here.
 */
export function resolveGuardrail(input: {
  readonly access: ThreadAccess;
  readonly capabilities: GuardrailCapabilities;
  readonly mode?: ToolActionAuthority["mode"];
  /** The person's Auto reviewer choice: the Project's, else Settings'. */
  readonly reviewer?: AutoReviewer | undefined;
}): GuardrailResolution {
  const surfaceMode = input.mode ?? THREAD_ROUTE.checkout;
  const mode = permissionModeOf(input.access);
  const level = guardrailLevelOf(input.access);
  const readOnly = input.access.executionPolicy === "plan";
  const sandboxedFullAccess =
    input.access.executionPolicy === "full-access" && input.access.fullAccessSandbox === true;
  const egress = guardrailEgress(surfaceMode, input.access.executionPolicy, sandboxedFullAccess);
  const ownSandbox = input.capabilities.providerSandbox;
  const reviewer = resolveAutoReviewer({
    chosen: input.reviewer,
    providerReview: input.capabilities.providerReview,
    shield: input.capabilities.shield,
  });
  if (level === "provider-review" && reviewer.status === "none") {
    return {
      status: "unsupported",
      mode: "auto",
      reason: reviewer.reason,
      fallback: {
        status: "supported",
        level: "guarded",
        mode: "ask-first",
        readOnly: false,
        folderEditsWaived: input.access.executionPolicy === "auto-accept-edits",
        sandbox: ownSandbox ? "both" : "octant",
        approver: "person",
        egress,
        outsideContent: "gates",
      },
    };
  }
  switch (level) {
    case "guarded":
    case "provider-review":
      return {
        status: "supported",
        level,
        mode,
        readOnly,
        folderEditsWaived: input.access.executionPolicy === "auto-accept-edits",
        sandbox: ownSandbox ? "both" : "octant",
        approver:
          level !== "provider-review"
            ? "person"
            : reviewer.status === "reviewer" && reviewer.reviewer === "octant-shield"
              ? "octant-shield"
              : "provider-review",
        egress,
        outsideContent: "gates",
      };
    case "full-access":
      // What Full access means in the providers' own apps: no sandbox, Octant's
      // or the provider's, and nobody asked. Network is open. The opt-in
      // `fullAccessSandbox` flag keeps Octant's confinement and proxied egress
      // while leaving every approval answered allow.
      return {
        status: "supported",
        level,
        mode,
        readOnly: false,
        folderEditsWaived: true,
        sandbox: sandboxedFullAccess ? (ownSandbox ? "both" : "octant") : "none",
        approver: "none",
        egress,
        outsideContent: "recorded",
      };
  }
}

/** The Auto reviewer a thread's person chose: its Project's, else Settings'. */
export function chosenAutoReviewer(input: {
  readonly project?: { readonly autoReviewer?: AutoReviewer | undefined } | undefined;
  readonly settings?: { readonly autoReviewer?: AutoReviewer | undefined } | undefined;
}): AutoReviewer | undefined {
  return input.project?.autoReviewer ?? input.settings?.autoReviewer;
}

/**
 * Runtimes whose approval prompts reach Octant before the call runs, so
 * Octant Shield can answer them: the Octant Harness, whose tool calls pass
 * Octant's approval path, the Anthropic and OpenAI coding runtimes
 * (`canUseTool`, app-server approval requests), OpenCode (`permission.asked`),
 * every ACP agent (`session/request_permission`), and Pi (its extension's
 * confirmation).
 */
export function shieldRoutesApprovals(driverKind: ProviderDriverKind): boolean {
  if (
    isNativeHarnessDriverKind(driverKind) ||
    isAcpAgentKind(driverKind) ||
    driverKind === "acp-agent"
  )
    return true;
  return (
    driverKind === "claude" ||
    driverKind === "codex" ||
    driverKind === "opencode" ||
    driverKind === "pi" ||
    driverKind === "oh-my-pi"
  );
}

/**
 * Whether Octant Shield answers this thread's approval prompts: Auto on a
 * prompting posture, with Shield the reviewer that runs. Everywhere else the
 * prompts go to the person, the provider's own reviewer, or nobody (Full
 * access).
 */
export function shieldReviewsPrompts(input: {
  readonly access: ThreadAccess;
  readonly capabilities: GuardrailCapabilities;
  readonly reviewer?: AutoReviewer | undefined;
}): boolean {
  const posture = input.access.executionPolicy;
  if (posture !== "approval-gated" && posture !== "auto-accept-edits") return false;
  const resolved = resolveGuardrail(input);
  return resolved.status === "supported" && resolved.approver === "octant-shield";
}

/**
 * Approved egress defaults (2026-08-12): Chat and Plan get none; Work and Code
 * at a prompting posture get provider endpoints only; Work and Code at Full
 * access are unrestricted. Work and Code are guarded identically
 * (2026-10-31), so Work's egress follows the level as Code's does. The
 * Seatbelt builder materializes it.
 */
function guardrailEgress(
  mode: ToolActionAuthority["mode"],
  executionPolicy: ProviderExecutionPolicy,
  sandboxedFullAccess = false,
): ToolNetworkEgressPolicy {
  if (mode === THREAD_ROUTE.text) return "none";
  if (executionPolicy === "plan") return "none";
  // Auto-accepting edits says nothing about the network, so it keeps exactly
  // the egress approval-gated Code already has.
  if (executionPolicy === "approval-gated" || executionPolicy === "auto-accept-edits") {
    return "provider-endpoints-only";
  }
  // Full access opens the network, unless the thread opted into the sandbox,
  // which keeps the same proxied egress the guarded levels have.
  if (executionPolicy === "full-access" && sandboxedFullAccess) return "provider-endpoints-only";
  return "unrestricted";
}

/**
 * The mode a new thread in this Project starts in: the Project's own choice,
 * then a Project that remembered Full access before Project modes existed,
 * then Settings, held to the Project's highest level.
 */
export function defaultPermissionModeFor(input: {
  readonly project?:
    | {
        readonly defaultPermissionMode?: PermissionMode | undefined;
        readonly codeAccessPersistence?: "current-session" | "project-default" | undefined;
        readonly accessLimit?: ProjectAccessLimit | undefined;
      }
    | undefined;
  readonly settings: {
    readonly defaultExecutionPolicy: ProviderExecutionPolicy;
    readonly defaultAutoApprove?: boolean | undefined;
  };
}): PermissionMode {
  const mode =
    input.project?.defaultPermissionMode ??
    (input.project?.codeAccessPersistence === "project-default"
      ? "full-access"
      : permissionModeOf({
          executionPolicy: input.settings.defaultExecutionPolicy,
          autoApprove: input.settings.defaultAutoApprove,
        }));
  return clampToProjectLimit(mode, input.project?.accessLimit);
}

/**
 * Whether outside content is recorded only: Work or Code at Full access, where
 * the mark tags the tool row and the thread card and never asks or blocks.
 * It follows the level the thread runs at, so a person turns the gate down
 * for one thread, or for a Project's new threads, by setting that scope's
 * level, and back up the same way. Chat never reaches Full access.
 */
export function outsideContentRecordedOnly(input: {
  readonly mode: ToolActionAuthority["mode"];
  readonly executionPolicy: ThreadAccess["executionPolicy"];
}): boolean {
  if (input.mode === THREAD_ROUTE.text) return false;
  const guardrail = resolveGuardrail({
    access: { executionPolicy: input.executionPolicy },
    capabilities: { providerReview: true, providerSandbox: false },
    mode: input.mode,
  });
  return guardrail.status === "supported" && guardrail.outsideContent === "recorded";
}

/**
 * Whether moving from one mode to another lowers the guardrail and so is
 * journaled. Ask first and Plan are the most guarded postures, so a move to
 * either never counts. Auto and Accept edits each waive something different
 * (who answers, which writes ask) and neither holds the other, so a move
 * between them counts too: the record errs toward more of the person's
 * changes being kept.
 */
export function guardrailLowered(from: PermissionMode, to: PermissionMode): boolean {
  return from !== to && to !== "ask-first" && to !== "plan";
}

/**
 * Whether a thread's level moved strictly up the level order (Plan, Ask first,
 * Auto or Accept edits, Full access): the new level holds the old one and
 * more. A move between Auto and Accept edits is sideways, since neither holds
 * the other, so it is not a raise. A change notice is raised only for this.
 */
export function threadAccessRaised(from: PermissionMode, to: PermissionMode): boolean {
  return (
    from !== to &&
    folderThreadAccessWithin(
      folderThreadAccessOfPermissionMode(from),
      folderThreadAccessOfPermissionMode(to),
    ) &&
    !folderThreadAccessWithin(
      folderThreadAccessOfPermissionMode(to),
      folderThreadAccessOfPermissionMode(from),
    )
  );
}

/**
 * Whether a new thread that starts at Full access keeps the sandbox, when the
 * request that created it did not say: the Project's choice, else Settings',
 * else off (Full access stays open, as it always was).
 */
export function defaultFullAccessSandboxFor(input: {
  readonly project?:
    | {
        readonly defaultStrict?: boolean | undefined;
        readonly defaultFullAccessSandbox?: boolean | undefined;
      }
    | undefined;
  readonly settings?:
    | {
        readonly defaultStrict?: boolean | undefined;
        readonly defaultFullAccessSandbox?: boolean | undefined;
      }
    | undefined;
}): boolean {
  if (input.project?.defaultStrict !== undefined) return false;
  if (input.project?.defaultFullAccessSandbox !== undefined)
    return input.project.defaultFullAccessSandbox;
  if (input.settings?.defaultStrict !== undefined) return false;
  return input.settings?.defaultFullAccessSandbox ?? false;
}

/** Why the host refuses `octant agent --full-access` for a thread Strict covers. */
export const STRICT_REFUSES_FULL_ACCESS_RUN_FLAG =
  "Strict is on for this thread, and Strict refuses the per-run Full access flag. Turn Strict off for the thread, its Project or in Settings to use it.";

/**
 * Whether Strict is on for one launch or call: the thread's own choice, else
 * its Project's, else Settings', else off. Read at each launch and each call,
 * never stamped on the thread, so a thread that never chose follows its
 * Project and Settings as they are now. Strict restores the protections Octant
 * adds beside a provider's own (Architecture: "Octant adds no restrictions of
 * its own unless Strict is on"); off, the provider's own settings decide.
 */
export function resolveStrict(input: {
  readonly thread?: { readonly strict?: boolean | undefined } | undefined;
  readonly project?: { readonly defaultStrict?: boolean | undefined } | undefined;
  readonly settings?: { readonly defaultStrict?: boolean | undefined } | undefined;
}): boolean {
  return (
    input.thread?.strict ?? input.project?.defaultStrict ?? input.settings?.defaultStrict ?? false
  );
}

/**
 * The mode a new folder thread starts in: the Project's own choice, else Work's
 * default in Settings, else Ask first, held to the Project's highest level.
 */
export function defaultWorkPermissionModeFor(input: {
  readonly project?:
    | {
        readonly defaultPermissionMode?: PermissionMode | undefined;
        readonly accessLimit?: ProjectAccessLimit | undefined;
      }
    | undefined;
  readonly settings?: { readonly defaultAccess: FolderThreadAccess } | undefined;
}): PermissionMode {
  return clampToProjectLimit(
    input.project?.defaultPermissionMode ??
      permissionModeOf(folderAccessOf(input.settings?.defaultAccess ?? "ask-first")),
    input.project?.accessLimit,
  );
}

export type GuardrailLevelScope = "global" | "project" | "thread";

/**
 * Where a thread's level in force comes from. A thread keeps the level it
 * started with, so the scope is read from the settings as they stand: a level
 * equal to its Project's override is the Project's, else one equal to the
 * global default is the global one, else the person set it on the thread.
 */
export function guardrailScopeOf(input: {
  readonly mode: PermissionMode;
  readonly projectDefault?: PermissionMode | undefined;
  readonly globalDefault: PermissionMode;
}): GuardrailLevelScope {
  if (input.projectDefault !== undefined) {
    return input.mode === input.projectDefault ? "project" : "thread";
  }
  return input.mode === input.globalDefault ? "global" : "thread";
}

/** Why an allow answered after the thread's posture changed is refused. */
export const APPROVAL_POSTURE_CHANGED_MESSAGE =
  "This thread's permissions changed since this was asked, so it asks again.";

/** Why an answer to an ask that nothing waits on any more is refused. */
export const APPROVAL_NOT_WAITING_MESSAGE =
  "This request is no longer waiting for an answer. It was answered, withdrawn, or its turn ended.";

/** Why an answer to a question that nothing waits on any more is refused. */
export const QUESTION_NOT_WAITING_MESSAGE =
  "This question is no longer waiting for an answer. It was answered, withdrawn, or its turn ended.";

/** Why an allow is refused while the thread or its turn is in Plan. */
export const APPROVAL_REFUSED_IN_PLAN_MESSAGE =
  "Plan can't approve this. Deny it, or leave Plan and send a new message.";

/** Why an answer is refused when the provider session that asked is gone. */
export const APPROVAL_SESSION_GONE_MESSAGE =
  "The provider session that asked is no longer connected, so the answer could not be delivered.";

/**
 * The posture a pending approval is asked under, as one comparable value: the
 * mode, who answers prompts, the Full access sandbox, how long a grant lasts,
 * and the coordinator gate. Two asks under the same posture read the same.
 */
export function approvalPostureOf(
  access: ThreadAccess & {
    readonly permissionPersistence?: string | undefined;
    readonly coordinator?: boolean | undefined;
  },
): string {
  return JSON.stringify([
    access.executionPolicy,
    access.autoApprove === true,
    access.fullAccessSandbox === true,
    access.permissionPersistence ?? null,
    access.coordinator === true,
  ]);
}

/** A folder thread's posture for {@link approvalPostureOf}: its access level and sandbox. */
export function workApprovalPostureOf(thread: {
  readonly access: FolderThreadAccess;
  readonly fullAccessSandbox?: boolean | undefined;
}): string {
  return approvalPostureOf({
    ...folderAccessOf(thread.access),
    fullAccessSandbox: thread.fullAccessSandbox,
  });
}

/**
 * Whether a person's answer to a pending approval may reach the provider. An
 * allow given under a wider posture must not take effect after the person
 * narrowed it, and an allow given under any other posture than the one the
 * thread holds now was not decided against it, so either is asked again under
 * the current posture. A denial never widens and is delivered as given. A
 * posture that cannot be read matches nothing.
 */
export function approvalAnswerUnderPosture(input: {
  readonly approved: boolean;
  readonly askedUnder: string | undefined;
  readonly current: string | undefined;
}): "deliver" | "ask-again" {
  if (!input.approved) return "deliver";
  return input.askedUnder !== undefined && input.askedUnder === input.current
    ? "deliver"
    : "ask-again";
}
