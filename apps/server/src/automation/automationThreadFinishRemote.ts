// Cross-host thread finish-wait target reads and target listings built directly
// on the signed peer thread routes (`POST /api/computers/threads` and
// `POST /api/computers/threads/state`). No peer route starts work and no new
// peer grant exists: the target computer decides its own thread state under
// `readThreads`, and this computer decides whether to arm, wait, fire, or mark
// the wait unavailable.

import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  HubMemberId,
  decodeProjectId,
  decodeSiblingThreadId,
  type AutomationFinishWaitRemoteMember,
  type AutomationFinishWaitTargetCandidate,
  type AutomationMode,
  type HostId,
  type UtcTimestamp,
} from "@octant/contracts";
import { parseRemoteSiblingThreadReference, type ThreadFinishTargetFacts } from "@octant/domain";
import { Schema } from "effect";
import type { RemoteThreadsPort } from "../hub/remoteThreadsClient";

const decodeHubMemberId = Schema.decodeUnknownSync(HubMemberId);

export const REMOTE_FINISH_WAIT_UNSUPPORTED_MESSAGE = "That computer does not answer this yet.";
export const REMOTE_FINISH_WAIT_UNREACHABLE_MESSAGE = "That computer is unreachable right now.";
export const REMOTE_FINISH_WAIT_UNAUTHORIZED_MESSAGE =
  "That thread cannot be checked on that computer.";
export const REMOTE_FINISH_WAIT_RATE_LIMITED_MESSAGE =
  "Too many requests to that computer; wait a moment and try again.";

/**
 * Proof from this host's route layer that a cross-host finish-wait target was
 * verified via `POST /api/computers/threads/state` right before arming.
 */
export interface VerifiedRemoteFinishWaitTarget {
  readonly memberId: string;
  readonly projectId: string;
  readonly threadId: string;
}

export type RemoteFinishWaitTargetRead =
  | {
      readonly kind: "present";
      readonly facts: Extract<ThreadFinishTargetFacts, { readonly kind: "present" }>;
      readonly baselineTurnId?: string;
      readonly baselineTurnAt?: UtcTimestamp;
      readonly baselineDone: boolean;
      readonly memberName?: string;
    }
  | {
      readonly kind: "offline";
      readonly reason: "unreachable" | "rate-limited";
      readonly message: string;
    }
  | {
      readonly kind: "unsupported";
      readonly message: string;
    }
  | {
      readonly kind: "unavailable";
      readonly reason: "member-removed" | "grant-removed";
      readonly message: string;
    };

/**
 * Queries another directly linked computer's `POST /api/computers/threads/state`
 * route for one watched thread and translates its closed-set answer into
 * `ThreadFinishTargetFacts` without touching any remote title or transcript.
 */
export const FINISH_WAIT_PICKER_LIMIT = 200;
export const FINISH_WAIT_MIN_LOCAL_SLOTS = 100;

/**
 * Merges local and remote finish-wait picker targets within the picker bound,
 * reserving at least `minLocal` slots for local threads so a large remote host
 * list can never evict all local threads from the picker.
 */
export function mergeFinishWaitTargetCandidates(
  local: ReadonlyArray<AutomationFinishWaitTargetCandidate>,
  remote: ReadonlyArray<AutomationFinishWaitTargetCandidate>,
  limit = FINISH_WAIT_PICKER_LIMIT,
  minLocal = FINISH_WAIT_MIN_LOCAL_SLOTS,
): ReadonlyArray<AutomationFinishWaitTargetCandidate> {
  const reservedLocal = Math.min(local.length, Math.min(limit, minLocal));
  const remoteBudget = Math.min(remote.length, limit - reservedLocal);
  const localBudget = Math.min(local.length, limit - remoteBudget);
  return [...local.slice(0, localBudget), ...remote.slice(0, remoteBudget)];
}

