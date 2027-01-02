import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  HubMemberId,
  ThreadRoute,
  ProjectId,
  RemoteSiblingThreadReference,
  SiblingThreadAction,
  SiblingThreadId,
  SiblingThreadReference,
  SiblingThreadRefuseReason,
  ThreadsToolOperation,
} from "@octant/contracts";
import {
  DEFAULT_SIBLING_THREAD_WAIT_MS,
  MAX_SIBLING_THREAD_LIST_ROWS,
  MAX_SIBLING_THREAD_READS_PER_TURN,
  MAX_SIBLING_THREAD_WAITS_PER_TURN,
  DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
  decodeProjectId,
  decodeRemoteSiblingThreadReference,
  decodeSiblingThreadId,
  decodeSiblingThreadReference,
} from "@octant/contracts";
import { HubMemberId as HubMemberIdSchema } from "@octant/contracts";
import type {
  ProjectCrossProjectThreadReads,
  ProjectProviderPolicy,
  ProviderExecutionPolicy,
  FolderThreadAccess,
} from "@octant/contracts";
import { Schema } from "effect";
import { clampFolderThreadAccess, folderThreadAccessWithin } from "./guardrailPolicy";
import { effectiveProjectProviderPolicy } from "./projectProviderPolicy";

const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberIdSchema);

/**
 * Pure policy for the threads tool: which operations a turn is offered, which
 * threads a folder or checkout turn may list, read, and wait on, how a reference
 * resolves, and the per-turn bounds. Nothing here reads storage or grants
 * authority; the host supplies the facts on every call and owns the taint,
 * the journal, the transcript read, and message delivery.
 */

/**
 * The one sentence every reference outside the readable set refuses with. An
 * unknown or malformed reference, a thread of another Project, the caller, a
 * child run, and a thread completed, archived, or deleted since it was listed
 * all read the same, so a refusal never confirms that a thread exists.
 */
export const SIBLING_THREAD_UNREACHABLE = "That thread cannot be read from this thread.";

/**
 * The one sentence every thread action refuses with when its target is
 * outside what the caller may act on: an unknown reference, a text thread, a
 * Project the window cannot reach, one whose provider rule does not admit the
 * caller, and one whose person turned agents from other Projects off all read
 * the same, so a refusal never confirms that a thread exists.
 */
export const SIBLING_THREAD_UNACTIONABLE = "That thread cannot be changed from this thread.";

/** Whether the caller asks for status (`list`, `wait`) or transcript text (`read`). */
export type SiblingThreadReadDepth = "status" | "text";

/** Where the calling turn stands. */
export interface SiblingThreadCaller {
  readonly threadId: SiblingThreadId;
  /** Absent for a thread outside any Project, which reads nothing. */
  readonly projectId: ProjectId | undefined;
  readonly mode: ThreadRoute;
  /**
   * True for every running folder and checkout turn on this host: a person's, a
   * routine's, a message wake's, a launched thread's. Absent or false holds
   * the caller to its own Project (outside agents).
   */
  readonly widerView?: boolean;
  /**
   * True only for Navigator's conversation: the host's own text thread, which
   * stands in no Project and which the person asks about all of their work.
   */
  readonly hostConversation?: boolean;
}

/**
 * One thread the host resolved. Only real threads resolve: a child run is
 * not a thread here and never reaches this policy, the same as for agent
 * messaging, so its id refuses as an unknown one.
 */
export interface SiblingThreadFacts {
  readonly threadId: SiblingThreadId;
  readonly projectId: ProjectId | undefined;
  readonly mode: ThreadRoute;
  /** Completed or archived. A deleted thread does not resolve at all. */
  readonly closed: boolean;
  /**
   * Whether the calling turn's window can reach the target's Project. Required
   * for any cross-Project access; absent reads as false outside same-Project.
   */
  readonly windowCanReachProject?: boolean;
  /**
   * Whether the target Project's provider rule admits the calling thread's
   * provider and model. Absent reads as true only for same-Project legacy
   * callers without provider-policy facts; cross-Project requires explicit true.
   */
  readonly providerRuleAdmitsCaller?: boolean;
  /**
   * Whether "Agents in other Projects may read and work with threads here" is
   * on for the target Project, as {@link crossProjectThreadsOpen} reads it.
   */
  readonly crossProjectThreadReadsEnabled?: boolean;
  /** Present only between a coordinator and a worker it started. */
  readonly coordinatorReach?: CoordinatorReach;
}

