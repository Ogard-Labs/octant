import type {
  GoalLoop,
  GoalLoopCommand,
  GoalLoopRound,
  ThreadGoalCommand,
  ThreadGoalUpdated,
} from "@octant/contracts";
import {
  createGoalClient,
  GoalClientFailure,
  type GoalClient,
  type ThreadGoalProjection,
} from "./goalClient";
import {
  createGoalLoopClient,
  GoalLoopClientFailure,
  type GoalLoopClient,
  type GoalLoopProjection,
} from "./goalLoopClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";

/*
 * A thread's Goal and its loop over a phone's paired session. The computer
 * takes these only from a device that acts as its own person, and it decides
 * every change; no window capability is sent.
 */

/** A read of a Goal surface a computer may be too old to have, or may refuse this phone. */
export type MobileGoalRead<T> =
  | { readonly status: "ready"; readonly projection: T }
  /** The computer has no such route for a phone: it runs an older Octant. */
  | { readonly status: "unsupported" }
  /** The computer has the route and does not take it from this phone. */
  | { readonly status: "refused" }
  | { readonly status: "unavailable" };

function clientOptions(transport: MobileRemoteTransport) {
  return {
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    windowCapability: "",
    fetch: createMobileProductFetch(transport),
  };
}

function goalClient(transport: MobileRemoteTransport): GoalClient {
  return createGoalClient(clientOptions(transport));
}

function loopClient(transport: MobileRemoteTransport): GoalLoopClient {
  return createGoalLoopClient(clientOptions(transport));
}

function unread(status: number | undefined): Exclude<MobileGoalRead<never>, { status: "ready" }> {
  if (status === 404) return { status: "unsupported" };
  if (status === 401 || status === 403) return { status: "refused" };
  return { status: "unavailable" };
}

export async function readMobileThreadGoal(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<MobileGoalRead<ThreadGoalProjection>> {
  try {
    return { status: "ready", projection: await goalClient(transport).read(threadId) };
  } catch (error) {
    return unread(error instanceof GoalClientFailure ? error.status : undefined);
  }
}

/** `stale`: this phone was behind the computer, so it reads again before asking anew. */
export type MobileGoalRefusal = {
  readonly status: "refused";
  readonly message: string;
  readonly stale: boolean;
};

export async function executeMobileThreadGoalCommand(
  transport: MobileRemoteTransport,
  command: ThreadGoalCommand,
): Promise<
  { readonly status: "updated"; readonly projection: ThreadGoalUpdated } | MobileGoalRefusal
> {
  try {
    return { status: "updated", projection: await goalClient(transport).execute(command) };
  } catch (error) {
    return error instanceof GoalClientFailure
      ? { status: "refused", message: error.message, stale: error.category === "stale" }
      : { status: "refused", message: "Goal command failed.", stale: false };
  }
}

export async function readMobileGoalLoop(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<MobileGoalRead<GoalLoopProjection>> {
  try {
    return { status: "ready", projection: await loopClient(transport).read(threadId) };
  } catch (error) {
    return unread(error instanceof GoalLoopClientFailure ? error.status : undefined);
  }
}

export async function executeMobileGoalLoopCommand(
  transport: MobileRemoteTransport,
  command: GoalLoopCommand,
): Promise<
  | {
      readonly status: "updated";
      readonly loop: GoalLoop;
      readonly rounds: ReadonlyArray<GoalLoopRound>;
    }
  | MobileGoalRefusal
> {
  try {
    const result = await loopClient(transport).execute(command);
    return result.kind === "goal-loop"
      ? { status: "updated", loop: result.loop, rounds: result.rounds }
      : {
          status: "refused",
          message: result.message,
          stale: result.reason === "stale-version",
        };
  } catch (error) {
    return {
      status: "refused",
      message: error instanceof GoalLoopClientFailure ? error.message : "The loop command failed.",
      stale: false,
    };
  }
}