export async function readRemoteFinishWaitTarget(
  remote: RemoteThreadsPort,
  input: {
    readonly memberId: string;
    readonly threadId: string;
    readonly mode: AutomationMode;
    readonly projectId: string;
    readonly signal?: AbortSignal;
  },
): Promise<RemoteFinishWaitTargetRead> {
  let memberId: HubMemberId;
  let projectId: ReturnType<typeof decodeProjectId>;
  let threadId: ReturnType<typeof decodeSiblingThreadId>;
  try {
    memberId = decodeHubMemberId(input.memberId);
    projectId = decodeProjectId(input.projectId);
    threadId = decodeSiblingThreadId(input.threadId);
  } catch {
    return {
      kind: "unavailable",
      reason: "member-removed",
      message: REMOTE_FINISH_WAIT_UNAUTHORIZED_MESSAGE,
    };
  }
  const member = remote.members().find((entry) => String(entry.memberId) === String(memberId));
  const fetched = await remote.state(
    memberId,
    projectId,
    threadId,
    input.signal === undefined ? undefined : { signal: input.signal },
  );
  if (fetched.status === "refused") {
    switch (fetched.kind) {
      case "unsupported":
        return { kind: "unsupported", message: REMOTE_FINISH_WAIT_UNSUPPORTED_MESSAGE };
      case "rate-limited":
        return {
          kind: "offline",
          reason: "rate-limited",
          message: REMOTE_FINISH_WAIT_RATE_LIMITED_MESSAGE,
        };
      case "unavailable":
        return {
          kind: "offline",
          reason: "unreachable",
          message: REMOTE_FINISH_WAIT_UNREACHABLE_MESSAGE,
        };
      case "unauthorized":
        return {
          kind: "unavailable",
          reason: member === undefined ? "member-removed" : "grant-removed",
          message: REMOTE_FINISH_WAIT_UNAUTHORIZED_MESSAGE,
        };
    }
  }
  const response = fetched.response;
  const latestCompletedTurn =
    response.lastCompletedTurnId !== undefined && response.lastCompletedTurnAt !== undefined
      ? {
          turnId: response.lastCompletedTurnId,
          completedAt: response.lastCompletedTurnAt,
        }
      : undefined;
  const facts: Extract<ThreadFinishTargetFacts, { readonly kind: "present" }> = {
    kind: "present",
    threadId: input.threadId,
    mode: input.mode,
    projectId: input.projectId,
    working: response.state === "working",
    hasOpenRequest: response.state === "waiting",
    hasPendingDecision: false,
    hasQueuedMessage: false,
    done: response.state === "done",
    ...(response.doneAt === undefined ? {} : { doneAt: response.doneAt }),
    ...(latestCompletedTurn === undefined ? {} : { latestCompletedTurn }),
  };
  return {
    kind: "present",
    facts,
    ...(response.lastCompletedTurnId === undefined
      ? {}
      : { baselineTurnId: response.lastCompletedTurnId }),
    ...(response.lastCompletedTurnAt === undefined
      ? {}
      : { baselineTurnAt: response.lastCompletedTurnAt }),
    baselineDone: response.state === "done",
    ...(member === undefined ? {} : { memberName: member.name }),
  };
}

/**
 * Lists open threads on other connected hub computers that grant this host
 * `readThreads`, plus each member's reachability status so the arm picker can
 * explain unreachable, older, or ungranted computers clearly without caching.
 */
export async function listRemoteFinishWaitTargets(remote: RemoteThreadsPort): Promise<{
  readonly targets: ReadonlyArray<AutomationFinishWaitTargetCandidate>;
  readonly remoteMembers: ReadonlyArray<AutomationFinishWaitRemoteMember>;
}> {
  const members = remote.members();
  if (members.length === 0) return { targets: [], remoteMembers: [] };
  const results = await Promise.all(
    members.map(async (member) => {
      const fetched = await remote.list(member.memberId);
      if (fetched.status === "refused") {
        const status: AutomationFinishWaitRemoteMember["status"] =
          fetched.kind === "unsupported"
            ? "unsupported"
            : fetched.kind === "unauthorized"
              ? "unauthorized"
              : "unreachable";
        return {
          member: {
            memberId: String(member.memberId) as HostId,
            name: member.name,
            status,
          },
          targets: [] as ReadonlyArray<AutomationFinishWaitTargetCandidate>,
        };
      }
      const candidates: Array<AutomationFinishWaitTargetCandidate> = [];
      for (const row of fetched.response.threads) {
        const parsed = parseRemoteSiblingThreadReference(row.reference);
        if (parsed === undefined || String(parsed.memberId) !== String(member.memberId)) continue;
        const mode: FolderBoundRoute =
          row.mode ??
          (row.repository !== undefined ||
          row.branch !== undefined ||
          row.ownWorktree === true ||
          row.kind === "coordinator" ||
          row.kind === "worker"
            ? THREAD_ROUTE.checkout
            : THREAD_ROUTE.folder);
        const status: AutomationFinishWaitTargetCandidate["status"] =
          row.state === "waiting-for-person" ? "waiting" : row.state;
        candidates.push({
          threadId: String(parsed.threadId),
          mode,
          projectId: parsed.projectId,
          projectName: row.projectTitle ?? "Project",
          title: row.title,
          status,
          alreadyTurnFinished: row.state === "idle" && row.hasCompletedTurn === true,
          alreadyDone: false,
          hostId: String(member.memberId) as HostId,
          memberId: String(member.memberId) as HostId,
          memberName: member.name,
        });
      }
      return {
        member: {
          memberId: String(member.memberId) as HostId,
          name: member.name,
          status: "available" as const,
        },
        targets: candidates,
      };
    }),
  );
  return {
    targets: results.flatMap((entry) => entry.targets),
    remoteMembers: results.map((entry) => entry.member),
  };
}