/**
 * What the caller may do with a thread it is joined to as coordinator and
 * worker. The scope the person recorded stands in for the wider view and for
 * the window's reach here, and for no other thread. `directs` is a coordinator
 * and its own worker in another Project. `answers` is that worker looking back:
 * it may message its coordinator, and anything more follows the rule for every
 * thread. `closed` is a pair that may not exchange a message now.
 */
export type CoordinatorReach = "directs" | "answers" | "closed";

/**
 * Whether agents in other Projects on this host may read and act on the
 * threads of a Project. The person's explicit choice wins. Never set, it is on,
 * except on a Project that carries a provider rule: that Project stays closed
 * until its person turns the switch on, because of the hard line that nothing
 * leaves unless the person sent it or chose where it goes, and a caller from
 * another Project is a destination the rule's person never chose.
 */
export function crossProjectThreadsOpen(project: {
  readonly crossProjectThreadReads?: ProjectCrossProjectThreadReads | undefined;
  readonly providerPolicy?: ProjectProviderPolicy | undefined;
}): boolean {
  if (project.crossProjectThreadReads !== undefined) {
    return project.crossProjectThreadReads === "enabled";
  }
  return effectiveProjectProviderPolicy(project).mode === "all";
}

/**
 * One pure same-host admission rule for `list`, `wait`, and `read`:
 * - Work and Code only (never Chat, never self, never closed).
 * - Same Project: allowed when the Project's provider rule does not refuse.
 * - Another Project: allowed only when the caller has the wider view, its
 *   window can reach the target Project, the target Project's provider rule
 *   admits the caller's model, and that Project's switch is on
 *   ({@link crossProjectThreadsOpen}), at both depths: a Project its person
 *   turned off shows agents in other Projects nothing.
 * - Navigator's conversation: every thread its window can reach whose Project's
 *   provider rule admits its model, text included. The per-Project switch
 *   answers for agents working in another Project; Navigator works in none, so
 *   under that switch it could read nothing the person set it up to follow.
 */
export function siblingThreadAccessible(
  caller: SiblingThreadCaller,
  target: SiblingThreadFacts,
  // Both depths decide alike now; callers still name the depth they read at.
  _depth: SiblingThreadReadDepth,
): boolean {
  if (target.mode !== THREAD_ROUTE.folder && target.mode !== THREAD_ROUTE.checkout) return false;
  if (target.projectId === undefined || target.closed) return false;
  if (String(target.threadId) === String(caller.threadId)) return false;
  if (caller.hostConversation === true) {
    return (
      caller.mode === THREAD_ROUTE.text &&
      target.windowCanReachProject === true &&
      target.providerRuleAdmitsCaller === true
    );
  }
  if (caller.mode !== THREAD_ROUTE.folder && caller.mode !== THREAD_ROUTE.checkout) return false;

  const sameProject =
    caller.projectId !== undefined &&
    String(caller.projectId) === String(target.projectId) &&
    target.mode === caller.mode;
  if (sameProject) {
    return target.providerRuleAdmitsCaller !== false;
  }

  if (caller.widerView !== true || target.coordinatorReach === "closed") return false;
  if (target.coordinatorReach === "directs") return true;
  if (target.windowCanReachProject !== true) return false;
  if (target.providerRuleAdmitsCaller !== true) return false;
  return target.crossProjectThreadReadsEnabled === true;
}

/**
 * Whether a running folder or checkout turn may take a thread action on the target,
 * or launch a thread in the target's Project. In its own
 * Project and mode the caller acts as built. Elsewhere on this host it acts
 * only where it reads, as {@link siblingThreadAccessible} decides: it has the
 * wider view, its window reaches that Project, that Project's provider rule
 * admits the caller's model, and its person left agents from other Projects on
 * ({@link crossProjectThreadsOpen}). A closed thread stays actionable, so an
 * agent can reopen or unarchive it; text threads and Navigator never are.
 */
