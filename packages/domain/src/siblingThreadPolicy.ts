import type {
  HubMemberId,
  OctantMode,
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
  MAX_SIBLING_THREAD_WAIT_MS,
  decodeProjectId,
  decodeRemoteSiblingThreadReference,
  decodeSiblingThreadId,
  decodeSiblingThreadReference,
} from "@octant/contracts";
import { HubMemberId as HubMemberIdSchema } from "@octant/contracts";
import { Schema } from "effect";

const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberIdSchema);

/**
 * Pure policy for the threads tool: which operations a turn is offered, which
 * threads a Work or Code turn may list, read, and wait on, how a reference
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

/** Whether the caller asks for status (`list`, `wait`) or transcript text (`read`). */
export type SiblingThreadReadDepth = "status" | "text";

/** Where the calling turn stands. */
export interface SiblingThreadCaller {
  readonly threadId: SiblingThreadId;
  /** Absent for a thread outside any Project, which reads nothing. */
  readonly projectId: ProjectId | undefined;
  readonly mode: OctantMode;
  /**
   * True only for turns started by a person (local window or person-paired
   * device) and a coordinator's own turns. Absent or false holds the caller to
   * its own Project (routines, message wakes, delegated work, outside agents).
   */
  readonly widerView?: boolean;
  /**
   * True only for Navigator's conversation: the host's own Chat thread, which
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
  readonly mode: OctantMode;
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
   * Whether the person enabled "Agents in other Projects may read threads here"
   * on the target Project. Off (false/undefined) by default.
   */
  readonly crossProjectThreadReadsEnabled?: boolean;
}

/**
 * One pure same-host admission rule for `list`, `wait`, and `read`:
 * - Work and Code only (never Chat, never self, never closed).
 * - Same Project: allowed when the Project's provider rule does not refuse.
 * - Another Project: allowed only when the caller has the wider view, its
 *   window can reach the target Project, the target Project's provider rule
 *   admits the caller's model, and — for `text` (`read`) — the target Project's
 *   person explicitly enabled cross-Project thread reads.
 * - Navigator's conversation: every thread its window can reach whose Project's
 *   provider rule admits its model, text included. The per-Project switch
 *   answers for agents working in another Project; Navigator works in none, so
 *   under that switch it could read nothing the person set it up to follow.
 */
export function siblingThreadAccessible(
  caller: SiblingThreadCaller,
  target: SiblingThreadFacts,
  depth: SiblingThreadReadDepth,
): boolean {
  if (target.mode !== "work" && target.mode !== "code") return false;
  if (target.projectId === undefined || target.closed) return false;
  if (String(target.threadId) === String(caller.threadId)) return false;
  if (caller.hostConversation === true) {
    return (
      caller.mode === "chat" &&
      target.windowCanReachProject === true &&
      target.providerRuleAdmitsCaller === true
    );
  }
  if (caller.mode !== "work" && caller.mode !== "code") return false;

  const sameProject =
    caller.projectId !== undefined &&
    String(caller.projectId) === String(target.projectId) &&
    target.mode === caller.mode;
  if (sameProject) {
    return target.providerRuleAdmitsCaller !== false;
  }

  if (caller.widerView !== true) return false;
  if (target.windowCanReachProject !== true) return false;
  if (target.providerRuleAdmitsCaller !== true) return false;
  if (depth === "text") return target.crossProjectThreadReadsEnabled === true;
  return true;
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

/** How long one `wait` blocks: the caller's timeout within the bound, or the default. */
export function siblingThreadWaitMs(requested: number | undefined): number {
  if (requested === undefined || !Number.isFinite(requested)) return DEFAULT_SIBLING_THREAD_WAIT_MS;
  return Math.min(Math.max(Math.trunc(requested), 0), MAX_SIBLING_THREAD_WAIT_MS);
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
 * read-only operations reach every Work and Code turn whose profile names the
 * tool, Plan included, and Navigator's conversation, which is offered nothing
 * else. Messaging is Code to Code or Work to Work, since a
 * Project has one mode: it is withheld in Plan, from a mode whose turns the
 * host does not carry messages into (a message there would never arrive), and
 * from a profile that does not name it. `board` is
 * the designated planner's alone. `help` comes with any other operation and
 * never alone, so a turn with nothing it may do is offered no tool at all.
 */
export function threadsToolOperations(input: {
  readonly mode: OctantMode;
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
  /**
   * Whether the host would let this turn ask to move its own thread into a
   * worktree: a turn a person attends, on a checkout the thread shares with
   * its Project. The person is asked every time, at every level.
   */
  readonly worktreeMoveOffered?: boolean;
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
   * Whether the turn is Navigator's own conversation, the one Chat thread the
   * tool reaches. It reads and waits; it messages, starts, and moves nothing.
   */
  readonly hostConversation?: boolean;
}): ReadonlyArray<ThreadsToolOperation> {
  if (input.mode === "chat" && input.hostConversation === true) {
    return input.profileAllowsRead ? ["help", "list", "read", "wait"] : [];
  }
  if (input.mode !== "work" && input.mode !== "code") return [];
  const operations: ThreadsToolOperation[] = [];
  if (input.profileAllowsRead) operations.push("list", "read", "wait");
  if (
    input.profileAllowsRead &&
    (input.extendedLifecycleOffered === true || input.searchOffered === true)
  ) {
    operations.push("search");
  }
  if (input.profileAllowsRead && input.extendedLifecycleOffered === true && input.mode === "code") {
    operations.push("worktree-status", "worktree-list");
  }
  const writingLevel = input.coordinatorLevel ?? input.posture;
  if (input.messagingCarried && input.profileAllowsSend && writingLevel !== "plan") {
    operations.push("send", "acknowledge", "receipts");
  }
  if (input.mode === "code" && input.plannerThread && input.profileAllowsBoard) {
    operations.push("board");
  }
  if (
    input.mode === "code" &&
    input.coordinatorLevel !== undefined &&
    input.coordinatorLevel !== "plan" &&
    input.profileAllowsStart === true
  ) {
    operations.push("start");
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
    input.mode === "code" &&
    input.worktreeMoveOffered === true &&
    input.posture !== "plan" &&
    input.profileAllowsRead
  ) {
    operations.push("move-to-worktree");
  }
  return operations.length === 0 ? [] : ["help", ...operations];
}
