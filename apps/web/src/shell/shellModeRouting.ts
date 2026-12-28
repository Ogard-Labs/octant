import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { INDEFINITE_SNOOZE_UNTIL, snoozeWakeLabel, threadShelf, threadWoke } from "@octant/domain";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ProjectThreadsAccess } from "../projects/ProjectThreadsSection";
import type { ThreadNavigationItem, ThreadRowActivity } from "./navigationModel";
import type { ThreadSearchListingStatus } from "./ThreadSearchOverlay";

/**
 * What a checkout thread's status dot says.
 *
 * A turn parked on the agent's own approval says `attention` before anything
 * else: the thread cannot go on until the person decides, so it is not working.
 * Otherwise a host-projected executing turn lights `working` first: that is the live
 * claim the board reasons from. An open follow-up or waiting/interrupted
 * lifecycle outranks unread when the turn has settled. Idle is the rest.
 */
export function checkoutThreadActivity(thread: {
  readonly awaitingInput?: boolean;
  readonly executing?: boolean;
  readonly followUp?: boolean;
  readonly lifecycle: "active" | "waiting" | "interrupted" | "archived";
  readonly unread?: boolean;
}): ThreadRowActivity {
  if (thread.awaitingInput === true) return "attention";
  if (thread.executing === true) return "working";
  if (thread.followUp === true) return "attention";
  if (thread.lifecycle === "waiting" || thread.lifecycle === "interrupted") return "attention";
  if (thread.unread === true) return "unread";
  return "idle";
}

/**
 * Where a row rests and whether its snooze has ended, from what the row
 * already carries, for Chat, Work, and Code alike. A thread waiting on the
 * person, and a turn ending after a mid-turn snooze, both wake the row early;
 * a follow-up mark does not, or a marked thread could never be snoozed at all.
 *
 * `awaitingInput` is the host's own live signal and nothing else. Code's
 * "waiting" and "interrupted" lifecycle values used to count here too, but
 * they are durable resting states rather than a hand raised since the snooze:
 * the host stores the snooze without consulting them, so reading them here
 * cancelled that snooze on the next render and the row never reached the
 * Snoozed shelf. The status dot still names those states; where the row rests
 * is the person's choice.
 */
export function threadRest(
  thread: {
    readonly completedAt?: string | undefined;
    readonly checkWait?: ThreadNavigationItem["checkWait"];
    readonly snooze?:
      | { readonly until: string; readonly at: string; readonly duringTurn?: boolean | undefined }
      | undefined;
    readonly executing?: boolean | undefined;
    /** A row that already carries its status dot says "working" while a turn runs. */
    readonly activity?: ThreadRowActivity | undefined;
  },
  input: { readonly now: Date; readonly awaitingInput: boolean },
): Pick<ThreadNavigationItem, "shelf" | "woke" | "wakeLabel"> {
  const signals = {
    now: input.now.toISOString(),
    executing: thread.executing === true || thread.activity === "working",
    awaitingInput: input.awaitingInput,
  };
  const shelf = threadShelf(thread, signals);
  return {
    ...(shelf === "active" ? {} : { shelf }),
    ...(threadWoke(thread, signals) ? { woke: true } : {}),
    ...(shelf === "snoozed" && thread.snooze !== undefined
      ? {
          wakeLabel:
            thread.snooze.until === INDEFINITE_SNOOZE_UNTIL
              ? thread.checkWait?.outcome === "waiting"
                ? "Checks"
                : "∞"
              : snoozeWakeLabel(thread.snooze.until, signals.now),
        }
      : {}),
  };
}

/** A missing source must not make an incomplete search look empty. */
export function combinedThreadListing(
  statuses: readonly ThreadSearchListingStatus[],
): ThreadSearchListingStatus {
  if (statuses.includes("unavailable")) return "unavailable";
  return statuses.includes("loading") ? "loading" : "ready";
}

export function threadSearchListingForStatus(
  status: "ready" | "loading" | string,
): ThreadSearchListingStatus {
  return status === "ready" ? "ready" : status === "loading" ? "loading" : "unavailable";
}

export function threadSearchArchivedListingForStatus(
  status: "loading" | "unavailable" | string,
): ThreadSearchListingStatus {
  return status === "loading" ? "loading" : status === "unavailable" ? "unavailable" : "ready";
}