export function siblingThreadActionable(
  caller: SiblingThreadCaller,
  target: Pick<
    SiblingThreadFacts,
    | "projectId"
    | "mode"
    | "windowCanReachProject"
    | "providerRuleAdmitsCaller"
    | "crossProjectThreadReadsEnabled"
    | "coordinatorReach"
  >,
): boolean {
  if (caller.hostConversation === true) return false;
  if (caller.mode !== THREAD_ROUTE.folder && caller.mode !== THREAD_ROUTE.checkout) return false;
  if (target.mode !== THREAD_ROUTE.folder && target.mode !== THREAD_ROUTE.checkout) return false;
  if (caller.projectId === undefined || target.projectId === undefined) return false;
  if (String(caller.projectId) === String(target.projectId) && target.mode === caller.mode) {
    return target.providerRuleAdmitsCaller !== false;
  }
  if (caller.widerView !== true || target.coordinatorReach === "closed") return false;
  if (target.coordinatorReach === "directs") return true;
  return (
    target.windowCanReachProject === true &&
    target.providerRuleAdmitsCaller === true &&
    target.crossProjectThreadReadsEnabled === true
  );
}

/** A provider instance, whether it is ready to run now, and the models it lists, in its own order. */
export interface OfferedProviderModels {
  readonly providerInstanceId: string;
  readonly displayName?: string | undefined;
  readonly driverKind?: string | undefined;
  readonly enabled?: boolean | undefined;
  /** Why the provider runs no threads now though it is on, in words for whoever named it. */
  readonly threadsRefused?: string | undefined;
  readonly ready: boolean;
  readonly modelIds: ReadonlyArray<string>;
}

/** Why a listed provider starts no thread now, or undefined when nothing keeps it back. */
function offeredProviderRefusal(entry: OfferedProviderModels): string | undefined {
  return entry.enabled === false
    ? `Provider "${entry.displayName ?? entry.providerInstanceId}" is disabled on this host.`
    : entry.threadsRefused;
}

/**
 * Resolves a provider target supplied by an agent or prompt: either an exact
 * `providerInstanceId` or a unique case-insensitive `displayName` (such as
 * `"Claude Aurora"`). Returns `undefined` when nothing matches, or `"ambiguous"`
 * if multiple entries share the same folded display name.
 */
export function resolveProviderInstanceIdentifier<
  T extends {
    readonly providerInstanceId: string;
    readonly displayName?: string | undefined;
  },
>(requested: string, candidates: ReadonlyArray<T>): T | "ambiguous" | undefined {
  const exact = candidates.find((entry) => entry.providerInstanceId === requested);
  if (exact !== undefined) return exact;
  const folded = requested.trim().toLowerCase();
  if (folded.length === 0) return undefined;
  const byName = candidates.filter(
    (entry) => entry.displayName !== undefined && entry.displayName.trim().toLowerCase() === folded,
  );
  if (byName.length === 1) return byName[0];
  return byName.length > 1 ? "ambiguous" : undefined;
}

/**
 * The provider and model a thread an agent launches runs on, when the launch
 * names one half of the pair. Filling the other half from a default of another
 * provider would create a thread whose first turn fails after it exists and
 * after any card was approved. A named provider takes the launch's own model
 * (`fallback`: the caller's in its own Project, Settings' default in another)
 * when that model is the provider's, and otherwise the first model the
 * provider lists: an agent provider records no default model of its own. A
 * named model takes the one ready provider that lists it, or, when no ready
 * one does, the one unready provider that lists it, so the person hears that
 * provider's own reason at start instead of a refusal that hides it. A
 * provider that lists no model, and a model that none or several providers
 * list, refuse with words that name the choice. A pair named whole is
 * refused only where the host knows it cannot run: no such provider, or one
 * whose listed models leave the model out. A provider merely not ready keeps
 * its pair. A launch naming neither is left as it is.
 */
