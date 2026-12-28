import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  AutomationListResponse,
  automationIsFollowUp,
  decodeHostAnswer,
  type AutomationSummary,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const ROUTINE_PAGE_LIMIT = 100;
/**
 * A Project's whole list is read page by page, as a window does, because the
 * host orders it by last change and counts archived routines too: one page
 * would let a busy Project's older routine drop out of its own thread's list.
 * The bound keeps a pathological Project from turning one read into a long walk.
 */
const MAX_ROUTINE_PAGES = 10;

/** One routine a thread set up, as a paired phone shows it and may change it. */
export interface MobileThreadRoutine {
  readonly id: string;
  readonly name: string;
  readonly trigger: AutomationSummary["trigger"];
  readonly paused: boolean;
  readonly nextDueAt: string | null;
  /** A one-time turn sent back into this thread, not a new thread. */
  readonly followUp: boolean;
  /** What a change to it carries, so one made elsewhere since is not overwritten. */
  readonly version: number;
}

/**
 * What reading a thread's routines came to. A refusal, a failed read, and a
 * list cut short are answers a caller has to handle, so none of them is thrown.
 */
export type MobileThreadRoutinesResult =
  | { readonly status: "loaded"; readonly routines: ReadonlyArray<MobileThreadRoutine> }
  /**
   * The Project has more routines than one read walks, so the list may leave
   * out one of this thread's; what was read is still true.
   */
  | { readonly status: "truncated"; readonly routines: ReadonlyArray<MobileThreadRoutine> }
  /** The host does not allow this device to read routines. */
  | { readonly status: "refused" }
  /** The host could not be reached, or answered with something that is not a routine list. */
  | { readonly status: "failed"; readonly reason: "unreachable" | "unavailable" | "invalid" };

/**
 * The enabled and paused routines this thread created or follows up with, read
 * from the host over the paired session. The host decides which of them this
 * device may read and change. A routine the Project lists for another thread is
 * left out, and so is a follow-up whose one run has started. A refused or
 * failed read comes back as a value and never throws.
 */
export async function loadMobileThreadRoutines(
  transport: MobileRemoteTransport,
  thread: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: string;
  },
): Promise<MobileThreadRoutinesResult> {
  const kept: AutomationSummary[] = [];
  let cursor: string | undefined;
  let truncated = false;
  for (let page = 0; page < MAX_ROUTINE_PAGES; page += 1) {
    const query = new URLSearchParams({
      mode: thread.mode,
      limit: String(ROUTINE_PAGE_LIMIT),
    });
    if (thread.projectId !== undefined) query.set("projectId", thread.projectId);
    if (cursor !== undefined) query.set("cursor", cursor);
    let response: Response;
    try {
      response = await transport.authenticatedFetch({
        method: "GET",
        path: "/api/automations/list",
        query: `?${query.toString()}`,
      });
    } catch {
      return { status: "failed", reason: "unreachable" };
    }
    if (response.status === 403) return { status: "refused" };
    if (!response.ok) return { status: "failed", reason: "unavailable" };
    let listed: AutomationListResponse;
    try {
      listed = decodeHostAnswer(AutomationListResponse)(await response.json());
    } catch {
      return { status: "failed", reason: "invalid" };
    }
    // The host could not rebuild its routine history, so an empty list means
    // nothing loaded, not that this thread has none. Reading it as "loaded"
    // would clear what the phone was showing.
    if (listed.historyUnavailable === true) return { status: "failed", reason: "unavailable" };
    for (const item of listed.items) {
      if (item.originThreadId === undefined || String(item.originThreadId) !== thread.threadId) {
        continue;
      }
      if (item.lifecycle !== "enabled" && item.lifecycle !== "paused") continue;
      // A follow-up whose one run has started is no longer still to come; a
      // routine that runs each time in this thread stays listed.
      if (automationIsFollowUp(item) && item.latestRunLifecycle !== undefined) continue;
      kept.push(item);
    }
    if (listed.nextCursor === undefined) break;
    cursor = listed.nextCursor;
    truncated = page === MAX_ROUTINE_PAGES - 1;
  }
  const routines = kept
    .sort((left, right) => dueOrder(left) - dueOrder(right))
    .map((item) => ({
      id: String(item.id),
      name: item.displayName,
      trigger: item.trigger,
      paused: item.lifecycle === "paused",
      nextDueAt: item.nextDueAt,
      followUp: automationIsFollowUp(item),
      version: item.version,
    }));
  return truncated ? { status: "truncated", routines } : { status: "loaded", routines };
}

function dueOrder(item: AutomationSummary): number {
  return item.nextDueAt === null ? Number.POSITIVE_INFINITY : Date.parse(item.nextDueAt);
}