/** Message-body search status; `idle` means nothing was asked yet. */
export function threadSearchContentListingForStatus(
  status: "idle" | "loading" | "ready" | "unavailable" | string,
): ThreadSearchListingStatus {
  return status === "loading" ? "loading" : status === "unavailable" ? "unavailable" : "ready";
}

export function projectThreadsAccessForMode(input: {
  readonly activeMode: ThreadRoute;
  readonly [THREAD_ROUTE.text]: {
    readonly status: string;
    readonly errorMessage?: string;
    readonly onRetry: () => void;
    readonly onSelectThread: (threadId: string) => void;
    /** The sidebar row's own pin, for the Chat Project page's rows. */
    readonly onPinThread?: (threadId: string, pinned: boolean) => void;
    readonly threads: ReadonlyArray<ThreadNavigationItem>;
  };
  readonly [THREAD_ROUTE.checkout]: {
    readonly status: string;
    readonly errorMessage?: string;
    readonly onRetry: () => void;
    readonly onSelectThread: (navigationId: string) => void;
    readonly threads: ReadonlyArray<ThreadNavigationItem>;
  };
  readonly [THREAD_ROUTE.folder]: {
    readonly status: string;
    readonly errorMessage?: string;
    readonly onRetry: () => void;
    readonly onSelectThread: (navigationId: string) => void;
    /** The sidebar row's own pin; the Work Project page lists its threads with the shared section. */
    readonly onPinThread?: (threadId: string, pinned: boolean) => void;
    readonly threads: ReadonlyArray<ThreadNavigationItem>;
  };
}): ProjectThreadsAccess {
  if (input.activeMode === THREAD_ROUTE.text) {
    return {
      ...(input.chat.status === "disconnected" && input.chat.errorMessage !== undefined
        ? { errorMessage: input.chat.errorMessage }
        : {}),
      onRetry: input.chat.onRetry,
      onSelectThread: input.chat.onSelectThread,
      ...(input.chat.onPinThread === undefined ? {} : { onPinThread: input.chat.onPinThread }),
      status:
        input.chat.status === "ready"
          ? "ready"
          : input.chat.status === "disconnected"
            ? "unavailable"
            : "loading",
      threads: input.chat.threads,
    };
  }
  if (input.activeMode === THREAD_ROUTE.checkout) {
    return {
      ...(input.code.status === "disconnected" && input.code.errorMessage !== undefined
        ? { errorMessage: input.code.errorMessage }
        : {}),
      onRetry: input.code.onRetry,
      onSelectThread: input.code.onSelectThread,
      status:
        input.code.status === "disconnected"
          ? "unavailable"
          : input.code.status === "ready"
            ? "ready"
            : "loading",
      threads: input.code.threads,
    };
  }
  return {
    ...(input.work.status === "unavailable" && input.work.errorMessage !== undefined
      ? { errorMessage: input.work.errorMessage }
      : {}),
    onRetry: input.work.onRetry,
    onSelectThread: input.work.onSelectThread,
    ...(input.work.onPinThread === undefined ? {} : { onPinThread: input.work.onPinThread }),
    status:
      input.work.status === "unavailable"
        ? "unavailable"
        : input.work.status === "ready"
          ? "ready"
          : "loading",
    threads: input.work.threads,
  };
}

export function sidebarThreadGroupsForMode(input: {
  readonly activeMode: ThreadRoute;
  readonly checkoutThreads: ReadonlyArray<ThreadNavigationItem>;
  readonly folderThreads: ReadonlyArray<ThreadNavigationItem>;
}):
  | {
      readonly recents: ReadonlyArray<ThreadNavigationItem>;
      readonly all: ReadonlyArray<ThreadNavigationItem>;
      readonly unfiled: ReadonlyArray<ThreadNavigationItem>;
    }
  | undefined {
  if (input.activeMode === THREAD_ROUTE.checkout) {
    return { recents: input.checkoutThreads, all: input.checkoutThreads, unfiled: [] };
  }
  if (input.activeMode === THREAD_ROUTE.folder) {
    return { recents: input.folderThreads, all: input.folderThreads, unfiled: [] };
  }
  return undefined;
}