export function launchModelPair(input: {
  readonly providerInstanceId?: string | undefined;
  readonly modelId?: string | undefined;
  readonly fallback: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  readonly offered: ReadonlyArray<OfferedProviderModels>;
}):
  | { readonly status: "unnamed" }
  | { readonly status: "named"; readonly providerInstanceId: string; readonly modelId: string }
  | { readonly status: "refused"; readonly message: string } {
  const { providerInstanceId, modelId, fallback, offered } = input;
  const describeOffered = (entry: OfferedProviderModels): string =>
    entry.displayName !== undefined && entry.displayName !== entry.providerInstanceId
      ? `${entry.displayName} (${entry.providerInstanceId})`
      : entry.providerInstanceId;
  if (providerInstanceId !== undefined && modelId !== undefined) {
    const resolved = resolveProviderInstanceIdentifier(providerInstanceId, offered);
    if (resolved === "ambiguous") {
      return {
        status: "refused",
        message: `Multiple providers match "${providerInstanceId}"; name its exact providerInstanceId.`,
      };
    }
    if (resolved === undefined) {
      return {
        status: "refused",
        message: `No provider "${providerInstanceId}" is set up on this host; name one it lists.`,
      };
    }
    const off = offeredProviderRefusal(resolved);
    if (off !== undefined) return { status: "refused", message: off };
    // A provider still listing nothing (its models not yet read) says nothing against the pair.
    if (resolved.modelIds.length > 0 && !resolved.modelIds.includes(modelId)) {
      return {
        status: "refused",
        message: `Provider "${describeOffered(resolved)}" does not list model "${modelId}"; name a model it lists, or the provider that lists yours.`,
      };
    }
    return { status: "named", providerInstanceId: resolved.providerInstanceId, modelId };
  }
  if (providerInstanceId !== undefined) {
    const resolved = resolveProviderInstanceIdentifier(providerInstanceId, offered);
    if (resolved === "ambiguous") {
      return {
        status: "refused",
        message: `Multiple providers match "${providerInstanceId}"; name its exact providerInstanceId.`,
      };
    }
    const off = resolved === undefined ? undefined : offeredProviderRefusal(resolved);
    if (off !== undefined) return { status: "refused", message: off };
    const targetId = resolved?.providerInstanceId ?? providerInstanceId;
    const own =
      fallback !== undefined &&
      fallback.providerInstanceId === targetId &&
      (resolved === undefined || resolved.modelIds.includes(fallback.modelId))
        ? fallback.modelId
        : resolved?.modelIds[0];
    return own === undefined
      ? {
          status: "refused",
          message: `Provider "${
            resolved === undefined ? providerInstanceId : describeOffered(resolved)
          }" lists no model to start a thread on; name providerInstanceId and modelId together.`,
        }
      : { status: "named", providerInstanceId: targetId, modelId: own };
  }
  if (modelId === undefined) return { status: "unnamed" };
  const named = modelId;
  const activeOffered = offered.filter((entry) => offeredProviderRefusal(entry) === undefined);
  const pool = activeOffered.some((entry) => entry.modelIds.includes(named))
    ? activeOffered
    : offered;
  const listing = pool.filter((entry) => entry.modelIds.includes(named));
  const ready = listing.filter((entry) => entry.ready);
  const offering = ready.length > 0 ? ready : listing;
  const only = offering.length === 1 ? offering[0] : undefined;
  if (only !== undefined) {
    return { status: "named", providerInstanceId: only.providerInstanceId, modelId: named };
  }
  return {
    status: "refused",
    message:
      offering.length === 0
        ? `No provider lists model "${named}"; name a model a provider offers, with its providerInstanceId.`
        : `Model "${named}" is offered by ${offering
            .map(describeOffered)
            .join(" and ")}; name providerInstanceId too.`,
  };
}

/**
 * A bare Code posture in the Work vocabulary the launch rules compare in.
 * Approval-gated reads as Ask first, the lower of the two levels it can stand
 * for; a caller that knows its thread's Auto passes that instead.
 */
export function folderThreadAccessOfPosture(posture: ProviderExecutionPolicy): FolderThreadAccess {
  return posture === "approval-gated" ? "ask-first" : posture;
}

/**
 * The level a thread an agent launches in another Project starts at, and
 * whether that launch asks first. A named level above the caller's asks, as
 * in the caller's own Project: a thread above its caller is a lowered
 * guardrail the journal records with who allowed it. With none named, the
 * thread gets the lower of the caller's level and New thread's level there,
 * so a launch never starts a thread above either.
 */
export function crossProjectLaunchLevel(input: {
  readonly named?: FolderThreadAccess | undefined;
  readonly caller: FolderThreadAccess;
  readonly newThread: FolderThreadAccess;
}): { readonly level: FolderThreadAccess; readonly asks: boolean } {
  if (input.named !== undefined) {
    return { level: input.named, asks: !folderThreadAccessWithin(input.named, input.caller) };
  }
  return { level: clampFolderThreadAccess(input.newThread, input.caller), asks: false };
}

/**
 * Whether the caller may see a thread at status depth (same-Project or wider
 * view). Kept as an alias over {@link siblingThreadAccessible} for existing
 * same-Project callers.
 */
export function siblingThreadReadable(
  caller: SiblingThreadCaller,
  target: SiblingThreadFacts,
): boolean {
  return siblingThreadAccessible(caller, target, "status");
}

/** The reference `list` returns for a readable local thread. */
export function siblingThreadReference(target: {
  readonly threadId: SiblingThreadId;
  readonly projectId: ProjectId;
}): SiblingThreadReference {
  return decodeSiblingThreadReference(`${String(target.threadId)}@${String(target.projectId)}`);
}

/** The reference `list` returns for a thread on another hub member. */
export function remoteSiblingThreadReference(target: {
  readonly threadId: SiblingThreadId;
  readonly projectId: ProjectId;
  readonly memberId: HubMemberId;
}): RemoteSiblingThreadReference {
  return decodeRemoteSiblingThreadReference(
    `${String(target.threadId)}@${String(target.projectId)}@${String(target.memberId)}`,
  );
}

/**
 * The thread and Project a local reference names, or `undefined` for text that
 * is not a local reference.
 */
export function parseSiblingThreadReference(
  reference: string,
): { readonly threadId: SiblingThreadId; readonly projectId: ProjectId } | undefined {
  try {
    const [threadId, projectId] = decodeSiblingThreadReference(reference).split("@");
    return { threadId: decodeSiblingThreadId(threadId), projectId: decodeProjectId(projectId) };
  } catch {
    return undefined;
  }
}

/**
 * The thread, Project, and member a remote reference names, or `undefined` for
 * text that is not `<thread id>@<project id>@<member id>`.
 */
export function parseRemoteSiblingThreadReference(reference: string):
  | {
      readonly threadId: SiblingThreadId;
      readonly projectId: ProjectId;
      readonly memberId: HubMemberId;
    }
  | undefined {
  try {
    const [threadId, projectId, memberId] =
      decodeRemoteSiblingThreadReference(reference).split("@");
    return {
      threadId: decodeSiblingThreadId(threadId),
      projectId: decodeProjectId(projectId),
      memberId: decodeHubMemberId(memberId),
    };
  } catch {
    return undefined;
  }
}

export type ParsedSiblingThreadReference =
  | {
      readonly kind: "local";
      readonly threadId: SiblingThreadId;
      readonly projectId: ProjectId;
    }
  | {
      readonly kind: "remote";
      readonly threadId: SiblingThreadId;
      readonly projectId: ProjectId;
      readonly memberId: HubMemberId;
    };

/** Parse either a local `<thread>@<project>` or remote `<thread>@<project>@<member>` reference. */
export function parseAnySiblingThreadReference(
  reference: string,
): ParsedSiblingThreadReference | undefined {
  const local = parseSiblingThreadReference(reference);
  if (local !== undefined) return { kind: "local", ...local };
  const remote = parseRemoteSiblingThreadReference(reference);
  if (remote !== undefined) return { kind: "remote", ...remote };
  return undefined;
}

export type SiblingThreadTargetDecision =
  | { readonly status: "admitted"; readonly target: SiblingThreadFacts }
  | {
      readonly status: "refused";
      readonly reason: Extract<SiblingThreadRefuseReason, "unauthorized">;
      readonly message: string;
    };

/**
 * Resolve a local `read` or `wait` reference against the thread the host found
 * for it now. The reference must name exactly that thread and its Project, and
 * the thread must be accessible at `depth`; every other case is the same refusal.
 */
export function decideSiblingThreadTarget(input: {
  readonly caller: SiblingThreadCaller;
  readonly reference: string;
  readonly target: SiblingThreadFacts | undefined;
  readonly depth?: SiblingThreadReadDepth;
}): SiblingThreadTargetDecision {
  const named = parseSiblingThreadReference(input.reference);
  const depth = input.depth ?? "status";
  if (
    named === undefined ||
    input.target === undefined ||
    String(named.threadId) !== String(input.target.threadId) ||
    String(named.projectId) !== String(input.target.projectId) ||
    !siblingThreadAccessible(input.caller, input.target, depth)
  ) {
    return { status: "refused", reason: "unauthorized", message: SIBLING_THREAD_UNREACHABLE };
  }
  return { status: "admitted", target: input.target };
}

/**
 * The rows `list` returns: the accessible threads among the host's candidates,
 * most recently changed first, at most {@link MAX_SIBLING_THREAD_LIST_ROWS},
 * with `truncated` saying whether any accessible thread was left out.
 */
export function listSiblingThreads<
  T extends SiblingThreadFacts & { readonly stateChangedAt: string },
>(
  caller: SiblingThreadCaller,
  candidates: ReadonlyArray<T>,
): { readonly threads: ReadonlyArray<T>; readonly truncated: boolean } {
  const readable = candidates
    .filter((candidate) => siblingThreadAccessible(caller, candidate, "status"))
    .toSorted(
      (left, right) =>
        Date.parse(right.stateChangedAt) - Date.parse(left.stateChangedAt) ||
        String(left.threadId).localeCompare(String(right.threadId)),
    );
  return {
    threads: readable.slice(0, MAX_SIBLING_THREAD_LIST_ROWS),
    truncated: readable.length > MAX_SIBLING_THREAD_LIST_ROWS,
  };
}

export type SiblingThreadCallDecision =
  | { readonly status: "admitted" }
  | {
      readonly status: "refused";
      readonly reason: Extract<SiblingThreadRefuseReason, "rate-limited">;
      readonly message: string;
    };

/**
 * Whether this turn may make another call of `action`, given the calls of
 * each kind it has already made. `list` is not counted: it returns titles and
 * states only, and the reads it leads to are. Outside Strict there is no cap;
 * under Strict the per-turn Settings limits (default 8 reads and 4 waits) hold.
 * Absent `strict` reads as Strict.
 */
export function decideSiblingThreadCall(input: {
  readonly action: SiblingThreadAction;
  readonly readsThisTurn: number;
  readonly waitsThisTurn: number;
  readonly strict?: boolean;
  readonly readLimit?: number;
  readonly waitLimit?: number;
}): SiblingThreadCallDecision {
  if (input.strict === false) return { status: "admitted" };
  const readLimit = input.readLimit ?? MAX_SIBLING_THREAD_READS_PER_TURN;
  const waitLimit = input.waitLimit ?? MAX_SIBLING_THREAD_WAITS_PER_TURN;
  if (input.action === "read" && input.readsThisTurn >= readLimit) {
    return {
      status: "refused",
      reason: "rate-limited",
      message: `This turn has already read ${String(readLimit)} threads.`,
    };
  }
  if (input.action === "wait" && input.waitsThisTurn >= waitLimit) {
    return {
      status: "refused",
      reason: "rate-limited",
      message: `This turn has already waited ${String(waitLimit)} times.`,
    };
  }
  return { status: "admitted" };
}

/**
 * How long one `wait` blocks: the caller's timeout, or the default, within the
 * person's wait limit.
 */
export function siblingThreadWaitMs(
  requested: number | undefined,
  limitMs: number = DEFAULT_SIBLING_THREAD_WAIT_LIMIT_MS,
): number {
  if (requested === undefined || !Number.isFinite(requested)) {
    return Math.min(DEFAULT_SIBLING_THREAD_WAIT_MS, limitMs);
  }
  return Math.min(Math.max(Math.trunc(requested), 0), limitMs);
}

/**
 * Whether an action brings text another thread wrote into the caller's turn,
 * and so must mark the caller with `thread.external-content-ingested@1`
 * before it returns. A title is such text, so `list` does; `wait` returns a
 * closed set of states and does not.
 */
export function siblingThreadActionIngestsContent(action: SiblingThreadAction): boolean {
  return action !== "wait";
}

/**
 * The operations one turn is offered, in the order its enum lists them. The
 * read-only operations reach every folder and checkout turn whose profile names the
 * tool, Plan included, and Navigator's conversation, which is offered nothing
 * else. Messaging is Code to Code or Work to Work, since a
 * Project has one mode: it is withheld in Plan, from a mode whose turns the
 * host does not carry messages into (a message there would never arrive), and
 * from a profile that does not name it. `board` is
 * the designated planner's alone. `help` comes with any other operation and
 * never alone, so a turn with nothing it may do is offered no tool at all.
 */
export function threadsToolOperations(input: {
  readonly mode: ThreadRoute;
  /** The turn's access posture now; `undefined` where the mode has no Plan. */
  readonly posture: string | undefined;
  readonly profileAllowsRead: boolean;
  readonly profileAllowsSend: boolean;
  readonly profileAllowsBoard: boolean;
  /** Whether the host carries messages into this mode's turns. */
  readonly messagingCarried: boolean;
  readonly plannerThread: boolean;
  /**
   * The thread's own stored level when it is a coordinator, `undefined`
   * otherwise. Under Strict a coordinator's turn runs under Plan's read-only
   * gate whatever that level is, so its messaging and `start` follow the
   * level a person gave the thread, not the turn's posture; a coordinator a
   * person set to Plan gets neither.
   */
  readonly coordinatorLevel?: string;
  readonly profileAllowsStart?: boolean;
  /** True when the caller is a worker thread of an active coordinator. */
  readonly workerOfCoordinator?: boolean;
  /**
   * Whether the host would let this turn ask to move its own thread into a
   * worktree: a turn a person attends, on a checkout the thread shares with
   * its Project. The person is asked every time, at every level.
   */
  readonly worktreeMoveOffered?: boolean;
  readonly moveRequestOffered?: boolean;
  /**
   * Whether the host exposes extended thread lifecycle, queue, search,
   * pending-request, transfer, attachment, and worktree inspection operations.
   */
  readonly extendedLifecycleOffered?: boolean;
  /**
   * Whether the host searches and pages threads for this turn without the
   * extended lifecycle: `search` alone, which reads only what `read` admits.
   */
  readonly searchOffered?: boolean;
  /**
   * Whether the host answers `capabilities` (local and linked-computer provider
   * profiles, models, options, and unavailable targets). Plan-safe.
   */
  readonly capabilitiesOffered?: boolean;
  /**
   * Whether the turn is Navigator's own conversation, the one text thread the
   * tool reaches. It reads and waits; it messages, starts, and moves nothing.
   */
  readonly hostConversation?: boolean;
}): ReadonlyArray<ThreadsToolOperation> {
  if (input.mode === THREAD_ROUTE.text && input.hostConversation === true) {
    return input.profileAllowsRead
      ? [
          "help",
          "list",
          "read",
          "wait",
          ...(input.capabilitiesOffered === true ? (["capabilities"] as const) : []),
        ]
      : [];
  }
  if (input.mode !== THREAD_ROUTE.folder && input.mode !== THREAD_ROUTE.checkout) return [];
  const operations: ThreadsToolOperation[] = [];
  if (input.profileAllowsRead) operations.push("list", "read", "wait");
  if (input.profileAllowsRead && input.capabilitiesOffered === true) {
    operations.push("capabilities");
  }
  if (
    input.profileAllowsRead &&
    (input.extendedLifecycleOffered === true || input.searchOffered === true)
  ) {
    operations.push("search");
  }
  if (
    input.profileAllowsRead &&
    input.extendedLifecycleOffered === true &&
    input.mode === THREAD_ROUTE.checkout
  ) {
    operations.push("worktree-status", "worktree-list");
  }
  if (input.profileAllowsRead && input.moveRequestOffered) operations.push("move");
  const writingLevel = input.coordinatorLevel ?? input.posture;
  if (input.messagingCarried && input.profileAllowsSend && writingLevel !== "plan") {
    operations.push("send", "acknowledge", "receipts");
  }
  if (input.mode === THREAD_ROUTE.checkout && input.plannerThread && input.profileAllowsBoard) {
    operations.push("board");
  }
  if (
    (input.mode === THREAD_ROUTE.checkout || input.mode === THREAD_ROUTE.folder) &&
    input.coordinatorLevel !== undefined &&
    input.coordinatorLevel !== "plan" &&
    input.profileAllowsStart === true
  ) {
    operations.push("start");
  }
  if (
    input.mode === THREAD_ROUTE.checkout &&
    input.workerOfCoordinator === true &&
    input.posture !== "plan" &&
    input.profileAllowsSend
  ) {
    operations.push("escalate");
  }
  if (input.profileAllowsRead && input.extendedLifecycleOffered === true) {
    if (input.posture === "plan") {
      // Advertise lifecycle operation families that support Plan-safe reads;
      // execution enforces read-only sub-actions and refuses mutations in Plan.
      operations.push("configure", "transfer", "queue", "pending-requests");
    } else {
      operations.push(
        ...(input.profileAllowsSend ? (["launch"] as const) : []),
        "interrupt",
        "organize",
        "update",
        "configure",
        "transfer",
        "queue",
        "pending-requests",
        ...(input.profileAllowsSend ? (["attach"] as const) : []),
      );
    }
  }
  if (
    input.mode === THREAD_ROUTE.checkout &&
    input.worktreeMoveOffered === true &&
    input.posture !== "plan" &&
    input.profileAllowsRead
  ) {
    operations.push("move-to-worktree");
  }
  return operations.length === 0 ? [] : ["help", ...operations];
}
